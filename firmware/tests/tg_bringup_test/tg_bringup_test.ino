// TrunkGuard bring-up test. It checks the buzzer, the external LED and the two sensors one by one, and it cannot freeze:
// the sensors are only asked "do you answer?" (no data read), and the result is printed once per second.
//
// Open the Serial Monitor at 115200. Every second you see one line, for example:
//   t=12 s  buzzer=ON  led=off  sensor 0x68: ANSWERS  sensor 0x69: ANSWERS
// The buzzer sounds for 1 s, then the external LED lights for 1 s, then both are off for 2 s, and it repeats.
// Use the switches below to test one thing at a time (set the others to 0).
#include <Wire.h>
TwoWire Wire(1);                 // I2C port 1: SDA_1 = J1 pin 2, SCL_1 = J1 pin 1

#define TEST_BUZZER 1            // GPIO4 (J2 pin 14), sounds when HIGH
#define TEST_LED 1               // GPIO5 (J2 pin 12), lights when HIGH
#define TEST_I2C 1               // asks 0x68 and 0x69 if they answer
#define BUZZER_PIN 4
#define LED_PIN 5

void setup() {
  Serial.begin(115200);
  Serial.println("bring-up test started");
#if TEST_BUZZER
  digitalWrite(BUZZER_PIN, LOW); pinMode(BUZZER_PIN, OUTPUT);
#endif
#if TEST_LED
  digitalWrite(LED_PIN, LOW); pinMode(LED_PIN, OUTPUT);
#endif
#if TEST_I2C
  Wire.begin();
#endif
  Serial.println("setup done");
}

void loop() {
  static unsigned long s = 0;
  int phase = s % 4;                         // 0 = buzzer, 1 = LED, 2-3 = quiet
  bool bz = (phase == 0), ld = (phase == 1);
#if TEST_BUZZER
  digitalWrite(BUZZER_PIN, bz ? HIGH : LOW);
#endif
#if TEST_LED
  digitalWrite(LED_PIN, ld ? HIGH : LOW);
#endif
  Serial.print("t="); Serial.print((long)s); Serial.print(" s  buzzer="); Serial.print(bz ? "ON " : "off");
  Serial.print("  led="); Serial.print(ld ? "ON " : "off");
#if TEST_I2C
  const int addr[2] = {0x68, 0x69};
  for (int i = 0; i < 2; i++) {
    Wire.beginTransmission(addr[i]);
    int e = Wire.endTransmission(true);
    Serial.print(i == 0 ? "  sensor 0x68: " : "  sensor 0x69: ");
    Serial.print(e == 0 ? "ANSWERS" : "no answer, code ");
    if (e != 0) Serial.print(e);
  }
#endif
  Serial.println();
  s++;
  delay(1000);
}