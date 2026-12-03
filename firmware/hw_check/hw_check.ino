// Hardware check for the Gompei Power charge monitor.
//
// Upload this instead of batt_monitor to check that the Nano is on the
// external 5 V supply and that the hub, sensors, clock, SD logger and
// lightbars all answer. Upload batt_monitor again when done. It never writes
// the EEPROM, the clock, or any sensor setting, so the monitor's saved
// settings and history are untouched. It restarts the SD logger, which
// starts a new LOG file on the card.
//
// Results show two ways:
//   Serial Monitor at 57600 baud, every 5 seconds. Send s to check the SD
//   logger again, any other character to run the light test again.
//   On the lightbars, so it works with no PC:
//     top light of every bar, blinking: power. Green = external supply,
//       yellow = looks like USB only, red = too low.
//     second light down: the clock. Green = ticking, yellow = answers but
//       lost its time or stands still, red = not answering.
//     third light down: the SD logger. Green = card ready, red = card
//       failed, yellow = no reply.
//     bottom light of each bar: that bay's sensor. Green = answering, with
//       a battery; dim green = answering, no battery; red = not answering;
//       magenta on every bar = the mux is not answering.
//
// The surest power test: unplug the USB cable. If the top lights keep
// blinking, the external supply is running the Nano.
//
// The SD check needs one extra wire, OpenLog TXO to D4. The sketch drops
// OpenLog into command mode, restarts it, and listens for the "12<" it
// prints once the card is ready. Without the wire it still restarts the
// logger but hears nothing back. Either way, the check lines should show
// up in the newest LOG file on the card.
//
// config.h is a copy of the one in batt_monitor. If you change the bay
// layout there, copy it here too (firmware/test/run.sh checks they match).

#include <Wire.h>
#include <SoftwareSerial.h>
#include <Adafruit_NeoPixel.h>
#include "config.h"

// The Nano measures its own supply against an internal 1.1 V reference,
// which can be off by up to 10 percent from chip to chip. For an exact
// reading, measure the 5V pin with a multimeter and set this to
// 1100 * (multimeter volts) / (volts this sketch prints).
const uint32_t BANDGAP_MV = 1100;

// USB reaches the 5V pin through a diode on the Nano, so USB alone reads a
// few tenths of a volt under 5. The external supply feeds the pin directly.
const uint16_t EXTERNAL_MIN_MV = 4850;
const uint16_t LOW_MV = 4500;  // below this, the sensors and lights may misbehave

const uint8_t INA_REG_CURRENT = 0x01;
const uint8_t INA_REG_VBUS = 0x02;
const uint8_t INA_REG_MFG_ID = 0xFE;
const uint16_t INA_MFG_ID = 0x5449;
const uint8_t HEART_PIN = 13;  // the Nano's own LED blinks too

// OpenLog TXO comes in on LOG_RX_PIN. D5 is SoftwareSerial's transmit pin, unused.
const uint8_t LOG_TX_PIN = 5;
const char LOG_ESCAPE = 26;  // ctrl-Z, three in a row, as in sdcard/config.txt
SoftwareSerial logPort(LOG_RX_PIN, LOG_TX_PIN);

Adafruit_NeoPixel strip(NUM_SLOTS * PIX_PER_BAR, LED_PIN, NEO_GRB + NEO_KHZ800);

// Types sit above every function: the Arduino IDE declares the functions
// just before the first one, and those declarations need these.
enum Sensor : uint8_t { S_MISSING, S_NO_BATTERY, S_BATTERY, S_SKIPPED };
enum Power : uint8_t { P_EXTERNAL, P_USB, P_LOW };
enum Sd : uint8_t { SD_OK, SD_FAILED, SD_NO_REPLY };
Sensor sensor[NUM_SLOTS];       // by bay, 0 based
float bayV[NUM_SLOTS], bayA[NUM_SLOTS];
bool muxOk = false;
bool clockFound = false, clockLostTime = false, clockTicking = false;
bool clockKnown = false;       // two readings so far, so ticking can be judged
uint8_t clk[7];                 // seconds, minutes, hours, weekday, day, month, year (BCD)
uint8_t lastSeconds = 0xFF;
uint16_t vcc = 0, vccMin = 0xFFFF, vccMax = 0;
Sd sd = SD_NO_REPLY;
bool sdPrompt = false;          // OpenLog answered the escape

