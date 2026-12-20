#!/usr/bin/env python3
"""Quality check for ONE TrunkGuard recording.

Usage:   python check_recording.py recordings/P01_s1_20261214_101500.csv
Needs:   pip install numpy

It tells you in plain words whether the file is good enough to keep.
"""
import csv
import json
import os
import sys

import numpy as np

LABELS = {0: "rest", 1: "held_still", 2: "desk_work", 3: "reach_bend",
          4: "walk_stand", 5: "cal_upright", 6: "cal_lean"}
results = []   # (level, text)


def say(level, text):
    results.append((level, text))
    tag = {"OK": "  OK  ", "WARN": " WARN ", "FAIL": " FAIL "}[level]
    print(f"[{tag}] {text}")


def runs(labels):
    """Yield (label, start, end) for each uninterrupted stretch of the same label."""
    start = 0
    for i in range(1, len(labels) + 1):
        if i == len(labels) or labels[i] != labels[start]:
            yield labels[start], start, i
            start = i


def unit(v):
    n = np.linalg.norm(v)
    return v / n if n > 0 else v


def angle(a, b):
    return float(np.degrees(np.arccos(np.clip(np.dot(unit(a), unit(b)), -1, 1))))


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    path = sys.argv[1]
    with open(path) as f:
        rd = csv.reader(f)
        header = next(rd)
        rows = list(rd)
    if len(rows) < 100:
        sys.exit("Fewer than 100 rows: the recording is too short.")
    t = np.array([float(r[2]) for r in rows]) / 1000.0
    vals = np.array([[float(x) for x in r[3:15]] for r in rows])
    flags = np.array([int(float(r[15])) for r in rows])
    label = np.array([int(r[16]) for r in rows])
    posture = np.array([r[17] for r in rows])

    meta = {}
    mp = os.path.splitext(path)[0] + ".json"
    if os.path.exists(mp):
        meta = json.load(open(mp))
    fmt = meta.get("stream_format", "plain_g_dps")
    if fmt == "tg_raw_counts":
        vals = vals.copy()
        for s in (0, 6):
            vals[:, s:s + 3] /= 16384.0     # accel counts -> g
            vals[:, s + 3:s + 6] /= 65.5    # gyro counts -> deg/s (+-500 dps)
    acc = [vals[:, 0:3], vals[:, 6:9]]
    gyr = [vals[:, 3:6], vals[:, 9:12]]
    names = ["upper", "lower"]

    print(f"File: {os.path.basename(path)}   format: {fmt}\n")

    # ---- timing --------------------------------------------------------------
    dt = np.diff(t)
    med = float(np.median(dt))
    rate = 1.0 / med
    dur = t[-1] - t[0]
    print(f"Duration {dur/60:.1f} min, {len(rows)} rows, median rate {rate:.1f} Hz")
    big = int(np.sum(dt > 1.6 * med))
    if big == 0:
        say("OK", "No gaps in the time stamps.")
    elif big <= 3:
        say("WARN", f"{big} gaps in the time stamps (largest {dt.max()*1000:.0f} ms). Acceptable, but check the cable.")
    else:
        say("FAIL", f"{big} gaps in the time stamps. Packets are being lost: check cables, baud rate and USB port.")
    if dur < 15 * 60:
        say("WARN", f"The session is only {dur/60:.1f} min. The full script takes about 25 min.")
    else:
        say("OK", "Session length is as planned.")

    # ---- sensors alive -------------------------------------------------------
    for i in range(2):
        if acc[i].std(axis=0).max() < 0.005:
            say("FAIL", f"The {names[i]} sensor looks stuck (its values never change).")
        else:
            say("OK", f"The {names[i]} sensor changes with movement.")
    if np.any(flags):
        say("FAIL", f"{int(np.sum(flags > 0))} rows have a sensor-error flag. Fix the wiring and record again.")

    # ---- time per label / posture -------------------------------------------
    print("\nTime recorded per motion label (seconds):")
    for k, name in LABELS.items():
        print(f"   {k} {name:12s} {np.sum(label == k) * med:6.0f}")
    need = {2: 240, 3: 120, 4: 120}
    for k, secs in need.items():
        have = np.sum(label == k) * med
        if have < secs * 0.7:
            say("WARN", f"Only {have:.0f} s of '{LABELS[k]}'; the script gives about {secs} s.")

    # ---- calibration poses ---------------------------------------------------
    cal = {5: [], 6: []}
    for lab, a, b in runs(label):
        if lab in cal and (b - a) * med >= 2.0:
            cal[lab].append((a, b))
    for lab in (5, 6):
        if not cal[lab]:
            say("FAIL", f"No usable '{LABELS[lab]}' calibration pose (needs at least 2 s with key {lab}).")
    g0 = [None, None]
    if cal[5] and cal[6]:
        for i in range(2):
            a, b = cal[5][0]
            g0[i] = acc[i][a:b].mean(0)
            c, d = cal[6][0]
            g1 = acc[i][c:d].mean(0)
            ang = angle(g0[i], g1)
            if ang < 15:
                say("FAIL", f"{names[i]}: the two calibration poses differ by only {ang:.0f} deg (need 15 or more, aim for 30). Lean further.")
            elif ang > 60:
                say("WARN", f"{names[i]}: the calibration poses differ by {ang:.0f} deg, more than the planned 30.")
            else:
                say("OK", f"{names[i]}: calibration poses differ by {ang:.0f} deg.")
            for (lab, seg) in ((5, cal[5][0]), (6, cal[6][0])):
                s = acc[i][seg[0]:seg[1]]
                gs = gyr[i][seg[0]:seg[1]]
                if s.std(0).max() > 0.04 or gs.std(0).max() > 1.0:
                    say("WARN", f"{names[i]}: you moved during '{LABELS[lab]}' (std {s.std(0).max():.3f} g). Hold still.")
            m = np.linalg.norm(g0[i])
            if not 0.85 <= m <= 1.15:
                say("WARN", f"{names[i]}: gravity reads {m:.2f} g at rest (expected about 1.0).")
        # repeat at the end of the session: did the harness slip?
        if len(cal[5]) >= 2:
            for i in range(2):
                a, b = cal[5][-1]
                drift = angle(g0[i], acc[i][a:b].mean(0))
                if drift > 4:
                    say("WARN", f"{names[i]}: upright pose at the end differs by {drift:.1f} deg from the start. The harness probably slipped.")
                else:
                    say("OK", f"{names[i]}: upright pose at the end matches the start ({drift:.1f} deg).")
        else:
            say("WARN", "No second calibration at the end of the session, so slipping cannot be checked.")

    # ---- held postures -------------------------------------------------------
    holds = {}
    for lab, a, b in runs(label):
        if lab == 1:
            seg = posture[a:b]
            tag = seg[len(seg) // 2]
            if (b - a) * med >= 10:
                holds.setdefault(tag, []).append((a, b))
    expected = ["upright", "slouch", "straight_lean", "reclined", "left_lean", "right_lean"]
    print("\nHeld postures: how far each one is from your upright pose (degrees)")
    print(f"   {'posture':14s}{'holds':>6s}{'seconds':>9s}{'upper':>8s}{'lower':>8s}")
    for tag in expected:
        segs = holds.get(tag, [])
        secs = sum((b - a) for a, b in segs) * med
        if not segs:
            print(f"   {tag:14s}{0:6d}{0:9.0f}{'-':>8s}{'-':>8s}")
            say("FAIL", f"No hold of '{tag}' found (needs at least 10 s with label 1 and the posture key).")
            continue
        out = []
        for i in range(2):
            if g0[i] is None:
                out.append(float("nan"))
            else:
                gm = np.mean([acc[i][a:b].mean(0) for a, b in segs], axis=0)
                out.append(angle(g0[i], gm))
        print(f"   {tag:14s}{len(segs):6d}{secs:9.0f}{out[0]:8.1f}{out[1]:8.1f}")
        if len(segs) < 2:
            say("WARN", f"Only one hold of '{tag}'. The script asks for two (mild and strong).")
        if tag != "upright" and g0[0] is not None and max(out) < 6:
            say("WARN", f"'{tag}' is only {max(out):.1f} deg away from upright on both sensors. Was the posture really held?")
        if tag == "upright" and g0[0] is not None and max(out) > 8:
            say("WARN", f"'upright' differs by {max(out):.1f} deg from the calibration pose. Is the calibration pose really your upright pose?")

    # ---- summary -------------------------------------------------------------
    nf = sum(1 for l, _ in results if l == "FAIL")
    nw = sum(1 for l, _ in results if l == "WARN")
    print(f"\nResult: {nf} FAIL, {nw} WARN.")
    if nf:
        print("DO NOT use this file for training. Fix the problems above and record the session again.")
    elif nw:
        print("Usable, but read the warnings. Fix them in the next session.")
    else:
        print("Good recording. Keep it.")


if __name__ == "__main__":
    main()
