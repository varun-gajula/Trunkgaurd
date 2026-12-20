// TrunkGuard Bluetooth bridge for an ESP32 (Arduino IDE, board "ESP32 Dev Module").
// The ESP32 is only a Bluetooth modem: every text line that arrives on its UART from the ARIES v3 is sent to the phone
// over Bluetooth Low Energy, and everything the phone writes is passed on to the ARIES.
//
// It uses the Nordic UART Service (NUS), the common "serial over BLE" profile, so any BLE terminal app
// (nRF Connect, Serial Bluetooth Terminal) can be used to test it before the TrunkGuard app exists.
//   Service  6E400001-B5A3-F393-E0A9-E50E24DCCA9E
//   RX char  6E400002-...  phone WRITES here   -> goes to the ARIES UART
//   TX char  6E400003-...  phone gets NOTIFY   <- lines from the ARIES UART
// Device name: TrunkGuard-XXXX (XXXX = last 2 bytes of the ESP32 MAC address)
//
// Wiring (ESP32 DevKit, 3.3 V logic on both sides, so no level shifter is needed):
//   ESP32 GPIO17 (TX2) -> ARIES UART1 RX (J2 pin 15)
//   ESP32 GPIO16 (RX2) <- ARIES UART1 TX (J2 pin 13)
//   ESP32 GND          -- ARIES GND
//   ESP32 power: from a power bank / 5 V supply (USB or the 5V pin). No laptop is needed: it starts advertising by itself at power-on.
//
// Nothing is made up here: the ESP32 only forwards what the ARIES sends and adds its own status lines that begin with "#ESP".
// Blue LED on the DevKit (GPIO2): blinking = advertising, waiting for the phone;  steady = phone connected.

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#define UART_RX_PIN 16          // ESP32 RX2, connected to the ARIES TX
#define UART_TX_PIN 17          // ESP32 TX2, connected to the ARIES RX
#define UART_BAUD 115200
#define LED_PIN 2               // on-board LED of most DevKits: on while a phone is connected

#define SERVICE_UUID "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHAR_RX_UUID "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHAR_TX_UUID "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

static BLECharacteristic* txChar = nullptr;
static volatile bool connected = false;
static volatile bool restartAdv = false;
static char lineBuf[200];
static int lineLen = 0;
static unsigned long lastUartMs = 0, lastStatusMs = 0, connectedAtMs = 0;
static volatile bool announce = false;

class ServerCb : public BLEServerCallbacks {
  void onConnect(BLEServer*) { connected = true; announce = true; connectedAtMs = millis(); }
  void onDisconnect(BLEServer*) { connected = false; restartAdv = true; }
};

class RxCb : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) {
    auto v = c->getValue();                       // phone -> ARIES
    for (size_t i = 0; i < v.length(); i++) Serial2.write((uint8_t)v[i]);
  }
};

// send one line to the phone in 20-byte pieces (works with the default BLE packet size); the app joins them at '\n'
static void sendLine(const char* s) {
  if (!connected || txChar == nullptr) return;
  int n = strlen(s), i = 0;
  while (i < n) {
    int k = n - i; if (k > 20) k = 20;
    txChar->setValue((uint8_t*)(s + i), k);
    txChar->notify();
    i += k;
    delay(8);
  }
  txChar->setValue((uint8_t*)"\n", 1);
  txChar->notify();
  delay(8);
}

void setup() {
  pinMode(LED_PIN, OUTPUT); digitalWrite(LED_PIN, LOW);
  Serial.begin(115200);
  Serial2.begin(UART_BAUD, SERIAL_8N1, UART_RX_PIN, UART_TX_PIN);

  uint64_t mac = ESP.getEfuseMac();
  char name[24]; snprintf(name, sizeof(name), "TrunkGuard-%04X", (unsigned)((mac >> 32) & 0xFFFF));
  BLEDevice::init(name);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new ServerCb());
  BLEService* svc = server->createService(SERVICE_UUID);
  txChar = svc->createCharacteristic(CHAR_TX_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  txChar->addDescriptor(new BLE2902());
  BLECharacteristic* rxChar = svc->createCharacteristic(CHAR_RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rxChar->setCallbacks(new RxCb());
  svc->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
  Serial.print("TrunkGuard bridge ready, BLE name: "); Serial.println(name);
}

void loop() {
  if (restartAdv) { restartAdv = false; delay(300); BLEDevice::startAdvertising(); }
  digitalWrite(LED_PIN, connected ? HIGH : ((millis() / 500) % 2 == 0 ? HIGH : LOW));   // blink while waiting for the phone
  if (announce) { announce = false; delay(500); sendLine("#ESP,phone_connected"); }
  // real link status for the app's monitor: tell the phone when the ARIES is silent
  if (connected && millis() - lastStatusMs >= 5000) {
    lastStatusMs = millis();
    if (lastUartMs == 0 || millis() - lastUartMs > 3000) sendLine("#ESP,aries_silent,check UART wiring and power of the ARIES");
    else sendLine("#ESP,link_ok");
  }

  while (Serial2.available() > 0) {                // ARIES -> phone
    int c = Serial2.read();
    lastUartMs = millis();
    if (c == '\n' || c == '\r') {
      if (lineLen > 0) { lineBuf[lineLen] = 0; Serial.println(lineBuf); sendLine(lineBuf); lineLen = 0; }
    } else if (lineLen < (int)sizeof(lineBuf) - 1) {
      lineBuf[lineLen++] = (char)c;
    } else {
      lineLen = 0;                                 // line too long: drop it
    }
  }

  delay(2);
}