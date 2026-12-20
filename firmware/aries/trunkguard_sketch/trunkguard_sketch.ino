// TrunkGuard for VEGA ARIES v3 (Arduino IDE) - phone-guided version.
// Two MPU6050 sensors (upper 0x68, lower/waist 0x69) on I2C port 1.
//
// HOW IT WORKS (no laptop needed once the sketch is uploaded)
//   1. Power on. The board starts by itself and waits: "calibration needed". Nothing is classified and no alert is given.
//   2. The phone app (connected through the ESP32 Bluetooth bridge) shows a Calibrate button. When it is pressed the app sends
//      the line CAL. The board then goes through the steps below and the APP tells you what to do (the board sends the step
//      and the seconds left as $TGC packets, and every line it prints is also shown in the app's Serial Monitor screen):
//        1 get ready  (5 s)   sit the way you normally sit and put the phone down
//        2 upright    (10 s)  sit comfortably, back supported, keep completely still
//        3 lean now   (8 s)   lean forward about 30 degrees, back straight
//        4 hold lean  (10 s)  keep still in that lean
//        5 accepted -> running   (or rejected: the reason is sent and the board waits for the next CAL)
//   3. While running it classifies your posture two ways (threshold rule and a small network). A second small network decides
//      whether alerts are allowed (still / desk work) or blocked (reaching, walking).
//   4. ALERT: when the same bad posture is held for 15 s (reclined, forward lean, left lean or right lean) in an allowed
//      context (never while walking or reaching):
//        reclined               -> red LED blinks at 2 Hz (external LED and on-board red LED)
//        forward / left / right -> buzzer: sounds 2 s, silent 5 s, repeats while the posture is held
//      It stops about 1 s after you leave the posture or start moving about.
//   On-board RGB LED: short green blip every 2 s = powered and alive, yellow steady = a sensor is not working.
//   There is no push button. Calibration is only started from the phone (or from the Serial Monitor by typing CAL).
//
// SERIAL PORTS
//   Serial  (UART0, USB): debug lines ($TGR, $TGF, #TG). Typing CAL in the Serial Monitor also starts a calibration.
//   Serial1 (UART1, J2 pin 13 = TX, J2 pin 15 = RX) : link to the ESP32 -> phone. Lines sent (one per line, '\n' at the end):
//       $TGS,sid,seq,st,post,act,alert,flex,lat,worn_s,up_s,fwd_s,left_s,right_s,rec_s,move_s,n_fwd,n_left,n_right,n_rec*CS   1 per second
//       $TGC,sid,seq,stage,remain_s,reason,lean_up_x10,lean_lo_x10*CS    1 per second while not running, and at every step change
//       #TG,...   text lines (the "serial monitor" shown in the app)
//   Lines from the phone:  CAL (start calibration), CANCEL (stop a calibration in progress), RECAL (same as CAL),
//                          BLE0 / BLE1 (sent by the ESP32 when the phone disconnects / connects; BLE0 gives one short buzz),
//                          TEST (buzzer sounds 1 s, then the red LEDs blink 2 s: checks the output wiring without any posture)
//   Wiring: ARIES J2 pin 13 -> ESP32 GPIO16 (RX2),  ARIES J2 pin 15 -> ESP32 GPIO17 (TX2),  GND to GND.
//
// MODES (set TG_MODE below)
//   0 = run (calibrate from the phone, classify, alert)
//   1 = stream raw data, one line per sample: t_ms,ax1,ay1,az1,gx1,gy1,gz1,ax2,ay2,az2,gx2,gy2,gz2
//       (the same format your logger.py already reads, so you can record more data with this sketch)
//
// Files in this sketch folder: trunkguard_sketch.ino, trunkguard_core.h, tg_model.h (all three are needed).

// ---- settings ---------------------------------------------------------------------------------
#define TG_MODE 0

// Which postures raise an alert (default in trunkguard_core.h: reclined, forward, left, right) and how long they must be
// held (TG_PERSIST decisions of 0.5 s: 30 = 15 s). Which output each alert uses is set by the two masks below.
#define TG_LED_MASK  (1u << TG_CLS_RECLINED)                                                        // red LED blink
#define TG_BUZZ_MASK ((1u << TG_CLS_FORWARD_LEAN) | (1u << TG_CLS_LEFT_LEAN) | (1u << TG_CLS_RIGHT_LEAN))  // buzzer

