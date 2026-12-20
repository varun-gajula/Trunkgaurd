#!/usr/bin/env python3
"""Save everything the board prints to a text file (for 5 minutes by default).

  python capture.py run1.txt
  python capture.py run1.txt --port COM11 --seconds 300

Opening the serial port resets the board, so the calibration starts as soon as this runs.
Start it first, then follow the LED colours. Close the Arduino Serial Monitor first.
Needs: pip install pyserial
"""
import argparse
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial is missing. Install it with:  pip install pyserial")

ap = argparse.ArgumentParser()
ap.add_argument("file", help="text file to write, for example run1.txt")
ap.add_argument("--port", default="COM11")
ap.add_argument("--baud", type=int, default=115200)
ap.add_argument("--seconds", type=float, default=300)
args = ap.parse_args()

s = serial.Serial(args.port, args.baud, timeout=1)
print(f"Recording {args.seconds:.0f} s from {args.port} into {args.file}. Press Ctrl+C to stop early.")
t0 = time.time()
try:
    with open(args.file, "w") as f:
        while time.time() - t0 < args.seconds:
            line = s.readline().decode(errors="ignore")
            if line:
                f.write(line)
                f.flush()
                print(line, end="")
except KeyboardInterrupt:
    pass
finally:
    s.close()
    print(f"\nSaved {args.file}")
