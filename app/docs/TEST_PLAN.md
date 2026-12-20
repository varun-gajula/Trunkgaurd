# TrunkGuard Test Plan

## 1. Automated Unit Tests (`npm test`)
Run `npm run test` (`node scripts/run-protocol-tests.mjs`):
1. **Protocol Parsing & Checksum**:
   - Parses the exact `docs/PROTOCOL.md` sample line `$TGS,42603,299,1,1,0,0,12,-52,266,46,58,33,48,27,54,2,1,2,1*71`.
   - Verifies XOR checksum over characters between `$` and `*`.
   - Drops lines with wrong checksum, missing `$TGS,`, wrong field count, or out-of-range enums.
2. **20-Byte BLE Chunk Reassembly**:
   - Splits `$TGS,...*CS\n` lines into <= 20-byte chunks and verifies `LineChunkAssembler` outputs complete lines.
3. **Delta & Backlog Rule**:
   - Ignores `st != 1` packets for counter deltas while keeping live state available.
   - Computes counter diffs when `sid` matches and counters do not decrease (`isBacklog = false`).
   - Marks `isBacklog = true` and uses packet counters as delta when `sid` changes or any counter decreases; never produces negative deltas.
4. **Posture Definitions**:
   - Verifies `wornTime`, `workTime`, `correctPosture`, `badPosture`, `movingTime`, and `postureScore` (including `0` when `workTime === 0`).
5. **AI Advice Number Guard & Fallback**:
   - Verifies `buildFallbackDailyAdvice` and `buildFallbackWeeklyAdvice` emit the 4-part structured format grounded in real input metrics.
   - Verifies `validateAdviceNumbers` accepts outputs whose numbers all exist in the input JSON, and rejects outputs containing hallucinated numbers.
6. **Notification Rate-Limiting & Quiet Hours**:
   - Verifies 60s per-posture cooldown, quiet-hours wrap-around windows (e.g., `22:00` to `07:00`), and reconnect/backlog summary threshold.

## 2. Static Checks
- `npx expo lint` (0 errors, 0 warnings)
- `npx tsc --noEmit` (0 TypeScript errors)

## 3. Demo Mode Functional Verification (No Hardware Needed)
1. **Home Dashboard**:
   - Open `Settings` -> enable **Demo mode**.
   - Verify status switches to `Demo Mode · TrunkGuard-DEMO`, `Packets accepted` increments at 1 Hz, `Dropped` stays `0`, live posture & `flex`/`lat` angles update every second.
   - Tap `Recalibrate`: verify `st = 0` (`Calibrating`) displays live for ~3 seconds without adding to daily counters, then resumes `st = 1` (`Running`).
   - In `Settings`, tap **Simulate Board Restart (Backlog)** and verify `isBacklog` increments on Daily Analysis.
2. **Daily Analysis**:
   - Verify Posture Score %, Worn Time, Work Time, Correct Posture, and `Walking / standing / moving` match `docs/PROTOCOL.md`.
   - Verify colour-blind-safe pie chart (green/amber/blue/purple/red/grey) and hour-by-hour stacked bar chart (`Correct vs Bad` minutes per hour).
   - Verify **Longest Good-Posture Streak** is non-zero and updates as upright segments grow.
   - Navigate backward/forward across dates.
3. **Alerts**:
   - Verify Forward, Left, Right, and Reclined alert counts and **Alerts per Hour** bar chart.
   - Tap an alert row and verify navigation to **Daily Analysis** set to that alert's date.
   - Verify per-posture 60s rate limit and Quiet Hours suppression.
   - Verify reconnect/backlog triggers a single summary notification (`"N alerts while you were away"`) rather than individual alerts.
4. **AI Daily Advice**:
   - Without a `.gguf` model loaded, tap **Generate Daily Advice** -> verify the 4-part **Rule-Based Fallback** advice is generated from the day's real JSON numbers.
   - Import a `.gguf` model via file picker or bundle in `assets/models/*.gguf` -> load model -> verify `Model load time` and `tok/s` appear in Diagnostics and output passes the numeric verification check.
5. **Weekly Analysis**:
   - Verify 7-day score bar chart, stacked daily posture bar chart, weekly distribution pie chart, **Best Day**, **Worst Day**, **Most Common Bad Posture**, and **Change vs Previous Week** (pp).
6. **Posture Improvement**:
   - Verify Goal Ring, 7-day and 30-day trend comparison, current & best day streaks, **Where You Slip** (worst posture & worst hours), 14-day **Alerts per Worn Hour** chart, milestone badges, and **Focus for Tomorrow** sentence.
7. **Settings**:
   - Export **CSV** and **JSON** and verify both contain telemetry, daily summaries, and alerts.
   - Verify **Diagnostics** shows last packet age, `seq` packet loss %, model load time, and tokens/sec.
   - Verify **About** displays `"Built with Llama"` and Llama 3.2 Community License attribution.
   - Verify **Delete All Data** prompts for confirmation and resets SQLite tables cleanly.

## 4. Release APK Verification (Offline, No Metro)
1. Build `android\app\build\outputs\apk\release\app-release.apk` with `gradlew.bat assembleRelease`.
2. Uninstall any debug dev-client if needed, install `app-release.apk` via `adb install -r`.
3. Launch with Metro stopped and airplane mode / no laptop connection: verify app boots directly into Home Dashboard, Demo Mode works, charts render, and local SQLite persists across app restarts.