// Buzzer: plain 2-pin ACTIVE buzzer on GPIO4 (J2 pin 14): buzzer + to GPIO4, buzzer - to GND (drawing under 10 mA).
// The buzzer sounds when the pin is HIGH and is silent the rest of the time.
// Do not use 22/23/24 (RGB LED) or the I2C pins (J1 pins 1 and 2).
#define TG_BUZZER_PIN 4
#define TG_BUZZER_ACTIVE_LOW 0     // 0 = sounds when the pin is HIGH (plain 2-pin buzzer). Use 1 only for a low-trigger module.
// Isolation switches: set one to 0 to leave that output pin completely untouched (the pin is not even set as an output).
// Use them to find out whether driving a pin disturbs the sensors or freezes the board.
#define TG_BUZZER_ENABLE 1
#define TG_EXT_LED_ENABLE 1
#define TG_BUZZ_ON_MS 2000         // sound for 2 s ...
#define TG_BUZZ_OFF_MS 5000        // ... then silent for 5 s, repeating
#define TG_DISC_BUZZ_MS 300        // one short buzz when the phone disconnects from the Bluetooth module (the ESP32 tells us)

// External red LED (reclined alert): plain 2-pin LED on GPIO5 (J2 pin 12) -> 330 ohm resistor -> LED long leg (anode);
// LED short leg (cathode) -> GND.
#define TG_EXT_LED_PIN 5
#define TG_EXT_LED_ACTIVE_LOW 0    // 0 = LED lights when the pin is HIGH

// Phone link through the ESP32 (UART1). 0 = switch it off.
#define TG_BT 1
#define TG_BT_PORT Serial1
#define TG_BT_BAUD 115200

// Bench testing only: how long a bad posture must be held before the alert starts, in decisions of 0.5 s.
// The product value is 30 (15 s) and is the default. Remove the // below to test with 3 s (6 decisions), then put it back.
// #define TG_PERSIST 6

// 1 = the board also reads commands (CAL, CANCEL, TEST) typed in the USB Serial Monitor. 0 = only from the phone.
#define TG_USB_CMD 0

// Debug aid for a board that stops: 1 = the on-board RGB LED shows where the program is. If the board stops, the colour that
// stays on tells where: CYAN = reading commands, MAGENTA = sending data, BLUE = reading the sensors (I2C), WHITE = classifying.
// While it runs normally these colours flicker faintly. Set to 0 once the problem is found.
#define TG_HANG_LED 1

// 1 = also print $TGR and the 13 context features ($TGF) on the USB serial monitor (not sent to the phone)
#define TG_DEBUG 1

// 1 = an alert also needs the posture network to agree with the threshold rule (fewer false alerts, more misses)
// #define TG_REQUIRE_NET_AGREE 1

#define LED_R 24            // on-board RGB LED, active low (LOW = on), per the C-DAC board documentation
#define LED_G 22
#define LED_B 23

// calibration step lengths (ms). The quietest 5 s of each held pose is used.
#define D_READY 5000UL
#define D_UP    10000UL
#define D_PREP  8000UL
#define D_LEAN  10000UL
#define D_OK    2000UL
// -----------------------------------------------------------------------------------------------

#include <Wire.h>
#include "trunkguard_core.h"

TwoWire Wire(1);            // I2C port 1: SDA_1 = J1 pin 2, SCL_1 = J1 pin 1 (same as the C-DAC MPU example)

#define SAMPLE_MS 33        // 30 Hz, the rate the networks were trained at. Do not change without retraining.
#define REG_SMPLRT_DIV 0x19
#define REG_CONFIG 0x1A
#define REG_GYRO_CONFIG 0x1B
#define REG_ACCEL_CONFIG 0x1C
#define REG_ACCEL_XOUT_H 0x3B
#define REG_PWR_MGMT_1 0x6B

