#!/usr/bin/env python3
"""TrunkGuard: train the two final networks and export them for the ARIES board.

  python export_models.py "..\\clean\\*_clean.csv"

Writes into the 'firmware' folder next to 'clean':
  tg_model.h       weights, scalers and class indices for the board (float32)
and into 'firmware\\golden':  golden test files used to check that the C code matches Python.

Networks (both are plain MLPs with ReLU):
  posture : 6 -> 16 -> 8 -> 5   (forward_lean, left_lean, reclined, right_lean, upright)
  context : 13 -> 16 -> 8 -> 1  (probability that an alert is ALLOWED: sitting still or desk work)
Feature definitions are the same as in trunkguard_core.h. Do not change one without the other.
"""
import argparse, csv, glob, os, re, sys, warnings
import numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train_models as T

NP, NC, STEP = 60, 90, 15            # window lengths in samples (2 s and 3 s at 30 Hz), step 0.5 s
SMOOTH = 6                           # context decisions averaged (3 s)
POST_CLASSES = ["forward_lean", "left_lean", "reclined", "right_lean", "upright"]


def feats(d, a, n):
    sl = slice(a, a + n)
    t = d["t"][sl]
    fu, lu, fl, ll = (d[k][sl] for k in ("flex_up", "lat_up", "flex_lo", "lat_lo"))
    rf, rl = fu - fl, lu - ll
    g1 = np.linalg.norm(np.column_stack([d["gx1"][sl], d["gy1"][sl], d["gz1"][sl]]) - d["bias"][0], axis=1)
    g2 = np.linalg.norm(np.column_stack([d["gx2"][sl], d["gy2"][sl], d["gz2"][sl]]) - d["bias"][1], axis=1)
    a1 = np.linalg.norm(np.column_stack([d["ax1"][sl], d["ay1"][sl], d["az1"][sl]]), axis=1)
    a2 = np.linalg.norm(np.column_stack([d["ax2"][sl], d["ay2"][sl], d["az2"][sl]]), axis=1)
    post = np.array([fu.mean(), lu.mean(), fl.mean(), ll.mean(), rf.mean(), rl.mean()])
    dt = t[2:] - t[:-2]
    ctx = np.array([np.sqrt((g1 ** 2).mean()), np.sqrt((g2 ** 2).mean()), rf.std(), rl.std(),
                    (np.abs(rf[2:] - rf[:-2]) / dt).mean(), (np.abs(rl[2:] - rl[:-2]) / dt).mean(),
                    a1.std(), a2.std(), np.ptp(fu), np.ptp(lu), np.ptp(fl), g1.max(), g2.max()])
    return post, ctx


def build(paths):
    out = []
    for path in paths:
        d = T.load(path)
        if d is None:
            continue
        person = (re.search(r"(P\d+)", os.path.basename(path)) or [None, "?"])[1]
        W = []
        for a, b in T.runs(d):
            lab, post = int(d["label"][a]), d["post"][a]
            if lab not in T.CONTEXT or b - a + 1 < NC:
                continue
            for s in range(a, b - NC + 2, STEP):
                # posture window = last NP samples of the 3 s window; context window = all NC samples
                _, c = feats(d, s, NC)
                p, _ = feats(d, s + NC - NP, NP)
                pc = None
                if lab == 1 and post not in ("none", ""):
                    pc = "forward_lean" if post in ("slouch", "straight_lean") else post
                W.append(dict(end=s + NC - 1, run=a, post=p, ctx=c, pclass=pc, allowed=int(lab in (1, 2))))
        out.append(dict(path=path, person=person, d=d, W=W))
    return out


def mlp(): return MLPClassifier((16, 8), activation="relu", max_iter=4000, random_state=0, alpha=1e-3)


def smooth_runs(P, W):
    out = np.zeros(len(P))
    for i in range(len(P)):
        j = i
        lo = max(0, i - SMOOTH + 1)
        while j > lo and W[j - 1]["run"] == W[i]["run"]:
            j -= 1
        out[i] = P[j:i + 1].mean()
    return out


def evaluate(recs):
    print(f"\nCross-recording test ({len(recs)} recordings, train on the others, test on the held-out one)")
    if len(recs) < 2:
        print("  need at least 2 recordings"); return
    allp, allc = [], []
    for k, r in enumerate(recs):
        tr = [x for i, x in enumerate(recs) if i != k]
        Xp = np.array([w["post"] for x in tr for w in x["W"] if w["pclass"]]); yp = np.array([w["pclass"] for x in tr for w in x["W"] if w["pclass"]])
        Xc = np.array([w["ctx"] for x in tr for w in x["W"]]); yc = np.array([w["allowed"] for x in tr for w in x["W"]])
        sp, sc = StandardScaler().fit(Xp), StandardScaler().fit(Xc)
        mp, mc = mlp().fit(sp.transform(Xp), yp), mlp().fit(sc.transform(Xc), yc)
        te = [w for w in r["W"]]
        P = mc.predict_proba(sc.transform(np.array([w["ctx"] for w in te])))[:, 1]
        allc.append((np.array([w["allowed"] for w in te]), smooth_runs(P, te)))
        tp = [w for w in te if w["pclass"]]
        Xt = np.array([w["post"] for w in tp])
        allp.append((np.array([w["pclass"] for w in tp]), mp.predict(sp.transform(Xt)), T.rule_posture(Xt)))
    yt = np.concatenate([a[0] for a in allp]); net = np.concatenate([a[1] for a in allp]); rule = np.concatenate([a[2] for a in allp])
    print(f"  posture  threshold rule {100 * np.mean(rule == yt):5.1f}%   network {100 * np.mean(net == yt):5.1f}%   (5 classes, {len(yt)} windows)")
    for nm, pr in (("threshold rule", rule == "reclined"), ("network", net == "reclined"),
                   ("rule AND network", (rule == "reclined") & (net == "reclined")), ("rule OR network", (rule == "reclined") | (net == "reclined"))):
        tr_ = yt == "reclined"
        prec = np.mean(tr_[pr]) if pr.any() else float("nan")
        print(f"    reclined detection, {nm:16s} found {100 * np.mean(pr[tr_]):5.1f}% of reclined windows, "
              f"{100 * (1 - prec):5.1f}% of its detections were wrong")
    ya = np.concatenate([a[0] for a in allc]).astype(bool); ps = np.concatenate([a[1] for a in allc]); pr = ps >= 0.5
    print(f"  context gate (smoothed over 3 s): blocked called allowed {100 * np.mean(pr[~ya]):5.1f}%   allowed called blocked {100 * np.mean(~pr[ya]):5.1f}%")