// ---------- power ----------
uint16_t readVccMv() {
  ADMUX = _BV(REFS0) | _BV(MUX3) | _BV(MUX2) | _BV(MUX1);  // measure 1.1 V against the 5 V rail
  delay(2);                                               // let the reference settle
  uint32_t sum = 0;
  for (uint8_t k = 0; k < 17; k++) {
    ADCSRA |= _BV(ADSC);
    while (ADCSRA & _BV(ADSC)) {}
    if (k) sum += ADC;  // the first reading after switching is thrown away
  }
  uint16_t raw = sum / 16;
  return raw ? (uint16_t)(BANDGAP_MV * 1023UL / raw) : 0;
}

Power powerOf(uint16_t mv) {
  if (mv < LOW_MV) return P_LOW;
  return mv >= EXTERNAL_MIN_MV ? P_EXTERNAL : P_USB;
}

// ---------- I2C ----------
bool ping(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool readReg16(uint8_t addr, uint8_t reg, uint16_t &out) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, (uint8_t)2) != 2) return false;
  out = (uint16_t)Wire.read() << 8;
  out |= Wire.read();
  return true;
}

bool selectMux(uint8_t mask) {
  Wire.beginTransmission(MUX_ADDR);
  Wire.write(mask);
  return Wire.endTransmission() == 0;
}

// Without the mux, charger 1's sensors sit straight on the main bus.
void checkSensors() {
  muxOk = USE_MUX ? selectMux(0) : true;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    uint8_t bay = SENSOR_BAY[n] - 1;
    sensor[bay] = S_MISSING;
    bayV[bay] = bayA[bay] = 0;
    if (!USE_MUX && n >= BANKS_PER_CHARGER) {
      sensor[bay] = S_SKIPPED;
      continue;
    }
    if (USE_MUX && (!muxOk || !selectMux(1 << (n / BANKS_PER_CHARGER)))) continue;
    uint8_t addr = INA_ADDR[n % BANKS_PER_CHARGER];
    uint16_t id, rawV, rawI;
    if (!readReg16(addr, INA_REG_MFG_ID, id) || id != INA_MFG_ID) continue;
    if (!readReg16(addr, INA_REG_VBUS, rawV) || !readReg16(addr, INA_REG_CURRENT, rawI)) continue;
    bayV[bay] = rawV * 0.00125;
    bayA[bay] = fabs((int16_t)rawI * 0.00125);
    sensor[bay] = bayV[bay] >= V_PRESENT ? S_BATTERY : S_NO_BATTERY;
  }
  if (USE_MUX && muxOk) selectMux(0);  // leave every branch off the main bus
}

void checkClock() {
  clockFound = ping(RTC_ADDR);
  if (!clockFound) return;
  uint8_t status = 0;
  Wire.beginTransmission(RTC_ADDR);
  Wire.write((uint8_t)0x0F);
  if (Wire.endTransmission(false) == 0 && Wire.requestFrom(RTC_ADDR, (uint8_t)1) == 1) status = Wire.read();
  clockLostTime = status & 0x80;  // stopped at some point: flat or missing coin cell
  Wire.beginTransmission(RTC_ADDR);
  Wire.write((uint8_t)0x00);
  if (Wire.endTransmission(false) == 0 && Wire.requestFrom(RTC_ADDR, (uint8_t)7) == 7) {
    for (uint8_t k = 0; k < 7; k++) clk[k] = Wire.read();
  }
  clockKnown = lastSeconds != 0xFF;
  clockTicking = clockKnown && clk[0] != lastSeconds;
  lastSeconds = clk[0];
}

// ---------- SD logger ----------
// Returns the first of the wanted characters OpenLog sends within ms, or 0.
char waitFor(const char *want, uint16_t ms) {
  uint32_t start = millis();
  while (millis() - start < ms) {
    while (logPort.available()) {
      char c = logPort.read();
      if (strchr(want, c)) return c;
    }
    delay(1);
  }
  return 0;
}

// OpenLog prints 1 once it starts, 2 once the card opens, then < when ready.
// The restart is always sent, so the logger never stays in command mode.
void checkSd() {
  while (logPort.available()) logPort.read();
  Serial.print(F("# check sd restarting the logger "));
  // OpenLog only spots an escape at the start of a read, so let it catch up first
  Serial.flush();
  delay(100);
  for (uint8_t k = 0; k < 3; k++) Serial.print(LOG_ESCAPE);
  Serial.flush();
  sdPrompt = waitFor(">", 1500) != 0;
  while (logPort.available()) logPort.read();
  Serial.print(F("reset\r"));
  Serial.flush();
  sd = SD_NO_REPLY;
  if (waitFor("1", 4000)) sd = waitFor("2", 1500) ? SD_OK : SD_FAILED;
  Serial.println();
}

