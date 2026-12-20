#!/usr/bin/env python3
"""TrunkGuard model training (pilot).

Trains two small networks and compares each with a simple baseline:
  A) context network  : 8 features -> 16 -> 8 -> 4   (held still / desk work / reach-bend / walk-stand)
  B) posture network  : 6 features -> 16 -> 8 -> 5   (upright / forward lean / reclined / left / right)
     'forward lean' merges slouch and straight-back lean (use --split-forward to keep them apart).

Input: the CLEAN files made by clean_recording.py (it also needs the *_cal.json next to each).
Only rows with keep = 1 are used. Windows are 2 s long and move 0.5 s at a time.

  python train_models.py ..\\clean\\*_clean.csv
  python train_models.py ..\\clean\\P01*_clean.csv --split-forward

Evaluation never mixes windows of the same recording between training and testing:
  - 3 or more participants : leave-one-PERSON-out
  - fewer                  : leave-one-RECORDING-out (a weaker test, because it is the same person)
Needs: pip install numpy scikit-learn
"""
import argparse
import csv
import glob
import json
import os
import re
import sys

import numpy as np
from sklearn.metrics import confusion_matrix, f1_score
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

WIN_S, STEP_S = 2.0, 0.5
CONTEXT = {1: "held_still", 2: "desk_work", 3: "reach_bend", 4: "walk_stand"}
POSTURE_BASE = ["upright", "forward_lean", "reclined", "left_lean", "right_lean"]
ALERT_ALLOWED = {"held_still", "desk_work"}   # contexts in which an alert may fire


def posture_name(p, split):
    if p in ("slouch", "straight_lean"):
        return p if split else "forward_lean"
    return p


def load(path):
    rows = list(csv.DictReader(open(path)))
    cal = json.load(open(path.replace("_clean.csv", "_cal.json")))
    if cal.get("calibration_set_used") is None:
        print(f"  skipped {os.path.basename(path)}: no usable calibration")
        return None
    f = lambda k: np.array([float(r[k]) if r[k] != "" else np.nan for r in rows])
    d = {k: f(k) for k in ("t_ms", "ax1", "ay1", "az1", "ax2", "ay2", "az2", "gx1", "gy1", "gz1", "gx2", "gy2", "gz2",
                           "flex_up", "lat_up", "flex_lo", "lat_lo", "rel_flex", "rel_lat", "keep", "label")}
    d["t"] = d["t_ms"] / 1000.0
    d["post"] = np.array([r["posture"] for r in rows])
    d["bias"] = np.array(cal["gyro_bias_dps"])
    d["rate"] = cal["rate_hz"]
    return d


def runs(d):
    """Contiguous runs of kept rows with the same label and posture."""
    n = len(d["t"])
    ok = (d["keep"] == 1) & ~np.isnan(d["flex_up"])
    i = 0
    while i < n:
        if not ok[i]:
            i += 1
            continue
        j = i
        while (j + 1 < n and ok[j + 1] and d["label"][j + 1] == d["label"][i] and d["post"][j + 1] == d["post"][i]
               and d["t"][j + 1] - d["t"][j] < 0.2):
            j += 1
        yield i, j
        i = j + 1


def features(d, a, b):
    sl = slice(a, b)
    ang = np.column_stack([d[k][sl] for k in ("flex_up", "lat_up", "flex_lo", "lat_lo", "rel_flex", "rel_lat")])
    t = d["t"][sl]
    gu = d["bias"][0]
    gl = d["bias"][1]
    g1 = np.column_stack([d["gx1"][sl], d["gy1"][sl], d["gz1"][sl]]) - gu
    g2 = np.column_stack([d["gx2"][sl], d["gy2"][sl], d["gz2"][sl]]) - gl
    a1 = np.linalg.norm(np.column_stack([d["ax1"][sl], d["ay1"][sl], d["az1"][sl]]), axis=1)
    a2 = np.linalg.norm(np.column_stack([d["ax2"][sl], d["ay2"][sl], d["az2"][sl]]), axis=1)
    post_f = ang.mean(0)
    ctx_f = np.array([
        np.sqrt((g1 ** 2).sum(1).mean()), np.sqrt((g2 ** 2).sum(1).mean()),
        ang[:, 4].std(), ang[:, 5].std(),
        np.abs(np.gradient(ang[:, 4], t)).mean(), np.abs(np.gradient(ang[:, 5], t)).mean(),
        a1.std(), a2.std()])
    return post_f, ctx_f