def arr(name, a):
    a = np.asarray(a, dtype=np.float64).ravel()
    return f"static const float {name}[{a.size}] = {{" + ", ".join(f"{x:.9g}f" for x in a) + "};\n"


def export_net(f, tag, m, sc):
    f.write(arr(f"TG_{tag}_MEAN", sc.mean_)); f.write(arr(f"TG_{tag}_SCALE", sc.scale_))
    sizes = [m.coefs_[0].shape[0]] + [w.shape[1] for w in m.coefs_]
    f.write(f"#define TG_{tag}_NLAYERS {len(m.coefs_)}\nstatic const int TG_{tag}_SIZES[{len(sizes)}] = {{{', '.join(map(str, sizes))}}};\n")
    for i, (w, b) in enumerate(zip(m.coefs_, m.intercepts_)):
        f.write(arr(f"TG_{tag}_W{i}", w)); f.write(arr(f"TG_{tag}_B{i}", b))   # W is [in][out], row-major


def forward(m, sc, X):
    return m.predict_proba(sc.transform(X))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    paths = sorted({p for a in args.files for p in glob.glob(a)})
    recs = build(paths)
    if not recs: sys.exit("No usable recordings.")
    print("recordings:", [os.path.basename(r["path"]) for r in recs])
    n_p = sum(1 for r in recs for w in r["W"] if w["pclass"]); n_c = sum(len(r["W"]) for r in recs)
    print(f"posture windows: {n_p}   context windows: {n_c}")
    evaluate(recs)
    Xp = np.array([w["post"] for r in recs for w in r["W"] if w["pclass"]]); yp = np.array([w["pclass"] for r in recs for w in r["W"] if w["pclass"]])
    Xc = np.array([w["ctx"] for r in recs for w in r["W"]]); yc = np.array([w["allowed"] for r in recs for w in r["W"]])
    sp, sc = StandardScaler().fit(Xp), StandardScaler().fit(Xc)
    mp, mc = mlp().fit(sp.transform(Xp), yp), mlp().fit(sc.transform(Xc), yc)
    assert list(mp.classes_) == POST_CLASSES, mp.classes_
    out = args.out or os.path.join(os.path.dirname(os.path.abspath(paths[0])), "..", "firmware")
    out = os.path.abspath(out); os.makedirs(os.path.join(out, "golden"), exist_ok=True)
    with open(os.path.join(out, "tg_model.h"), "w") as f:
        f.write("// Generated by export_models.py. Do not edit by hand.\n#pragma once\n")
        f.write(f"#define TG_NP {NP}\n#define TG_NC {NC}\n#define TG_STEP {STEP}\n#define TG_SMOOTH {SMOOTH}\n")
        for i, c in enumerate(POST_CLASSES):
            f.write(f"#define TG_CLS_{c.upper()} {i}\n")
        f.write("static const char* const TG_CLASS_NAMES[5] = {" + ", ".join(f'"{c}"' for c in POST_CLASSES) + "};\n")
        export_net(f, "POST", mp, sp); export_net(f, "CTX", mc, sc)
    # golden files: every 7th window of each recording
    for r in recs:
        base = os.path.splitext(os.path.basename(r["path"]))[0]
        with open(os.path.join(out, "golden", base + "_golden.csv"), "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["end_index", "post0", "post1", "post2", "post3", "post4", "post5", "post_class",
                        *[f"c{i}" for i in range(13)], "ctx_prob"])
            for i, win in enumerate(r["W"][::7]):
                pc = POST_CLASSES.index(mp.predict(sp.transform(win["post"][None]))[0])
                pr = mc.predict_proba(sc.transform(win["ctx"][None]))[0, 1]
                w.writerow([win["end"], *[f"{x:.6f}" for x in win["post"]], pc, *[f"{x:.6f}" for x in win["ctx"]], f"{pr:.6f}"])
    print(f"\nWrote {os.path.join(out, 'tg_model.h')} and golden test files in {os.path.join(out, 'golden')}")
    n1 = sum(w.size for w in mp.coefs_) + sum(w.size for w in mp.intercepts_)
    n2 = sum(w.size for w in mc.coefs_) + sum(w.size for w in mc.intercepts_)
    print(f"Parameters: posture net {n1}, context net {n2} (float32: {4 * (n1 + n2)} bytes)")


if __name__ == "__main__":
    main()
