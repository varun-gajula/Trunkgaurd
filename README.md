# TrunkGuard: A Phone-Connected Wearable for Real-Time Trunk Posture Monitoring with On-Device Neural Classification Using Dual MPU6050 Sensors on VEGA ARIES v3

## What it does

TrunkGuard is a wearable trunk-posture monitor. Two MPU6050 inertial sensors mounted on the upper and lower trunk feed a VEGA ARIES v3 microcontroller, which runs calibration, on-device posture/context neural classification, and alert timing. The ARIES sends one-second status lines over UART to an ESP32 acting solely as a Bluetooth Low Energy (BLE) Nordic UART Service bridge. The TrunkGuard Android app (Expo / React Native) receives those lines, guides calibration over BLE, stores daily posture summaries locally in SQLite, raises posture notifications, shows daily/weekly analysis and a raw belt serial monitor, and supports optional fully offline on-device Llama advice (all data stays on the phone).

## Repository layout

```text
firmware/
  aries/trunkguard_sketch/   VEGA ARIES v3 sketch (.ino, trunkguard_core.h, tg_model.h)
  esp32_ble_bridge/          ESP32 BLE Nordic UART bridge sketch (esp32_ble_bridge.ino)
  tests/tg_bringup_test/     Hardware bring-up test (buzzer, LED, I2C ACK for 0x68/0x69)
  golden/                    Golden replay CSV files
models/                      Exported NumPy network files (.npz)
data/
  recordings/                Recorded sensor sessions (.csv and .json metadata)
  clean/                     Cleaned session CSVs and calibration JSONs
app/                         Expo / React Native Android app (source only)
tools/                       Python logger, cleaning, training, export scripts & run logs
docs/                        System block diagram, wiring diagram, architecture figures
```

Each Arduino sketch lives inside a folder matching its `.ino` filename so it opens directly in Arduino IDE.

## System diagrams

- [TrunkGuard System Block Diagram](docs/TrunkGuard%20System%20Block%20Diagram.png)
- [TrunkGuard System Architecture Diagram](docs/TrunkGuard%20System%20Architecture%20Diagram.png)
- [VEGA ARIES Wiring Diagram](docs/VEGA%20ARIES%20Wiring%20Diagram.png)
- [3D Gravity and Lean Angle Diagram](docs/3D%20Gravity%20and%20Lean%20Angle%20Diagram.png)
- [Posture Monitoring Alert Flowchart](docs/Posture%20Monitoring%20Alert%20Flowchart.png)
- [TrunkGuard Posture App Dashboard](docs/TrunkGuard%20Posture%20App%20Dashboard.png)

## Hardware list

- VEGA ARIES v3 development board
- Two MPU6050 6-axis IMU modules (upper and lower trunk)
- ESP32 DevKit (BLE bridge only)
- Active buzzer (2-pin)
- Red LED (with current-limiting resistor, e.g. 330 ohm)
- Power bank (5 V supply)

## Wiring summary

| Component | Connection |
|---|---|
| Upper MPU6050 (`0x68`) | `AD0` to `GND`; I2C port 1 (`SDA_1` = `J1` pin 2, `SCL_1` = `J1` pin 1) |
| Lower MPU6050 (`0x69`) | `AD0` to `3V3`; shared I2C port 1 (`SDA_1` = `J1` pin 2, `SCL_1` = `J1` pin 1) |
| ESP32 BLE bridge (UART1, `115200` baud) | ARIES `J2` pin 13 (`TX1`) → ESP32 `GPIO16` (`RX2`); ARIES `J2` pin 15 (`RX1`) ← ESP32 `GPIO17` (`TX2`); shared `GND` |
| Active buzzer | `GPIO4` (`J2` pin 14) to `+`, `GND` to `-` |
| Red LED | `GPIO5` (`J2` pin 12) → 330 ohm resistor → LED anode, cathode to `GND` |

## Build and upload firmware (Arduino IDE)

### VEGA ARIES v3 sketch
1. Open Arduino IDE with the VEGA ARIES board package installed.
2. Open `firmware/aries/trunkguard_sketch/trunkguard_sketch.ino` (keeping `trunkguard_core.h` and `tg_model.h` in the same folder).
3. Select the VEGA ARIES v3 board and its serial port.
4. Click **Upload**. USB Serial Monitor runs at `115200` baud and prints debug lines (`$TGR`, `$TGF`, `#TG`).

### ESP32 BLE bridge sketch
1. Open Arduino IDE with the ESP32 board package installed.
2. Open `firmware/esp32_ble_bridge/esp32_ble_bridge.ino`.
3. Select **ESP32 Dev Module** and its serial port.
4. Click **Upload**. The bridge starts advertising automatically at power-on as `TrunkGuard-XXXX` (last 2 bytes of the ESP32 MAC address). Onboard LED (`GPIO2`) blinks while advertising and stays steady when connected.

