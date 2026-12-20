#!/usr/bin/env python3
"""TrunkGuard recording cleaner.

Reads one recording made by logger.py and writes a CLEAN copy plus a calibration file.
The original file is never changed.

  python clean_recording.py ..\\recordings\\P01_s1_20261214_180810.csv

Output (in a folder called 'clean' next to 'recordings'):
  <name>_clean.csv    every row, with 3 new columns: keep (1/0), reason, and the angles
                      flex_up lat_up flex_lo lat_lo rel_flex rel_lat (degrees, from calibration)
  <name>_cal.json     gyro bias, calibration vectors for both sensors, quality notes

What it does:
  1. Hold segments (label 1): drops the first 8 s (you are still moving into the posture)
     and the last 1 s, and any moment where the sensors are moving (1 s accel std > 0.05 g).
  2. Other activities (desk work, reach/bend, walk): drops 2 s at each end. Rest (label 0) is dropped.
  3. Calibration: for each calibration segment it picks the quietest 5 s window. It then tests the
     pair (upright, lean) for lean size (20-45 deg), stillness, and gravity (0.9-1.1 g).
     The first good pair is used; a pair that fails is reported and not used.
  4. Gyro bias = median of the first 25 s (the settle block).
Needs: pip install numpy
"""
import csv
import json
import os
import sys

import numpy as np

HOLD_TRIM_START, HOLD_TRIM_END, ACT_TRIM = 8.0, 1.0, 2.0
MOVE_STD_G = 0.05
CAL_WIN = 5.0


def ang(a, b):
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    return float(np.degrees(np.arccos(np.clip(a @ b, -1, 1))))


