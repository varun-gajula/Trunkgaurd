Transport: BLE Nordic UART Service (NUS).
  Service UUID  6E400001-B5A3-F393-E0A9-E50E24DCCA9E
  TX characteristic (device -> phone, NOTIFY)  6E400003-B5A3-F393-E0A9-E50E24DCCA9E
  RX characteristic (phone -> device, WRITE)   6E400002-B5A3-F393-E0A9-E50E24DCCA9E
  Advertised name starts with "TrunkGuard" (case-insensitive; e.g. "TrunkGuard-XXXX" or "TrunkGuard"), or device advertises the NUS service UUID. The name may arrive in the scan response.
Notifications arrive in pieces of up to 20 bytes. Join the pieces into text and cut it at each '\n' to get one line.

Line types (belt -> phone, one line each, '\n' ended; data packet checksum = XOR of all characters between '$' and '*', 2 uppercase hex digits):

1) Status line, sent once per second:
  $TGS,sid,seq,st,post,act,alert,flex,lat,worn_s,up_s,fwd_s,left_s,right_s,rec_s,move_s,n_fwd,n_left,n_right,n_rec*CS
Example:
  $TGS,42603,299,1,1,0,0,12,-52,266,46,58,33,48,27,54,2,1,2,1*71
Fields (all integers):
  sid     random id chosen when the user calibrates after power-up. A new value means the board restarted.
  seq     packet counter, +1 per packet
  st      0 = not running (needs calibration or calibrating), 1 = running, 2 = sensor problem
  post    current posture: 0 forward lean, 1 left lean, 2 reclined, 3 right lean, 4 upright
  act     0 = still / desk work, 1 = moving (walking, standing, reaching)
  alert   0 = no alert, otherwise posture + 1 (1 forward, 2 left, 3 reclined, 4 right) while an alert is active (only create alert events from this field when st = 1)
  flex    trunk angle in degrees, forward positive, backward negative
  lat     side angle in degrees, right positive
  worn_s  seconds the belt has been worn and running since the board started (cumulative)
  up_s    seconds in correct (upright) posture while still / desk work (cumulative)
  fwd_s, left_s, right_s, rec_s   seconds in each bad posture while still / desk work (cumulative)
  move_s  seconds spent moving (walking / standing / reaching) (cumulative)
  n_fwd, n_left, n_right, n_rec   number of alerts raised since start, per posture (cumulative)
  CS      two hex digits = XOR of all characters between '$' and '*'. Silently drop lines with a wrong checksum.
Identity: worn_s = up_s + fwd_s + left_s + right_s + rec_s + move_s.

2) Calibration progress line:
  $TGC,sid,seq,stage,remain_s,reason,lean_up_x10,lean_lo_x10*CS
Fields (all integers):
  sid          session identifier
  seq          packet counter
  stage        0 = calibration needed, 1 = get ready (5 s), 2 = sit comfortably and keep still (10 s), 3 = lean forward about 30 degrees now (8 s), 4 = hold the lean and keep still (10 s), 5 = accepted, 6 = rejected, 7 = running
  remain_s     seconds left in the current step
  reason       valid at stage 6: 1 = not still enough, 2 = lean size outside 15-60 deg, 3 = gravity reading wrong, 4 = sensors disagree on lean size, 5 = pose missing, 6 = not enough upright data (sensor problem)
  lean_up_x10  upper sensor measured lean in tenths of a degree (valid at stages 5 and 6)
  lean_lo_x10  lower sensor measured lean in tenths of a degree (valid at stages 5 and 6)
  CS           two hex digits = XOR of all characters between '$' and '*'. Drop lines with a wrong checksum.

3) Serial monitor text lines (not data packets; no checksum required):
  #TG,...    diagnostic line from the ARIES board
  #ESP,...   diagnostic line from the ESP32 BLE bridge

Commands to the device (write to the RX characteristic, always end with '\n'):
  "CAL\n"      starts calibration
  "CANCEL\n"   stops calibration in progress
  "RECAL\n"    alias of "CAL\n"

Power-on calibration behavior:
  The belt starts by itself at power-on in stage 0 (st = 0) and sends nothing useful until calibration is done.
  Calibration is lost at every power-off; the app prompts for calibration again after power-on.

Delta rule (very important): the counters are cumulative since the board started. Keep the last accepted packet. For a new packet with the same sid and larger-or-equal worn_s, the time to store is the difference of every counter. If sid changed or any counter went down, the board restarted: use the packet's counters as the delta (they started from 0) and mark the row "backlog". Never store a negative delta. Ignore packets with st != 1 for counting (never write statistics while st != 1; still show calibrating or sensor problem live).

Definitions used by every screen:
  worn time        = worn_s delta
  work time        = up + fwd + left + right + rec (time sitting or working still)
  correct posture  = up
  bad posture      = fwd + left + right + rec
  posture score    = 100 * up / (up + fwd + left + right + rec)   (0 if the divisor is 0)
  moving time      = move_s delta  (label it "Walking / standing / moving"; this version cannot separate walking from standing)