// ---------- lights ----------
void setBarPixel(uint8_t bay, uint8_t level, uint32_t color) {
  uint8_t idx = BAY_DIN_TOP[bay] ? (PIX_PER_BAR - 1 - level) : level;
  strip.setPixelColor((uint16_t)BAY_CHAIN_POS[bay] * PIX_PER_BAR + idx, color);
}

// Each bar lights in bay order, then the whole chain in red, green and blue.
// A bar out of order means the chain map in config.h is off; a dark pixel
// or a wrong color in one bar means that bar or its wiring.
void lightTest() {
  Serial.println(F("# check lights: bays 1 to 15 in order, then red, green, blue"));
  for (uint8_t bay = 0; bay < NUM_SLOTS; bay++) {
    strip.clear();
    for (uint8_t p = 0; p < PIX_PER_BAR; p++) setBarPixel(bay, p, 0xFFFFFF);
    strip.show();
    delay(250);
  }
  const uint32_t colors[3] = {0xFF0000, 0x00FF00, 0x0000FF};
  for (uint8_t c = 0; c < 3; c++) {
    for (uint16_t k = 0; k < strip.numPixels(); k++) strip.setPixelColor(k, colors[c]);
    strip.show();
    delay(600);
  }
  strip.clear();
  strip.show();
}

void showStatus(bool beat) {
  strip.clear();
  Power p = powerOf(vcc);
  uint32_t top = p == P_EXTERNAL ? 0x00FF00 : p == P_USB ? 0xFF9600 : 0xFF0000;
  uint32_t clockColor = !clockFound ? 0xFF0000
                 : clockLostTime || (clockKnown && !clockTicking) ? 0xFF9600
                 : 0x00FF00;
  uint32_t cardColor = sd == SD_OK ? 0x00FF00 : sd == SD_FAILED ? 0xFF0000 : 0xFF9600;
  for (uint8_t bay = 0; bay < NUM_SLOTS; bay++) {
    if (beat) setBarPixel(bay, PIX_PER_BAR - 1, top);
    setBarPixel(bay, PIX_PER_BAR - 2, clockColor);
    setBarPixel(bay, PIX_PER_BAR - 3, cardColor);
    uint32_t bottom = !muxOk ? 0xFF00FF
                    : sensor[bay] == S_SKIPPED ? 0
                    : sensor[bay] == S_BATTERY ? 0x00FF00
                    : sensor[bay] == S_NO_BATTERY ? 0x002800
                    : 0xFF0000;
    setBarPixel(bay, 0, bottom);
  }
  strip.show();
  digitalWrite(HEART_PIN, beat);
}

// ---------- report ----------
void printHex(uint8_t v) {
  const char digits[] = "0123456789ABCDEF";
  Serial.print(digits[v >> 4]);
  Serial.print(digits[v & 0x0F]);
}

void print2(uint8_t bcd) {
  Serial.print(bcd >> 4);
  Serial.print(bcd & 0x0F);
}