static const int ADDR[2] = {0x68, 0x69};
static bool sensorOk[2] = {false, false};
static int raw[2][6];                // ax ay az gx gy gz, raw counts

static TG tg;                        // all state of the TrunkGuard core (about 22 KB)
// The numbers are sent to the app as "stage" in $TGC, do not reorder.
enum Stage { ST_IDLE = 0, ST_READY = 1, ST_UP = 2, ST_PREP = 3, ST_LEAN = 4, ST_OK = 5, ST_FAIL = 6, ST_RUN = 7 };
static Stage stage = ST_IDLE;
static int calFail = 0;              // reason code of the last rejected calibration (0 = none)
static unsigned long stageStart = 0, nextMs = 0, runStart = 0, lastTryMs = 0;
static unsigned long maxUs = 0;      // slowest sample step so far (microseconds)

// ---------- text output: USB monitor and phone ----------
static void say(const char* s) {
  Serial.println(s);
#if TG_BT
  TG_BT_PORT.println(s);
#endif
}
static int roundi(float x) { return (int)floorf(x + 0.5f); }
static void fmt1(char* o, int n, float x) {          // one decimal without float printf support
  int v = roundi(x * 10.0f); int a = v < 0 ? -v : v;
  snprintf(o, n, "%s%d.%d", v < 0 ? "-" : "", a / 10, a % 10);
}

// ---------- LED helpers (active low) ----------
static void led(bool r, bool g, bool b) {
  digitalWrite(LED_R, r ? LOW : HIGH);
  digitalWrite(LED_G, g ? LOW : HIGH);
  digitalWrite(LED_B, b ? LOW : HIGH);
}
static void extLed(bool on) {
#if TG_EXT_LED_ENABLE
  digitalWrite(TG_EXT_LED_PIN, (on != (TG_EXT_LED_ACTIVE_LOW != 0)) ? HIGH : LOW);
#endif
}

// ---------- MPU6050 (same call pattern as the C-DAC example) ----------
static void mpuWrite(int addr, int reg, int data) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(data);
  Wire.endTransmission(true);
  delayMicroseconds(100);
}
static void mpuInit(int addr) {
  mpuWrite(addr, REG_SMPLRT_DIV, 0x07);
  mpuWrite(addr, REG_PWR_MGMT_1, 0x01);
  mpuWrite(addr, REG_CONFIG, 0x03);          // low-pass about 44 Hz
  mpuWrite(addr, REG_GYRO_CONFIG, 0x08);     // +-500 deg/s  -> 65.5 counts per deg/s
  mpuWrite(addr, REG_ACCEL_CONFIG, 0x00);    // +-2 g        -> 16384 counts per g
}
// A missing sensor reads as all 0x00 or all 0xFF on this board, so check the data itself.
static bool mpuRead(int addr, int* out) {
  Wire.beginTransmission(addr);
  Wire.write(REG_ACCEL_XOUT_H);
  if (Wire.endTransmission(true) != 0) return false;     // the sensor did not answer: do not start a read that could wait forever
  Wire.requestFrom(addr, 14, true);
  unsigned char b[14];
  for (int i = 0; i < 14; i++) { b[i] = Wire.read(); }
  Wire.endTransmission(true);
  bool z = true, f = true;
  for (int i = 0; i < 14; i++) { if (b[i] != 0x00) z = false; if (b[i] != 0xFF) f = false; }
  if (z || f) return false;
  out[0] = (short)((b[0] << 8) | b[1]);  out[1] = (short)((b[2] << 8) | b[3]);  out[2] = (short)((b[4] << 8) | b[5]);
  out[3] = (short)((b[8] << 8) | b[9]);  out[4] = (short)((b[10] << 8) | b[11]); out[5] = (short)((b[12] << 8) | b[13]);
  return true;
}
static void toRaw(TGRaw* r) {
  for (int k = 0; k < 3; k++) {
    r->a1[k] = raw[0][k] / 16384.0f;  r->g1[k] = raw[0][3 + k] / 65.5f;
    r->a2[k] = raw[1][k] / 16384.0f;  r->g2[k] = raw[1][3 + k] / 65.5f;
  }
}
static bool readSensors(unsigned long now) {
  for (int i = 0; i < 2; i++) {
    if (sensorOk[i]) {
      if (!mpuRead(ADDR[i], raw[i])) { sensorOk[i] = false; lastTryMs = now; }
    } else if (now - lastTryMs >= 2000) {     // try to bring a lost sensor back every 2 s
      lastTryMs = now; mpuInit(ADDR[i]); sensorOk[i] = mpuRead(ADDR[i], raw[i]);
    }
  }
  return sensorOk[0] && sensorOk[1];
}

