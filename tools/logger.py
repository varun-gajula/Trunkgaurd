#!/usr/bin/env python3
"""TrunkGuard data logger (version 2).

Reads sensor lines from the ARIES board, saves them to CSV together with a motion
label and a posture tag that you set from the keyboard, and writes a metadata file.

Two line formats are accepted automatically:
  1. "$TG,seq,t_ms,<12 raw integers>,flags"   (the streaming sketch, raw counts)
  2. "t_ms,<12 numbers>"                      (plain CSV, already in g and deg/s)

Install once:   pip install pyserial
Run:            python logger.py --id P01 --session 1 --height 172 --build average
                (add --port COM5 if automatic port detection fails)

Keys while recording (no Enter needed):
  Motion label:   0 rest / transition      1 held still      2 desk work
                  3 reach or bend          4 walk / stand / sit-stand
                  5 calibration pose A (sit upright and still)
                  6 calibration pose B (lean forward about 30 deg from the hips, straight back)
  Posture tag:    q upright   w slouch   e straight-back forward lean   r reclined
                  t left lean   y right lean   u none
  x  = stop and save
Rule: press the posture tag FIRST, then the label (1). At the end of a hold press 0.
"""
import argparse
import csv
import datetime
import json
import os
import statistics
import sys
import threading
import time

try:
    import serial
    import serial.tools.list_ports
except ImportError:
    sys.exit("pyserial is missing. Install it with:  pip install pyserial")

LABELS = {
    "0": "rest", "1": "held_still", "2": "desk_work", "3": "reach_bend",
    "4": "walk_stand", "5": "cal_upright", "6": "cal_lean",
}
POSTURES = {
    "q": "upright", "w": "slouch", "e": "straight_lean", "r": "reclined",
    "t": "left_lean", "y": "right_lean", "u": "none",
}


def parse_line(line):
    """Return a dict for a valid sensor line, otherwise None.

    {'mode': 'tg',    't': ms, 'seq': n, 'vals': [12 ints],   'flags': f}
    {'mode': 'plain', 't': ms,           'vals': [12 floats], 'flags': 0}
    """
    line = line.strip()
    if line.startswith("$TG,"):
        parts = line.split(",")
        if len(parts) != 16:
            return None
        try:
            nums = [int(p) for p in parts[1:]]
        except ValueError:
            return None
        return {"mode": "tg", "seq": nums[0], "t": nums[1], "vals": nums[2:14], "flags": nums[14]}
    parts = line.split(",")
    if len(parts) == 13:
        try:
            nums = [float(p) for p in parts]
        except ValueError:
            return None
        return {"mode": "plain", "t": nums[0], "vals": nums[1:], "flags": 0}
    return None


def find_port(baud):
    """Open each serial port in turn and pick the one that sends sensor lines."""
    for p in serial.tools.list_ports.comports():
        try:
            with serial.Serial(p.device, baud, timeout=0.5) as s:
                end = time.time() + 4
                while time.time() < end:
                    raw = s.readline().decode("ascii", errors="ignore")
                    if raw.startswith("#TG,") or parse_line(raw) is not None:
                        return p.device
        except (serial.SerialException, OSError):
            continue
    return None


class Keys(threading.Thread):
    """Reads single key presses without waiting for Enter."""

    def __init__(self, state):
        super().__init__(daemon=True)
        self.state = state

    def run(self):
        try:
            if os.name == "nt":
                import msvcrt
                while not self.state["stop"]:
                    if msvcrt.kbhit():
                        self.handle(msvcrt.getwch())
                    else:
                        time.sleep(0.02)
            else:
                import termios
                import tty
                fd = sys.stdin.fileno()
                old = termios.tcgetattr(fd)
                try:
                    tty.setcbreak(fd)
                    while not self.state["stop"]:
                        self.handle(sys.stdin.read(1))
                finally:
                    termios.tcsetattr(fd, termios.TCSADRAIN, old)
        except Exception:
            pass  # no keyboard available (for example in a test run)

    def handle(self, ch):
        ch = ch.lower()
        if self.state.get("guided") and ch != "x":
            return
        if ch in LABELS:
            self.state["label"] = int(ch)
        elif ch in POSTURES:
            self.state["posture"] = POSTURES[ch]
        elif ch == "x":
            self.state["stop"] = True