void report() {
  Power p = powerOf(vcc);
  Serial.println(F("# check ---- Gompei Power hardware check ----"));
  Serial.print(F("# check power "));
  Serial.print(vcc / 1000.0, 2);
  Serial.print(F(" V (lowest "));
  Serial.print(vccMin / 1000.0, 2);
  Serial.print(F(", highest "));
  Serial.print(vccMax / 1000.0, 2);
  Serial.print(F("): "));
  Serial.println(p == P_EXTERNAL ? F("external supply")
               : p == P_USB ? F("looks like USB only. Check the 5 V supply and its wire to the 5V pin.")
               : F("TOO LOW. Check the supply and the wiring."));
  if (vccMax - vccMin > 250) Serial.println(F("# check power dipped by more than 0.25 V since start. Check the supply can carry the load."));

  Serial.print(F("# check clock "));
  if (!clockFound) {
    Serial.println(F("NOT ANSWERING at 0x68. Check SDA (A4), SCL (A5), 5 V and GND to the DS3231."));
  } else {
    Serial.print(F("20"));
    print2(clk[6]); Serial.print('-'); print2(clk[5] & 0x1F); Serial.print('-'); print2(clk[4] & 0x3F);
    Serial.print(' ');
    print2(clk[2] & 0x3F); Serial.print(':'); print2(clk[1] & 0x7F); Serial.print(':'); print2(clk[0] & 0x7F);
    Serial.print(!clockKnown ? F(", checking it ticks in the next report")
               : clockTicking ? F(", ticking")
               : F(", NOT TICKING. The chip answers but its time stands still: check the coin cell."));
    Serial.println(clockLostTime ? F(". It lost time at some point: check the coin cell, then set the clock from the app.") : F(""));
  }

  Serial.print(F("# check sd "));
  Serial.println(sd == SD_OK ? F("card ready. OpenLog restarted, so these lines start a new LOG file.")
               : sd == SD_FAILED ? F("CARD FAILED. OpenLog runs but cannot open the card. Reseat it, or format it FAT32 on a PC.")
               : sdPrompt ? F("NO REPLY after the restart. Power cycle the logger.")
               : F("no reply. Wire OpenLog TXO to D4 for this check. Without it, look for these lines on the card."));

  Serial.print(F("# check mux "));
  if (!USE_MUX) Serial.println(F("skipped, USE_MUX is false in config.h. Only charger 1 is read."));
  else Serial.println(muxOk ? F("ok at 0x70") : F("NOT ANSWERING at 0x70. No sensor can be read. Check SDA (A4), SCL (A5), 5 V and GND to the TCA9548A."));

  uint8_t found = 0;
  const uint8_t chargers = USE_MUX ? NUM_CHARGERS : 1;
  const uint8_t expected = chargers * BANKS_PER_CHARGER;
  for (uint8_t c = 0; c < chargers; c++) {
    Serial.print(F("# check charger "));
    Serial.print(c + 1);
    Serial.print(F(":"));
    for (uint8_t b = 0; b < BANKS_PER_CHARGER; b++) {
      uint8_t n = c * BANKS_PER_CHARGER + b;
      uint8_t bay = SENSOR_BAY[n] - 1;
      Serial.print(F("  bay "));
      Serial.print(bay + 1);
      Serial.print(' ');
      if (sensor[bay] == S_MISSING) {
        Serial.print(F("MISSING (0x"));
        printHex(INA_ADDR[b]);
        Serial.print(')');
        continue;
      }
      found++;
      Serial.print(bayV[bay], 2);
      Serial.print(F(" V "));
      Serial.print(bayA[bay], 2);
      Serial.print(F(" A"));
      if (sensor[bay] == S_NO_BATTERY) Serial.print(F(" (no battery)"));
    }
    Serial.println();
  }

  bool ok = p == P_EXTERNAL && clockFound && !clockLostTime && (!clockKnown || clockTicking) && sd != SD_FAILED && muxOk && found == expected;
  Serial.print(F("# check result: "));
  Serial.print(ok ? F("ALL GOOD. ") : F("SEE ABOVE. "));
  Serial.print(found);
  Serial.print(F(" of "));
  Serial.print(expected);
  Serial.println(F(" sensors answering. Unplug USB: if the top lights keep blinking, the external supply is running the Nano."));
  Serial.println();
}

// ---------- main ----------
uint32_t lastReport = 0, lastBeat = 0;
bool beat = false;

void measurePower() {
  vcc = readVccMv();
  if (vcc < vccMin) vccMin = vcc;
  if (vcc > vccMax) vccMax = vcc;
}

void setup() {
  pinMode(HEART_PIN, OUTPUT);
  Serial.begin(SERIAL_BAUD);
  logPort.begin(SERIAL_BAUD);
  Wire.begin();
  Wire.setClock(100000);
  Wire.setWireTimeout(3000, true);  // a dead branch must not hang the check
  strip.begin();
  strip.setBrightness(25);          // low enough to stay safe on USB power alone
  strip.show();
  delay(200);
  Serial.println();
  Serial.println(F("# check Gompei Power hardware check. Firmware batt_monitor is NOT running; upload it again when done."));
  measurePower();
  lightTest();
  measurePower();  // again with the light test's load just over
  checkClock();
  checkSd();
  checkSensors();
  report();
  lastReport = millis();
}

void loop() {
  uint32_t now = millis();
  if (Serial.available()) {
    char c = Serial.read();
    while (Serial.available()) Serial.read();
    if (c == 's' || c == 'S') {
      checkSd();
      report();
    } else {
      lightTest();
    }
  }
  if (now - lastBeat >= 500) {
    lastBeat = now;
    beat = !beat;
    measurePower();
    showStatus(beat);
  }
  if (now - lastReport >= 5000) {
    lastReport = now;
    checkClock();
    checkSensors();
    report();
  }
}