static void buzzer(bool on) {
#if TG_BUZZER_ENABLE
  digitalWrite(TG_BUZZER_PIN, (on != (TG_BUZZER_ACTIVE_LOW != 0)) ? HIGH : LOW);
#endif
}

// ---------- alert outputs ----------
// No calibration colours: calibration is shown only in the phone app.
static bool buzzActive = false;
static unsigned long buzzStart = 0;
static unsigned long blipUntil = 0;       // short buzz (phone disconnected)
static unsigned long testStart = 0;       // phone command TEST: buzzer 1 s, then the red LEDs blink for 2 s (checks the wiring)
static void updateOutputs(unsigned long now) {
  bool buzz = false, redBlink = false;
  bool bothOk = sensorOk[0] && sensorOk[1];
  if (testStart) {
    unsigned long te = now - testStart;
    if (te < 3000) {
      bool on = (te < 1000) || ((te / 250) % 2 == 0);
      buzzer(te < 1000); extLed(on); led(on, false, false);
      return;
    }
    testStart = 0;
  }
#if TG_MODE == 1
  led(false, false, true);
#else
  if (stage == ST_RUN && bothOk && tg.alert) {
    if ((TG_LED_MASK >> tg.alert_class) & 1u) redBlink = ((now / 250) % 2 == 0);        // 2 Hz
    if ((TG_BUZZ_MASK >> tg.alert_class) & 1u) {
      if (!buzzActive) { buzzActive = true; buzzStart = now; }                          // first sound at the start of the alert
      buzz = ((now - buzzStart) % (TG_BUZZ_ON_MS + TG_BUZZ_OFF_MS)) < TG_BUZZ_ON_MS;
    } else buzzActive = false;
  } else buzzActive = false;

  if (redBlink) led(true, false, false);
  else if (!bothOk) led(true, true, false);                       // yellow: a sensor is not working
  else if ((now % 2000) < 60) led(false, true, false);            // green blip = powered and alive
  else led(false, false, false);
#endif
  extLed(redBlink);
  if (blipUntil) { if ((long)(now - blipUntil) < 0) buzz = true; else blipUntil = 0; }
  buzzer(buzz);
}

// ---------- phone link (via the ESP32 Bluetooth bridge) ----------
static unsigned int btSid = 0;
static unsigned long btSeq = 0, calSeq = 0, telLast = 0;
static unsigned long cntWorn = 0, cntMove = 0, cntCls[5] = {0, 0, 0, 0, 0}, cntAlert[5] = {0, 0, 0, 0, 0};
static int prevAlert = 0;
static char cmdBuf[24]; static int cmdLen = 0;