def build(paths, split):
    X_p, y_p, g_p, X_c, y_c, g_c = [], [], [], [], [], []
    for path in paths:
        d = load(path)
        if d is None:
            continue
        person = (re.search(r"(P\d+)", os.path.basename(path)) or [None, os.path.basename(path)])[1]
        grp = (person, os.path.basename(path))
        n, step = int(WIN_S * d["rate"]), max(1, int(STEP_S * d["rate"]))
        for a, b in runs(d):
            lab, post = int(d["label"][a]), d["post"][a]
            if b - a + 1 < n or lab not in CONTEXT:
                continue
            for s in range(a, b - n + 2, step):
                pf, cf = features(d, s, s + n)
                X_c.append(cf); y_c.append(CONTEXT[lab]); g_c.append(grp)
                if lab == 1 and post not in ("none", ""):
                    X_p.append(pf); y_p.append(posture_name(post, split)); g_p.append(grp)
    return (np.array(X_p), np.array(y_p), g_p), (np.array(X_c), np.array(y_c), g_c)


def rule_posture(X):
    """Baseline without learning: thresholds on the mean upper+lower angles, dominant axis wins.
    Same rule as tg_rule() in trunkguard_core.h (without hysteresis)."""
    flex = (X[:, 0] + X[:, 2]) / 2
    lat = (X[:, 1] + X[:, 3]) / 2
    fe = np.where(flex > 0, flex - 15.0, -flex - 15.0)
    le = np.abs(lat) - 12.0
    out = np.where(flex > 0, "forward_lean", "reclined").astype(object)
    out = np.where(le > fe, np.where(lat > 0, "right_lean", "left_lean"), out).astype(object)
    out[(fe <= 0) & (le <= 0)] = "upright"
    return out


def make_models(kind):
    return {
        "network": lambda: MLPClassifier((16, 8), activation="relu", max_iter=3000, random_state=0, alpha=1e-3),
        "decision tree": lambda: DecisionTreeClassifier(max_depth=5, random_state=0),
    }


def evaluate(name, X, y, groups, classes, baseline=None):
    people = sorted({g[0] for g in groups})
    by_person = len(people) >= 3
    keyf = (lambda g: g[0]) if by_person else (lambda g: g[1])
    folds = sorted({keyf(g) for g in groups})
    print(f"\n=== {name} ===  windows: {len(y)}   test = leave-one-{'PERSON' if by_person else 'RECORDING'}-out ({len(folds)} folds)")
    if len(folds) < 2:
        print("  Only one recording: cannot test on unseen data. Record more first.")
        return
    gk = np.array([keyf(g) for g in groups])
    results = {}
    for mname, mk in make_models(name).items():
        yt, yp = [], []
        for fold in folds:
            te, tr = gk == fold, gk != fold
            if len(set(y[tr])) < 2 or te.sum() == 0:
                continue
            sc = StandardScaler().fit(X[tr])
            m = mk().fit(sc.transform(X[tr]), y[tr])
            yt += list(y[te]); yp += list(m.predict(sc.transform(X[te])))
        results[mname] = (np.array(yt), np.array(yp))
    if baseline is not None:
        results["simple rule"] = (y.copy(), baseline(X))
    for mname, (yt, yp) in results.items():
        print(f"  {mname:14s} accuracy {100 * np.mean(yt == yp):5.1f}%   macro-F1 {f1_score(yt, yp, average='macro'):.3f}")
        if name.startswith("context"):
            risky = np.isin(yt, ["reach_bend", "walk_stand"])
            wrong = np.isin(yp, list(ALERT_ALLOWED))
            print(f"                 reach/walk windows wrongly labelled 'alert allowed': "
                  f"{100 * np.mean(wrong[risky]):.1f}%  (these would be false-alert chances)")
    yt, yp = results["network"]
    print("  network confusion matrix (rows = true, columns = predicted):")
    print("   " + " ".join(f"{c[:8]:>8s}" for c in classes))
    cm = confusion_matrix(yt, yp, labels=classes)
    for c, row in zip(classes, cm):
        print(f"   {c[:8]:8s}" + " ".join(f"{v:8d}" for v in row))
    return results