def build_schedule():
    """Guided session: list of (label, posture, seconds, text)."""
    steps = [(0, "none", 30, "SETTLE: sit upright and relax")]
    steps += [(5, "upright", 15, "CALIBRATION A: sit UPRIGHT and keep still"),
              (0, "none", 8, "get ready to lean"),
              (6, "straight_lean", 15, "CALIBRATION B: lean forward 30 deg from the hips, back STRAIGHT, keep still"),
              (0, "none", 5, "return to upright")]
    names = {"upright": "UPRIGHT", "slouch": "SLOUCH (round the back)",
             "straight_lean": "STRAIGHT-BACK FORWARD LEAN (flat back)",
             "reclined": "RECLINED (lean back)", "left_lean": "LEFT LEAN (sideways)",
             "right_lean": "RIGHT LEAN (sideways)"}
    order = ["upright", "slouch", "straight_lean", "reclined", "left_lean", "right_lean"]
    for pass_no, seq, strength in ((1, order, "MILD"), (2, order[::-1], "STRONGER")):
        for post in seq:
            steps.append((0, "none", 8, f"pass {pass_no}: get ready for {names[post]} ({strength})"))
            steps.append((1, post, 30, f"pass {pass_no} HOLD {names[post]} ({strength}) - keep still"))
    steps += [(0, "none", 5, "get ready for desk work"),
              (2, "none", 420, "DESK WORK: type or write naturally"),
              (0, "none", 5, "get ready to reach and bend"),
              (3, "none", 180, "REACH / BEND: pick things up, reach left, right, forward"),
              (0, "none", 5, "get ready to walk"),
              (4, "none", 180, "WALK / STAND / SIT-STAND"),
              (0, "none", 10, "sit down, upright, and settle for calibration"),
              (5, "upright", 15, "CALIBRATION A again: UPRIGHT, keep still"),
              (0, "none", 8, "get ready to lean"),
              (6, "straight_lean", 15, "CALIBRATION B again: lean 30 deg, back STRAIGHT, keep still"),
              (0, "none", 3, "finished")]
    return steps


def run_schedule(state, steps, speed):
    for label, posture, secs, text in steps:
        if state["stop"]:
            return
        secs = secs / speed
        state["label"], state["posture"], state["msg"] = label, posture, text
        state["step_end"] = time.time() + secs
        sys.stdout.write("\a")  # beep at the start of every step
        sys.stdout.flush()
        while time.time() < state["step_end"] and not state["stop"]:
            time.sleep(0.05)
    state["stop"] = True