def rolling_std(x, n):
    """Std of each column over a centred window of n samples; returns max over columns."""
    c = np.cumsum(np.vstack([np.zeros((1, x.shape[1])), x]), axis=0)
    c2 = np.cumsum(np.vstack([np.zeros((1, x.shape[1])), x ** 2]), axis=0)
    out = np.zeros(len(x))
    h = n // 2
    for i in range(len(x)):
        a, b = max(0, i - h), min(len(x), i + h + 1)
        m = (c[b] - c[a]) / (b - a)
        v = (c2[b] - c2[a]) / (b - a) - m ** 2
        out[i] = np.sqrt(np.maximum(v, 0).max())
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    path = sys.argv[1]
    rows = list(csv.DictReader(open(path)))
    t = np.array([float(r["t_ms"]) for r in rows]) / 1000.0
    lab = np.array([int(r["label"]) for r in rows])
    post = np.array([r["posture"] for r in rows])
    A = [np.array([[float(r[k]) for k in ks] for r in rows]) for ks in (("ax1", "ay1", "az1"), ("ax2", "ay2", "az2"))]
    G = [np.array([[float(r[k]) for k in ks] for r in rows]) for ks in (("gx1", "gy1", "gz1"), ("gx2", "gy2", "gz2"))]
    n = len(t)
    rate = 1.0 / np.median(np.diff(t))
    win = max(3, int(rate))

    # segments of constant (label, posture)
    segs, s = [], 0
    for i in range(1, n + 1):
        if i == n or lab[i] != lab[s] or post[i] != post[s]:
            segs.append((s, i - 1))
            s = i

    # motion measure
    mv = np.maximum(rolling_std(A[0], win), rolling_std(A[1], win))

    keep = np.zeros(n, dtype=int)
    reason = np.array(["rest"] * n, dtype=object)
    stats = {"hold_rows_total": 0, "hold_rows_kept": 0}
    for a, b in segs:
        l = lab[a]
        if l == 0:
            continue
        seg_t = t[a:b + 1]
        if l == 1:
            ok = (seg_t >= seg_t[0] + HOLD_TRIM_START) & (seg_t <= seg_t[-1] - HOLD_TRIM_END)
            reason[a:b + 1] = "hold_transition"
            moving = mv[a:b + 1] > MOVE_STD_G
            good = ok & ~moving
            reason[a:b + 1][ok & moving] = "moving_in_hold"
            keep[a:b + 1][good] = 1
            reason[a:b + 1][good] = "ok"
            stats["hold_rows_total"] += b - a + 1
            stats["hold_rows_kept"] += int(good.sum())
        elif l in (5, 6):
            reason[a:b + 1] = "calibration_pose"
        else:
            ok = (seg_t >= seg_t[0] + ACT_TRIM) & (seg_t <= seg_t[-1] - ACT_TRIM)
            keep[a:b + 1][ok] = 1
            reason[a:b + 1] = np.where(ok, "ok", "activity_edge")

    # gyro bias from the settle block
    m = (t - t[0] <= 25) & (lab == 0)
    bias = [np.median(g[m], axis=0).tolist() for g in G] if m.sum() > 30 else [[0, 0, 0], [0, 0, 0]]

    # calibration windows
    def quiet_window(a, b):
        best, bi = 1e9, None
        for i in range(a, b + 1):
            j = np.searchsorted(t, t[i] + CAL_WIN)
            if j > b + 1:
                break
            sd = max(A[0][i:j].std(axis=0).max(), A[1][i:j].std(axis=0).max())
            if sd < best:
                best, bi = sd, (i, j)
        return bi, best

    cal5 = [(a, b) for a, b in segs if lab[a] == 5]
    cal6 = [(a, b) for a, b in segs if lab[a] == 6]
    notes, chosen = [], None
    for k, (s5, s6) in enumerate(zip(cal5, cal6)):
        w5, sd5 = quiet_window(*s5)
        w6, sd6 = quiet_window(*s6)
        if w5 is None or w6 is None:
            notes.append(f"calibration set {k + 1}: segment shorter than {CAL_WIN:.0f} s, not usable")
            continue
        g0 = [A[i][w5[0]:w5[1]].mean(0) for i in (0, 1)]
        g1 = [A[i][w6[0]:w6[1]].mean(0) for i in (0, 1)]
        lean = [ang(g1[i], g0[i]) for i in (0, 1)]
        mag = [float(np.linalg.norm(g0[i])) for i in (0, 1)] + [float(np.linalg.norm(g1[i])) for i in (0, 1)]
        problems = []
        if max(sd5, sd6) > 0.03:
            problems.append(f"not still enough (std {max(sd5, sd6):.3f} g)")
        if not all(15 <= x <= 60 for x in lean):
            problems.append(f"lean size {lean[0]:.0f}/{lean[1]:.0f} deg (need 15-60, aim for 30)")
        if not all(0.9 <= x <= 1.1 for x in mag):
            problems.append("gravity magnitude outside 0.9-1.1 g")
        if abs(lean[0] - lean[1]) > 12:
            problems.append("the two sensors disagree on lean size by more than 12 deg")
        if problems:
            notes.append(f"calibration set {k + 1} REJECTED: " + "; ".join(problems))
        else:
            big = " (bigger than the planned 30 deg; the direction is still usable)" if max(lean) > 45 else ""
            notes.append(f"calibration set {k + 1} OK: lean {lean[0]:.0f}/{lean[1]:.0f} deg" + big)
            if chosen is None:
                chosen = (g0, g1, k + 1)

    fr = None
    if chosen:
        fr = []
        for i in (0, 1):
            g0 = chosen[0][i] / np.linalg.norm(chosen[0][i])
            g1 = chosen[1][i] / np.linalg.norm(chosen[1][i])
            f = g1 - (g1 @ g0) * g0
            f /= np.linalg.norm(f)
            fr.append((g0, f, np.cross(f, g0)))

    cols = np.full((n, 6), np.nan)
    if fr:
        for i in (0, 1):
            g0, f, mm = fr[i]
            v = A[i] / np.linalg.norm(A[i], axis=1, keepdims=True)
            cols[:, 2 * i] = np.degrees(np.arctan2(v @ f, v @ g0))
            cols[:, 2 * i + 1] = np.degrees(np.arctan2(v @ mm, v @ g0))
        cols_rel = np.column_stack([cols[:, 0] - cols[:, 2], cols[:, 1] - cols[:, 3]])
        cols = np.column_stack([cols[:, :4], cols_rel])

    # end-of-session upright check on the kept upright holds
    up = (post == "upright") & (keep == 1) & (lab == 1)
    drift_note = None
    if fr and up.sum() > 60:
        idx = np.where(up)[0]
        first, last = idx[: len(idx) // 2], idx[len(idx) // 2:]
        d = [ang(A[i][first].mean(0), A[i][last].mean(0)) for i in (0, 1)]
        drift_note = f"upright hold, first vs second half of the session: upper {d[0]:.1f} deg, lower {d[1]:.1f} deg"
        notes.append(drift_note + (" (harness may have shifted)" if max(d) > 6 else ""))

    out_dir = os.path.join(os.path.dirname(os.path.abspath(path)), "..", "clean")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.splitext(os.path.basename(path))[0]
    hdr = list(rows[0].keys()) + ["keep", "reason", "flex_up", "lat_up", "flex_lo", "lat_lo", "rel_flex", "rel_lat"]
    with open(os.path.join(out_dir, base + "_clean.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(hdr)
        for i, r in enumerate(rows):
            ang_cols = ["" if np.isnan(x) else f"{x:.2f}" for x in cols[i]] if fr else [""] * 6
            w.writerow(list(r.values()) + [int(keep[i]), reason[i]] + ang_cols)
    cal = {"source": os.path.basename(path), "rate_hz": round(rate, 2), "gyro_bias_dps": bias,
           "calibration_set_used": chosen[2] if chosen else None, "notes": notes,
           "frames": None if not fr else [{"g0": x[0].tolist(), "f": x[1].tolist(), "m": x[2].tolist()} for x in fr]}
    json.dump(cal, open(os.path.join(out_dir, base + "_cal.json"), "w"), indent=2)

    print(f"File: {os.path.basename(path)}   rows: {n}   rate: {rate:.1f} Hz")
    print(f"Hold rows kept: {stats['hold_rows_kept']} of {stats['hold_rows_total']} "
          f"({100 * stats['hold_rows_kept'] / max(1, stats['hold_rows_total']):.0f}%)")
    print("\nSeconds kept per class:")
    for l, name in ((1, "held postures"), (2, "desk work"), (3, "reach/bend"), (4, "walk/stand")):
        print(f"  {name:14s} {(keep[(lab == l)].sum()) / rate:6.0f} s")
    if True:
        for p in ("upright", "slouch", "straight_lean", "reclined", "left_lean", "right_lean"):
            print(f"    {p:14s} {((keep == 1) & (post == p) & (lab == 1)).sum() / rate:5.0f} s")
    print("\nCalibration:")
    for x in notes:
        print("  -", x)
    if not chosen:
        print("  NO USABLE CALIBRATION. Redo the lean pose: 30 deg, back straight, hips still, hold still 15 s.")
    if fr:
        print("\nMean angles of kept hold data (degrees): flex_up lat_up | flex_lo lat_lo | rel_flex rel_lat")
        for p in ("upright", "slouch", "straight_lean", "reclined", "left_lean", "right_lean"):
            mk = (keep == 1) & (post == p) & (lab == 1)
            if mk.sum():
                c = cols[mk]
                print(f"  {p:14s} " + "  ".join(f"{x:6.1f}" for x in c.mean(0)) + f"   (std rel_flex {c[:, 4].std():.1f})")
    print(f"\nWritten to: {out_dir}")


if __name__ == "__main__":
    main()