### Hardware bring-up test (optional)
Open `firmware/tests/tg_bringup_test/tg_bringup_test.ino` on the VEGA ARIES v3 to verify the buzzer (`GPIO4`), external LED (`GPIO5`), and I2C responses from `0x68` and `0x69` at `115200` baud.

## Build and run the Android app

TrunkGuard uses native modules (`react-native-ble-plx`, `llama.rn`, `@notifee/react-native`, `expo-sqlite`), so it requires an **Expo development build** or release APK (not Expo Go).

```bash
cd app
npm install
npx expo prebuild --platform android   # generates android/ via Expo CNG
npx expo run:android                   # build & install debug dev build
```

For a standalone release APK:

```bash
cd app/android
./gradlew assembleRelease
```

Checks and protocol unit tests:

```bash
cd app
npm run typecheck
npm run lint
npm test
```

> **Note:** On-device LLM models (`*.gguf`) are not stored in this repository. Import a `.gguf` model from the app's Settings screen (or place it in `app/assets/models/` before building). Without a loaded model, the app falls back to rule-based advice derived solely from stored belt data.

## BLE protocol and packet format

Transport: BLE **Nordic UART Service (NUS)**

- Service UUID: `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`
- TX characteristic (device → phone, `NOTIFY`): `6E400003-B5A3-F393-E0A9-E50E24DCCA9E`
- RX characteristic (phone → device, `WRITE`): `6E400002-B5A3-F393-E0A9-E50E24DCCA9E`

Notifications arrive in chunks of up to 20 bytes; concatenate and split on `\n`. Data packets end with `*CS` where `CS` is the 2-hex-digit XOR of all characters between `$` and `*`.

### Status packet (`$TGS`, sent once per second)

```text
$TGS,sid,seq,st,post,act,alert,flex,lat,worn_s,up_s,fwd_s,left_s,right_s,rec_s,move_s,n_fwd,n_left,n_right,n_rec*CS
```

- `sid`: session id chosen at calibration after power-up (new value indicates restart)
- `seq`: packet counter (+1 per packet)
- `st`: `0` = not running (needs calibration or calibrating), `1` = running, `2` = sensor problem
- `post`: `0` forward lean, `1` left lean, `2` reclined, `3` right lean, `4` upright
- `act`: `0` still / desk work, `1` moving (walking, standing, reaching)
- `alert`: `0` none, otherwise `post + 1` (`1` forward, `2` left, `3` reclined, `4` right) while active
- `flex`, `lat`: trunk forward/back and side angles in degrees
- `worn_s`, `up_s`, `fwd_s`, `left_s`, `right_s`, `rec_s`, `move_s`: cumulative seconds since start (`worn_s = up_s + fwd_s + left_s + right_s + rec_s + move_s`)
- `n_fwd`, `n_left`, `n_right`, `n_rec`: cumulative alert counts since start

### Calibration packet (`$TGC`)

```text
$TGC,sid,seq,stage,remain_s,reason,lean_up_x10,lean_lo_x10*CS
```

- `stage`: `0` calibration needed, `1` get ready (5 s), `2` sit comfortably and keep still (10 s), `3` lean forward ~30 deg (8 s), `4` hold lean still (10 s), `5` accepted, `6` rejected, `7` running
- `remain_s`: seconds remaining in the current step
- `reason` (stage `6`): `1` not still enough, `2` lean outside 15–60 deg, `3` gravity reading wrong, `4` sensors disagree on lean size, `5` pose missing, `6` not enough upright data
- `lean_up_x10`, `lean_lo_x10`: measured lean in tenths of a degree (stages `5` and `6`)

### Text lines and commands

- `#TG,...`: diagnostic lines from the ARIES board
- `#ESP,...`: diagnostic lines from the ESP32 BLE bridge
- Phone → belt (RX, `\n`-terminated): `CAL\n` (start calibration), `CANCEL\n` (stop calibration), `RECAL\n` (alias of `CAL\n`), `TEST\n` (buzzer/LED hardware test)

Full details are in [`app/docs/PROTOCOL.md`](app/docs/PROTOCOL.md).

## Python tools

The `tools/` directory holds the host-side scripts:

- `logger.py` — records serial data sessions
- `capture.py` — captures serial output
- `check_recording.py` — checks recorded sessions
- `clean_recording.py` — cleans and calibrates recordings
- `train_models.py` — trains the posture and context networks
- `export_models.py` — exports trained models to C header format (`tg_model.h`)

## Limitations

- The neural classification model was trained on a **single participant**.
- Reported results come from **replay of recorded data**, not multi-participant live trials.
- Calibration is held in RAM and lost at every power-off; the wearer must recalibrate after each power-on.
- Movement detection cannot separate walking from standing (both are counted under moving time).