#if TG_MODE != 1 && TG_BT
// $TGS,sid,seq,st,post,act,alert,flex,lat,worn_s,up_s,fwd_s,left_s,right_s,rec_s,move_s,n_fwd,n_left,n_right,n_rec*CS
//   sid   number chosen once after power-up (a new value means the board was restarted)
//   seq   packet counter; st: 0 not running (calibration needed or in progress), 1 running, 2 sensor problem
//   post  0 forward, 1 left, 2 reclined, 3 right, 4 upright;  act: 0 still / desk work, 1 moving
//   alert 0 none, else posture + 1 (1 forward, 2 left, 3 reclined, 4 right)
//   flex, lat: trunk angles in degrees;  *_s: seconds since start (cumulative);  n_*: alerts since start (cumulative)
static void sendChecked(const char* body) {
  unsigned cs = 0; for (const char* p = body; *p; p++) cs ^= (unsigned char)*p;
  char out[200];
  snprintf(out, sizeof(out), "$%s*%02X", body, cs);
  TG_BT_PORT.println(out);
#if TG_DEBUG
  Serial.println(out);
#endif
}
static void telemetryTick(bool ok) {
  bool run = (stage == ST_RUN);
  if (run && ok) {
    cntWorn++;
    if (tg.allowed) cntCls[tg.thr_class]++; else cntMove++;
    if (tg.alert && !prevAlert) cntAlert[tg.alert_class]++;
  }
  prevAlert = (run && tg.alert) ? 1 : 0;
  int st = !run ? 0 : (ok ? 1 : 2);
  int post = run ? tg.thr_class : TG_CLS_UPRIGHT;
  int act = (run && !tg.allowed) ? 1 : 0;
  int al = (run && tg.alert) ? tg.alert_class + 1 : 0;
  int fl = run ? roundi((tg.post_f[0] + tg.post_f[2]) / 2) : 0;
  int la = run ? roundi((tg.post_f[1] + tg.post_f[3]) / 2) : 0;
  char b[170];
  int n = snprintf(b, sizeof(b), "TGS,%u,%lu,%d,%d,%d,%d,%d,%d,%lu,%lu,%lu,%lu,%lu,%lu,%lu,%lu,%lu,%lu,%lu",
    btSid, btSeq++, st, post, act, al, fl, la, cntWorn,
    cntCls[TG_CLS_UPRIGHT], cntCls[TG_CLS_FORWARD_LEAN], cntCls[TG_CLS_LEFT_LEAN], cntCls[TG_CLS_RIGHT_LEAN], cntCls[TG_CLS_RECLINED], cntMove,
    cntAlert[TG_CLS_FORWARD_LEAN], cntAlert[TG_CLS_LEFT_LEAN], cntAlert[TG_CLS_RIGHT_LEAN], cntAlert[TG_CLS_RECLINED]);
  if (n <= 0 || n >= (int)sizeof(b)) return;
  sendChecked(b);
}

// $TGC,sid,seq,stage,remain_s,reason,lean_up_x10,lean_lo_x10*CS
//   stage: 0 calibration needed, 1 get ready, 2 sit upright (still), 3 lean now, 4 hold the lean (still), 5 accepted, 6 rejected, 7 running
//   remain_s: seconds left in this step (0 when the step has no time limit)
//   reason (only meaningful at stage 6): 1 not still enough, 2 lean size outside 15-60 deg, 3 gravity reading wrong,
//           4 sensors disagree on lean size, 5 pose missing, 6 not enough upright data (sensor problem?)
//   lean_*_x10: measured lean of the upper / waist sensor in tenths of a degree (valid at stages 5 and 6)
static unsigned long stageLen(Stage s) {
  switch (s) { case ST_READY: return D_READY; case ST_UP: return D_UP; case ST_PREP: return D_PREP;
               case ST_LEAN: return D_LEAN; case ST_OK: return D_OK; default: return 0; }
}
static void sendCal(unsigned long now) {
  int rem = 0;
  unsigned long len = stageLen(stage);
  if (len > 0) { unsigned long e = now - stageStart; rem = e >= len ? 0 : (int)((len - e + 999) / 1000); }
  char b[90];
  snprintf(b, sizeof(b), "TGC,%u,%lu,%d,%d,%d,%d,%d", btSid, calSeq++, (int)stage, rem, calFail,
           roundi(tg.lean_deg[0] * 10.0f), roundi(tg.lean_deg[1] * 10.0f));
  sendChecked(b);
}
#endif

static void startStage(Stage s, unsigned long now, const char* msg) {
  stage = s; stageStart = now;
  char b[96]; snprintf(b, sizeof(b), "#TG,stage,%s", msg);
  say(b);
#if TG_MODE != 1 && TG_BT
  sendCal(now);
#endif
}