def binary_eval(X, y, groups):
    """What really matters for alerts: is an alert ALLOWED (still / desk work) or BLOCKED (reach, walk)?"""
    people = sorted({g[0] for g in groups})
    keyf = (lambda g: g[0]) if len(people) >= 3 else (lambda g: g[1])
    gk = np.array([keyf(g) for g in groups])
    folds = sorted(set(gk))
    if len(folds) < 2:
        return
    allowed = np.isin(y, list(ALERT_ALLOWED))
    print("\n=== alert allowed vs blocked (the decision the alert logic really uses) ===")
    print("  blocked = reach/bend or walk/stand.  'false-alert chance' = blocked window called allowed;")
    print("  'missed' = allowed window called blocked (an alert would be wrongly held back).")
    models = {"network (4 classes)": lambda: MLPClassifier((16, 8), max_iter=3000, random_state=0, alpha=1e-3),
              "decision tree (4 classes)": lambda: DecisionTreeClassifier(max_depth=5, random_state=0)}
    res = {}
    for nm, mk in models.items():
        pred = np.zeros(len(y), dtype=bool)
        for f in folds:
            te, tr = gk == f, gk != f
            sc = StandardScaler().fit(X[tr])
            m = mk().fit(sc.transform(X[tr]), y[tr])
            pred[te] = np.isin(m.predict(sc.transform(X[te])), list(ALERT_ALLOWED))
        res[nm] = pred
    pred = np.zeros(len(y), dtype=bool)
    for f in folds:                       # gyro-only baseline: one threshold on the larger gyro RMS
        te, tr = gk == f, gk != f
        g = X[:, :2].max(1)
        thr = np.linspace(g[tr].min(), g[tr].max(), 200)
        best = max(thr, key=lambda c: np.mean((g[tr] < c) == allowed[tr]))
        pred[te] = g[te] < best
    res["gyro threshold only"] = pred
    for nm, pr in res.items():
        print(f"  {nm:26s} false-alert chances {100 * np.mean(pr[~allowed]):5.1f}%   missed {100 * np.mean(~pr[allowed]):5.1f}%")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--split-forward", action="store_true", help="keep slouch and straight_lean as two classes")
    ap.add_argument("--save", default=None, help="folder to save the final networks (default: models next to clean)")
    args = ap.parse_args()
    paths = sorted({p for a in args.files for p in glob.glob(a)})
    if not paths:
        sys.exit("No files found.")
    print(f"{len(paths)} recording(s):")
    (Xp, yp, gp), (Xc, yc, gc) = build(paths, args.split_forward)
    if len(yp) == 0:
        sys.exit("No usable data.")
    pclasses = ["upright", "slouch", "straight_lean", "reclined", "left_lean", "right_lean"] if args.split_forward else POSTURE_BASE
    pclasses = [c for c in pclasses if c in set(yp)]
    cclasses = [CONTEXT[k] for k in sorted(CONTEXT)]
    print("people:", sorted({g[0] for g in gp}), "  recordings:", len({g[1] for g in gp}))
    print("posture windows per class:", {c: int((yp == c).sum()) for c in pclasses})
    print("context windows per class:", {c: int((yc == c).sum()) for c in cclasses})
    evaluate("posture network", Xp, yp, gp, pclasses, rule_posture)
    evaluate("context network", Xc, yc, gc, cclasses, None)
    binary_eval(Xc, yc, gc)

    out = args.save or os.path.join(os.path.dirname(os.path.abspath(paths[0])), "..", "models")
    os.makedirs(out, exist_ok=True)
    for nm, X, y, cls in (("posture", Xp, yp, pclasses), ("context", Xc, yc, cclasses)):
        sc = StandardScaler().fit(X)
        m = MLPClassifier((16, 8), activation="relu", max_iter=3000, random_state=0, alpha=1e-3).fit(sc.transform(X), y)
        np.savez(os.path.join(out, f"{nm}_network.npz"), classes=m.classes_, mean=sc.mean_, scale=sc.scale_,
                 **{f"W{i}": w for i, w in enumerate(m.coefs_)}, **{f"b{i}": b for i, b in enumerate(m.intercepts_)})
    print(f"\nFinal networks (trained on ALL windows) saved in {os.path.abspath(out)}")
    print("Reminder: a pilot on this little data shows the pipeline works. It is not proof of accuracy on new people.")


if __name__ == "__main__":
    main()