def main():
    ap = argparse.ArgumentParser(description="TrunkGuard data logger")
    ap.add_argument("--id", required=True, help="participant id, for example P01")
    ap.add_argument("--session", default="1")
    ap.add_argument("--height", default="", help="height in cm")
    ap.add_argument("--build", default="", help="slim / average / heavy")
    ap.add_argument("--notes", default="", help="for example: straps loose, chair with back support")
    ap.add_argument("--port", default=None)
    ap.add_argument("--baud", type=int, default=115200)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "recordings"),
                    help="folder for recordings (default: a recordings folder next to the scripts folder)")
    ap.add_argument("--duration", type=float, default=0, help="stop after N seconds (0 = until x)")
    ap.add_argument("--guided", action="store_true",
                    help="run the timed session script: labels are set automatically, press x to stop early")
    ap.add_argument("--speed", type=float, default=1.0, help=argparse.SUPPRESS)
    ap.add_argument("--no-keys", action="store_true", help="do not read the keyboard (testing)")
    args = ap.parse_args()

    port = args.port or find_port(args.baud)
    if not port:
        sys.exit("No board found. Check the USB cable, close the Arduino serial monitor, "
                 "or give the port with --port COM5")
    print("Using port", port)

    args.out = os.path.abspath(args.out)
    os.makedirs(args.out, exist_ok=True)
    print(f"Recordings will be saved in: {args.out}")
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    base = os.path.join(args.out, f"{args.id}_s{args.session}_{stamp}")
    meta = {"participant": args.id, "session": args.session, "height_cm": args.height,
            "build": args.build, "notes": args.notes, "port": port,
            "start": datetime.datetime.now().isoformat(timespec="seconds"),
            "labels": LABELS, "postures": POSTURES, "stream_format": None, "guided": args.guided}

    state = {"label": 0, "posture": "none", "stop": False, "msg": "", "step_end": 0.0, "guided": args.guided}
    steps = build_schedule() if args.guided else []
    sched_started = False
    if args.guided:
        total = sum(x[2] for x in steps)
        print(f"GUIDED SESSION: about {total / 60:.0f} minutes. Labels are set automatically. Press x to stop early.")
        print("The timer starts when the first sensor line arrives.")
    if not args.no_keys:
        Keys(state).start()

    header = ["pc_time", "seq", "t_ms",
              "ax1", "ay1", "az1", "gx1", "gy1", "gz1",
              "ax2", "ay2", "az2", "gx2", "gy2", "gz2",
              "flags", "label", "posture"]
    rows = drops = bad = err_rows = 0
    last_seq = None
    last_t = None
    dts = []
    t0 = time.time()
    last_print = 0.0

    ser = serial.Serial(port, args.baud, timeout=0.5)
    print("Recording. Keys: 0-6 motion label, q w e r t y u posture tag, x stop.")
    try:
        with open(base + ".csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(header)
            while not state["stop"]:
                if args.duration and time.time() - t0 >= args.duration:
                    break
                raw = ser.readline().decode("ascii", errors="ignore")
                if not raw:
                    continue
                rec = parse_line(raw)
                if rec is None:
                    if raw.startswith("#"):
                        print(raw.strip())
                    elif raw.strip():
                        bad += 1
                    continue
                if args.guided and not sched_started:
                    sched_started = True
                    threading.Thread(target=run_schedule, args=(state, steps, args.speed), daemon=True).start()
                if meta["stream_format"] is None:
                    meta["stream_format"] = "tg_raw_counts" if rec["mode"] == "tg" else "plain_g_dps"
                    print("Stream format:", meta["stream_format"])
                if rec["mode"] == "tg":
                    seq = rec["seq"]
                    if last_seq is not None and seq != last_seq + 1:
                        drops += max(0, seq - last_seq - 1)
                    last_seq = seq
                else:
                    seq = rows
                    if last_t is not None:
                        dt = rec["t"] - last_t
                        if len(dts) >= 20:
                            med = statistics.median(dts[-200:])
                            if med > 0 and dt > 1.6 * med:
                                drops += int(round(dt / med)) - 1
                        if dt > 0:
                            dts.append(dt)
                last_t = rec["t"]
                if rec["flags"]:
                    err_rows += 1
                w.writerow([f"{time.time():.3f}", seq, rec["t"], *rec["vals"], rec["flags"],
                            state["label"], state["posture"]])
                rows += 1
                if rows % 50 == 0:
                    f.flush()
                now = time.time()
                if now - last_print >= 1.0:
                    last_print = now
                    rate = rows / max(now - t0, 1e-6)
                    msg = (f"\r{now - t0:6.0f}s rows={rows} rate={rate:4.1f}Hz drops={drops} "
                           f"bad={bad} err={err_rows} "
                           f"label={LABELS[str(state['label'])]} posture={state['posture']}   ")
                    if args.guided:
                        left = max(0.0, state["step_end"] - now)
                        msg = f"\r{state['msg']}  [{left:3.0f}s left]  rows={rows} drops={drops} err={err_rows}" + " " * 20
                    sys.stdout.write(msg)
                    sys.stdout.flush()
    except KeyboardInterrupt:
        pass
    finally:
        state["stop"] = True
        ser.close()
        dur = time.time() - t0
        rate = rows / dur if dur else 0
        meta.update({"end": datetime.datetime.now().isoformat(timespec="seconds"),
                     "duration_s": round(dur, 1), "rows": rows, "dropped_packets": drops,
                     "bad_lines": bad, "rows_with_sensor_error": err_rows,
                     "avg_rate_hz": round(rate, 2)})
        with open(base + ".json", "w") as mf:
            json.dump(meta, mf, indent=2)
        print(f"\nSaved {base}.csv and {base}.json")
        print(f"rows={rows} avg_rate={meta['avg_rate_hz']} Hz dropped={drops} sensor_error_rows={err_rows}")
        print("Next: python check_recording.py " + base + ".csv")
        if drops or err_rows:
            print("WARNING: dropped packets or sensor errors. Check wiring and cables before you keep this file.")
        if rows and abs(rate - 50) > 2:
            print(f"NOTE: the rate was {rate:.1f} Hz, not 50 Hz. That is fine only if you use the same "
                  "rate for every recording and for the board, and the code uses the real time stamps.")


if __name__ == "__main__":
    main()