static void startCal(unsigned long now) {
  if (!(sensorOk[0] && sensorOk[1])) { say("#TG,cal,refused,a sensor is not working"); return; }
  memset(&tg, 0, sizeof(tg)); tg_cal_reset(&tg); maxUs = 0; calFail = 0; buzzActive = false;
  startStage(ST_READY, now, "calibration started: get ready, sit comfortably, put the phone down");
}
static void handleCommand(const char* c, unsigned long now) {
  if (strcmp(c, "CAL") == 0 || strcmp(c, "RECAL") == 0) startCal(now);
  else if (strcmp(c, "BLE0") == 0) { blipUntil = now + TG_DISC_BUZZ_MS; say("#TG,ble,phone disconnected: short buzz"); }
  else if (strcmp(c, "BLE1") == 0) { say("#TG,ble,phone connected"); }
  else if (strcmp(c, "TEST") == 0) { testStart = now; say("#TG,test,buzzer 1 s then red LEDs blink 2 s"); }
  else if (strcmp(c, "CANCEL") == 0) {
    if (stage >= ST_READY && stage <= ST_LEAN) {
      memset(&tg, 0, sizeof(tg)); tg_cal_reset(&tg); calFail = 0;
      startStage(ST_IDLE, now, "calibration cancelled, waiting for the phone");
    }
  }
}
// reads lines from the phone (UART1) and from the USB monitor
static void pollCommands(unsigned long now) {
  for (int src = 0; src < 2; src++) {
    for (int guard = 0; guard < 64; guard++) {
      int c;
#if TG_USB_CMD
      if (src == 0) { if (Serial.available() <= 0) break; c = Serial.read(); }
#else
      if (src == 0) break;
#endif
#if TG_BT
      else { if (TG_BT_PORT.available() <= 0) break; c = TG_BT_PORT.read(); }
#else
      else break;
#endif
      if (c == '\n' || c == '\r') {
        if (cmdLen > 0) { cmdBuf[cmdLen] = 0; handleCommand(cmdBuf, now); }
        cmdLen = 0;
      } else if (cmdLen < (int)sizeof(cmdBuf) - 1) cmdBuf[cmdLen++] = (char)c;
      else cmdLen = 0;                                          // too long: not a command
    }
  }
}

// ---------- setup ----------
void setup() {
  pinMode(LED_R, OUTPUT); pinMode(LED_G, OUTPUT); pinMode(LED_B, OUTPUT);
  buzzer(false); extLed(false);                                          // set the silent level first so the buzzer never glitches
#if TG_BUZZER_ENABLE
  pinMode(TG_BUZZER_PIN, OUTPUT); buzzer(false);
#endif
#if TG_EXT_LED_ENABLE
  pinMode(TG_EXT_LED_PIN, OUTPUT); extLed(false);
#endif
  led(false, false, false);
  buzzer(true); extLed(true); led(true, false, false); delay(300);     // power-on check: one short beep and a red flash
  buzzer(false); extLed(false); led(false, false, false);
  delay(1700);
  Serial.begin(115200);       // UART0: USB (debug / logging)
  Serial.println("#TG,selftest,buzzer and red LEDs pulsed at power-on");
#if TG_BT
  TG_BT_PORT.begin(TG_BT_BAUD);   // UART1: link to the ESP32 (J2 pin 13 TX, J2 pin 15 RX)
#endif
  Serial.println("#TG,setup,uart ready");
  Wire.begin();
  Serial.println("#TG,setup,i2c started");
  for (int i = 0; i < 2; i++) {
    Serial.print("#TG,setup,configuring sensor "); Serial.println(i == 0 ? "upper_0x68" : "lower_0x69");
    mpuInit(ADDR[i]); delay(50);
    Serial.println("#TG,setup,reading sensor");
    sensorOk[i] = mpuRead(ADDR[i], raw[i]);
    char b[48]; snprintf(b, sizeof(b), "#TG,sensor,%s,%s", i == 0 ? "upper_0x68" : "lower_0x69", sensorOk[i] ? "ok" : "NO_DATA");
    say(b);
  }
  btSid = (unsigned int)((micros() + (unsigned long)(raw[0][0] * 31 + raw[1][1] * 17 + raw[0][5] * 7 + raw[1][3] * 13)) & 0xFFFF);
  if (btSid == 0) btSid = 1;                 // 0 is not used as a session id
#if TG_MODE == 1
  Serial.println("#TG,mode,stream");
#else
  say("#TG,mode,run");
  memset(&tg, 0, sizeof(tg));
  tg_cal_reset(&tg);
  startStage(ST_IDLE, millis(), "calibration needed: press Calibrate in the app");
#endif
  nextMs = millis() + SAMPLE_MS;
}

// ---------- calibration failure text ----------
static const char* calReason(int c) {
  switch (c) {
    case 1: return "not still enough";
    case 2: return "lean size outside 15-60 deg";
    case 3: return "gravity reading wrong";
    case 4: return "sensors disagree on lean size";
    case 6: return "not enough upright data (sensor problem?)";
    default: return "pose missing";
  }
}

// ---------- loop ----------
void loop() {
  unsigned long now = millis();
  updateOutputs(now);
#if TG_MODE == 0
#if TG_HANG_LED
  led(false, true, true);                                              // cyan
#endif
  pollCommands(now);
#if TG_BT
  if (now - telLast >= 1000) {
#if TG_HANG_LED
    led(true, false, true);                                            // magenta
#endif
    telLast += 1000; if (now - telLast > 3000) telLast = now;
    bool okNow = sensorOk[0] && sensorOk[1];
    telemetryTick(okNow);
    if (stage != ST_RUN) sendCal(now);
    static int infoTick = 0;
    if (++infoTick >= 5) {                                           // every 5 s: sensor and stage summary for the app's monitor
      infoTick = 0;
      char b[72]; snprintf(b, sizeof(b), "#TG,info,sensors,%s,%s,stage,%d", sensorOk[0] ? "ok" : "NO_DATA", sensorOk[1] ? "ok" : "NO_DATA", (int)stage);
      say(b);
    }
  }
#endif
#endif
  if ((long)(now - nextMs) < 0) return;
  nextMs += SAMPLE_MS;
  if ((long)(now - nextMs) > 5 * SAMPLE_MS) nextMs = now + SAMPLE_MS;     // far behind: resync

#if TG_HANG_LED
  led(false, false, true);                                              // blue
#endif
  bool ok = readSensors(now);
  TGRaw r;
  if (ok) toRaw(&r);

#if TG_MODE == 1
  if (!ok) return;
  Serial.print((long)now);
  for (int k = 0; k < 3; k++) { Serial.print(","); Serial.print(r.a1[k], 3); }
  for (int k = 0; k < 3; k++) { Serial.print(","); Serial.print(r.g1[k], 2); }
  for (int k = 0; k < 3; k++) { Serial.print(","); Serial.print(r.a2[k], 3); }
  for (int k = 0; k < 3; k++) { Serial.print(","); Serial.print(r.g2[k], 2); }
  Serial.println();
#else
  unsigned long e = now - stageStart;
  switch (stage) {
    case ST_IDLE:
      break;                                                               // waiting for CAL from the phone
    case ST_READY:
      if (e >= D_READY) { tg_cal_reset(&tg); startStage(ST_UP, now, "sit comfortably and keep STILL (10 s)"); }
      break;
    case ST_UP:
      if (ok) tg_cal_push(&tg, &r);
      if (e >= D_UP) {
        if (!tg_cal_capture(&tg, 0)) { calFail = 6; say("#TG,cal,REJECTED,not enough upright data (sensor problem?)"); startStage(ST_FAIL, now, "calibration rejected"); break; }
        startStage(ST_PREP, now, "lean forward about 30 deg now, back straight");
      }
      break;
    case ST_PREP:
      if (e >= D_PREP) { tg_cal_reset(&tg); startStage(ST_LEAN, now, "hold the lean and keep STILL (10 s)"); }
      break;
    case ST_LEAN:
      if (ok) tg_cal_push(&tg, &r);
      if (e >= D_LEAN) {
        int code = 5;
        if (tg_cal_capture(&tg, 1)) code = tg_cal_finish(&tg);
        char a[16], c[16], b[200];
        fmt1(a, sizeof(a), tg.lean_deg[0]); fmt1(c, sizeof(c), tg.lean_deg[1]);
        if (code == 0) {
          calFail = 0;
          snprintf(b, sizeof(b), "#TG,cal,ok,lean_up_deg,%s,lean_lo_deg,%s", a, c);
          say(b);
          startStage(ST_OK, now, "calibration accepted");
        } else {
          char s0[16], s1[16];
          fmt1(s0, sizeof(s0), tg.capStd[0] * 1000.0f); fmt1(s1, sizeof(s1), tg.capStd[1] * 1000.0f);   // milli-g
          calFail = code;
          snprintf(b, sizeof(b), "#TG,cal,REJECTED,%s,still_upright_mg,%s,still_lean_mg,%s,lean_up_deg,%s,lean_lo_deg,%s", calReason(code), s0, s1, a, c);
          say(b);
          startStage(ST_FAIL, now, "calibration rejected, press Calibrate to try again");
        }
      }
      break;
    case ST_OK:
      if (e >= D_OK) { tg_begin_run(&tg); runStart = now; startStage(ST_RUN, now, "running"); }
      break;
    case ST_FAIL:
      break;                                                               // stays here, with the reason, until the next CAL
    case ST_RUN:
      if (!ok) break;                                                      // yellow LED is shown by updateOutputs(); the phone gets st=2
      {
#if TG_HANG_LED
        led(true, true, true);                                             // white
#endif
        unsigned long u0 = micros();
        int dec = tg_push(&tg, (now - runStart) / 1000.0f, &r);
        unsigned long du = micros() - u0;
        if (du > maxUs) maxUs = du;
        if (dec) {
          static int prevAl = 0;                                           // log every alert start and stop (also visible in the app's monitor)
          if ((tg.alert ? 1 : 0) != prevAl) {
            prevAl = tg.alert ? 1 : 0;
            char b[80]; snprintf(b, sizeof(b), "#TG,alert,%s,%s,output,%s", prevAl ? "START" : "STOP", TG_CLASS_NAMES[tg.alert_class],
                                 ((TG_LED_MASK >> tg.alert_class) & 1u) ? "red LEDs" : "buzzer");
            say(b);
          }
#if TG_BT
          static int decN = 0;
          if (++decN >= 4) {                                               // every 2 s: one readable line for the app's monitor
            decN = 0;
            char b[180];
            snprintf(b, sizeof(b), "#TG,dec,rule,%s,net,%s,ctx_pct,%d,upper_flex,%d,upper_lat,%d,lower_flex,%d,lower_lat,%d,hold,%d,allowed,%d,alert,%d",
                     TG_CLASS_NAMES[tg.thr_class], TG_CLASS_NAMES[tg.net_class], roundi(tg.ctx_smooth * 100.0f),
                     roundi(tg.post_f[0]), roundi(tg.post_f[1]), roundi(tg.post_f[2]), roundi(tg.post_f[3]), tg.cnt, tg.allowed ? 1 : 0, tg.alert ? 1 : 0);
            say(b);
          }
#endif
#if TG_DEBUG
          // USB only:  $TGR,t_ms,flex_up,lat_up,flex_lo,lat_lo,threshold_class,network_class,ctx_prob,alert,max_us
          Serial.print("$TGR,"); Serial.print((long)(now - runStart));
          Serial.print(","); Serial.print(tg.post_f[0], 1); Serial.print(","); Serial.print(tg.post_f[1], 1);
          Serial.print(","); Serial.print(tg.post_f[2], 1); Serial.print(","); Serial.print(tg.post_f[3], 1);
          Serial.print(","); Serial.print(TG_CLASS_NAMES[tg.thr_class]);
          Serial.print(","); Serial.print(TG_CLASS_NAMES[tg.net_class]);
          Serial.print(","); Serial.print(tg.ctx_smooth, 2);
          Serial.print(","); Serial.print(tg.alert ? 1 : 0);
          Serial.print(","); Serial.println((long)maxUs);
          Serial.print("$TGF,"); Serial.print(tg.ctx_prob, 3);
          for (int k = 0; k < 13; k++) { Serial.print(","); Serial.print(tg.ctx_f[k], 3); }
          Serial.println();
#endif
        }
      }
      break;
  }
#endif
}