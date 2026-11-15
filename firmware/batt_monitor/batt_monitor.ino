// FRC pit battery charge monitor
// 5x NOCO GEN5X3, 15 bays, one INA260 and one 8-pixel lightbar per bay
// Board: Arduino Nano (5V, ATmega328P). Library: Adafruit NeoPixel
// Settings live in config.h. System guide: docs/HANDOFF.md

#include <Wire.h>
#include <EEPROM.h>
#include <Adafruit_NeoPixel.h>
#include "config.h"

// INA260 registers
const uint8_t REG_CONFIG = 0x00;
const uint8_t REG_CURRENT = 0x01;
const uint8_t REG_VBUS = 0x02;
const uint8_t REG_MFG_ID = 0xFE;
const uint16_t INA_MFG_ID = 0x5449;
const uint16_t INA_CONFIG = 0x6727;  // 64 averages, 1.1 ms, continuous
const float LSB = 0.00125;           // V and A per count

// EEPROM layout
const uint16_t EE_MAGIC = 0xB190;
const int EE_ADDR_MAGIC = 0;
const int EE_ADDR_BOOT = 2;
const int EE_ADDR_CP = 4;

enum State : uint8_t { EMPTY, CHARGING, FULL, IDLE, FAULT };

const uint8_t F_OK = 1;      // sensor answered
const uint8_t F_SEEDED = 2;  // filter has a first reading
const uint8_t F_CLEAR = 4;   // zero the counters after the removal line prints

// Indexed by sensor: charger * 3 + bank
struct Slot {
  float v;
  float i;
  float ah;
  uint32_t pendingSince;
  uint32_t chargeSec;
  uint32_t fullAt;
  uint8_t state;
  uint8_t pending;
  uint8_t pct;
  uint8_t flags;
};

struct Checkpoint {
  uint32_t epoch;
  uint16_t mah[NUM_SLOTS];
  uint16_t chargeMin[NUM_SLOTS];
  uint8_t sum;
};

struct Clock {
  uint8_t s, m, h, d, mo, y;
};

Slot slots[NUM_SLOTS];
Adafruit_NeoPixel strip(NUM_SLOTS * PIX_PER_BAR, LED_PIN, NEO_GRB + NEO_KHZ800);

Clock clk;
bool rtcOk = false;
uint32_t epoch = 0;  // RTC seconds since 2000, or uptime seconds without a clock
uint16_t bootCount = 0;

uint16_t qEvent = 0;   // one bit per sensor, lines waiting to print
uint16_t qSample = 0;
uint16_t qLive = 0;

bool cpDirty = false;
uint32_t lastCheckpoint = 0;
uint32_t lastSample = 0;
uint32_t lastFrame = 0;
uint32_t lastRetry = 0;
uint32_t lastLogCharging = 0;
uint32_t lastLogPresent = 0;
uint32_t lastLive = 0;
uint32_t liveUntil = 0;
bool liveOn = false;
uint8_t identifyBay = 0;
uint32_t identifyUntil = 0;

char cmdBuf[28];
uint8_t cmdLen = 0;
uint32_t lastRx = 0;

// ---------- I2C ----------
bool selectMux(uint8_t ch) {
  Wire.beginTransmission(MUX_ADDR);
  Wire.write((uint8_t)(1 << ch));
  return Wire.endTransmission() == 0;
}

bool readReg16(uint8_t addr, uint8_t reg, uint16_t &out) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, (uint8_t)2) != 2) return false;
  uint8_t hi = Wire.read();
  uint8_t lo = Wire.read();
  out = ((uint16_t)hi << 8) | lo;
  return true;
}

bool writeReg16(uint8_t addr, uint8_t reg, uint16_t val) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write((uint8_t)(val >> 8));
  Wire.write((uint8_t)(val & 0xFF));
  return Wire.endTransmission() == 0;
}

// mux channel must already be selected
bool initSensor(uint8_t addr) {
  uint16_t id;
  if (!readReg16(addr, REG_MFG_ID, id) || id != INA_MFG_ID) return false;
  return writeReg16(addr, REG_CONFIG, INA_CONFIG);
}

// ---------- clock (DS3231) ----------
uint8_t bcd2bin(uint8_t b) { return (b >> 4) * 10 + (b & 0x0F); }
uint8_t bin2bcd(uint8_t b) { return ((b / 10) << 4) | (b % 10); }

bool rtcReadReg(uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(RTC_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(RTC_ADDR, n) != n) return false;
  for (uint8_t k = 0; k < n; k++) buf[k] = Wire.read();
  return true;
}

// seconds since 2000-01-01, valid through 2099
uint32_t clockEpoch(const Clock &c) {
  static const uint16_t before[12] = {0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334};
  uint32_t days = (uint32_t)c.y * 365 + (c.y + 3) / 4 + before[c.mo - 1] + (c.d - 1);
  if (c.mo > 2 && (c.y % 4) == 0) days++;
  return ((days * 24 + c.h) * 60 + c.m) * 60 + c.s;
}

// false if the chip is missing or lost power with a dead coin cell
bool rtcRead() {
  uint8_t b[7];
  uint8_t status;
  if (!rtcReadReg(0x0F, &status, 1) || (status & 0x80)) return false;
  if (!rtcReadReg(0x00, b, 7)) return false;
  clk.s = bcd2bin(b[0] & 0x7F);
  clk.m = bcd2bin(b[1] & 0x7F);
  clk.h = bcd2bin(b[2] & 0x3F);
  clk.d = bcd2bin(b[4] & 0x3F);
  clk.mo = bcd2bin(b[5] & 0x1F);
  clk.y = bcd2bin(b[6]);
  return clk.mo >= 1 && clk.mo <= 12 && clk.d >= 1;
}

bool rtcSet(const Clock &c) {
  Wire.beginTransmission(RTC_ADDR);
  Wire.write((uint8_t)0x00);
  Wire.write(bin2bcd(c.s));
  Wire.write(bin2bcd(c.m));
  Wire.write(bin2bcd(c.h));
  Wire.write((uint8_t)1);
  Wire.write(bin2bcd(c.d));
  Wire.write(bin2bcd(c.mo));
  Wire.write(bin2bcd(c.y));
  if (Wire.endTransmission() != 0) return false;

  // clear the oscillator-stopped flag
  uint8_t status;
  if (!rtcReadReg(0x0F, &status, 1)) return false;
  Wire.beginTransmission(RTC_ADDR);
  Wire.write((uint8_t)0x0F);
  Wire.write((uint8_t)(status & 0x7F));
  return Wire.endTransmission() == 0;
}

// ---------- charge logic ----------
float mapf(float x, float inLo, float inHi, float outLo, float outHi) {
  float t = constrain((x - inLo) / (inHi - inLo), 0.0, 1.0);
  return outLo + t * (outHi - outLo);
}

uint8_t classify(float v, float i) {
  if (v < V_PRESENT) return EMPTY;
  if (i >= I_CHARGING) return CHARGING;
  if (v >= V_FULL) return FULL;
  return IDLE;  // battery present, low, and no charge current
}

uint32_t holdTime(uint8_t s) {
  if (s == IDLE) return HOLD_IDLE_MS;
  if (s == FULL) return HOLD_FULL_MS;
  return HOLD_DEFAULT_MS;
}

// Rough estimate from charge phase, not a true state of charge
uint8_t estimatePct(float v, float i) {
  if (i >= I_BULK) return (uint8_t)mapf(v, V_BULK_LO, V_BULK_HI, 5, 75);
  return (uint8_t)mapf(i, I_BULK, I_CHARGING, 75, 99);
}

void clearCounters(Slot &s) {
  s.ah = 0;
  s.chargeSec = 0;
  s.fullAt = 0;
  s.pct = 0;
  s.flags &= ~F_CLEAR;
}

void setState(uint8_t n, uint8_t st) {
  Slot &s = slots[n];
  if (s.state == st) return;
  // battery came back before the removal line printed
  if (s.flags & F_CLEAR) clearCounters(s);
  s.state = st;
  if (st == EMPTY) s.flags |= F_CLEAR;
  if (st == FULL) {
    s.fullAt = epoch;
    s.pct = 100;
  }
  qEvent |= (uint16_t)1 << n;
  cpDirty = true;
}

void markFault(uint8_t n) {
  Slot &s = slots[n];
  s.flags &= ~(F_OK | F_SEEDED);
  s.pending = FAULT;
  setState(n, FAULT);
}

// mux channel must already be selected
void sampleSlot(uint8_t n, uint8_t addr, bool retry) {
  Slot &s = slots[n];
  if (!(s.flags & F_OK)) {
    if (!retry || !initSensor(addr)) {
      markFault(n);
      return;
    }
    s.flags |= F_OK;
  }

  uint16_t rawV, rawI;
  if (!readReg16(addr, REG_VBUS, rawV) || !readReg16(addr, REG_CURRENT, rawI)) {
    markFault(n);
    return;
  }

  float v = rawV * LSB;
  float i = fabs((int16_t)rawI * LSB);

  if (!(s.flags & F_SEEDED)) {
    s.v = v;
    s.i = i;
    s.flags |= F_SEEDED;
  } else {
    s.v += FILTER_ALPHA * (v - s.v);
    s.i += FILTER_ALPHA * (i - s.i);
  }

  // debounce state changes
  uint8_t target = classify(s.v, s.i);
  uint32_t now = millis();
  if (target != s.pending) {
    s.pending = target;
    s.pendingSince = now;
  }
  if (s.pending != s.state && now - s.pendingSince >= holdTime(s.pending)) {
    setState(n, s.pending);
  }

  if (s.state == CHARGING) {
    uint8_t p = estimatePct(s.v, s.i);
    if (p > s.pct) s.pct = p;  // never count down mid-charge
  }
}

void sampleAll(bool retry) {
  for (uint8_t c = 0; c < NUM_CHARGERS; c++) {
    bool muxOk = selectMux(c);
    for (uint8_t k = 0; k < BANKS_PER_CHARGER; k++) {
      uint8_t n = c * BANKS_PER_CHARGER + k;
      if (muxOk) sampleSlot(n, INA_ADDR[k], retry);
      else markFault(n);
    }
  }
}

// add up charge once per elapsed second
void integrate(uint32_t dt) {
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    if (!(s.flags & F_OK) || s.state == EMPTY || s.state == FAULT) continue;
    if (s.i > I_COUNT_MIN) s.ah += s.i * dt / 3600.0;
    if (s.state == CHARGING) s.chargeSec += dt;
  }
}

// The clock drives the Ah count because millis() runs slow
// while the LEDs update.
void tick(bool retry) {
  bool was = rtcOk;
  if (rtcOk || retry) rtcOk = rtcRead();
  uint32_t t = rtcOk ? clockEpoch(clk) : millis() / 1000;
  uint32_t dt = t - epoch;
  if (dt >= 1 && dt <= 10) integrate(dt);
  epoch = t;
  if (was != rtcOk) {
    // time base changed, restart the full timers
    for (uint8_t n = 0; n < NUM_SLOTS; n++) {
      if (slots[n].state == FULL) slots[n].fullAt = epoch;
    }
  }
}

// ---------- EEPROM checkpoint ----------
uint8_t checkpointSum(const Checkpoint &cp) {
  const uint8_t *p = (const uint8_t *)&cp;
  uint8_t sum = 0x5A;
  for (uint16_t k = 0; k < sizeof(Checkpoint) - 1; k++) sum += p[k];
  return sum;
}

void saveCheckpoint() {
  if (!rtcOk) return;
  Checkpoint cp;
  cp.epoch = epoch;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    bool held = s.state != EMPTY && !(s.flags & F_CLEAR);
    cp.mah[n] = held ? (uint16_t)constrain(s.ah * 1000.0, 0.0, 65000.0) : 0;
    cp.chargeMin[n] = held ? (uint16_t)min(s.chargeSec / 60, 65000UL) : 0;
  }
  cp.sum = checkpointSum(cp);
  EEPROM.put(EE_ADDR_CP, cp);  // only rewrites bytes that changed
}

// call after the first sample pass
void restoreCheckpoint() {
  if (!rtcOk) return;
  Checkpoint cp;
  EEPROM.get(EE_ADDR_CP, cp);
  if (cp.sum != checkpointSum(cp)) return;
  if (epoch < cp.epoch || epoch - cp.epoch > RESUME_WINDOW_S) return;

  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    if ((s.flags & F_SEEDED) && s.v >= V_PRESENT) {
      s.ah = cp.mah[n] / 1000.0;
      s.chargeSec = (uint32_t)cp.chargeMin[n] * 60;
    }
  }
  Serial.print(F("# resumed counts after outage of s,"));
  Serial.println(epoch - cp.epoch);
}

void serviceCheckpoint(uint32_t now) {
  bool charging = false;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    if (slots[n].state == CHARGING) charging = true;
  }
  uint32_t age = now - lastCheckpoint;
  bool due = (cpDirty && age >= CHECKPOINT_MIN_MS) || (charging && age >= CHECKPOINT_MS);
  if (!due) return;
  saveCheckpoint();
  cpDirty = false;
  lastCheckpoint = now;
}

// ---------- log output ----------
void print2(uint8_t x) {
  if (x < 10) Serial.print('0');
  Serial.print(x);
}

// blank when the clock is not set
void printTime() {
  if (!rtcOk) return;
  Serial.print(F("20"));
  print2(clk.y);
  Serial.print('-');
  print2(clk.mo);
  Serial.print('-');
  print2(clk.d);
  Serial.print('T');
  print2(clk.h);
  Serial.print(':');
  print2(clk.m);
  Serial.print(':');
  print2(clk.s);
}

void printState(uint8_t st) {
  switch (st) {
    case EMPTY: Serial.print(F("EMPTY")); break;
    case CHARGING: Serial.print(F("CHARGING")); break;
    case FULL: Serial.print(F("FULL")); break;
    case IDLE: Serial.print(F("IDLE")); break;
    default: Serial.print(F("FAULT")); break;
  }
}

void printHeader() {
  Serial.println(F("tag,time,boot,up_s,bay,charger,bank,state,volts,amps,pct,ah,charge_min,full_min"));
}

// tag: E = state change, S = periodic sample, L = live view
void emitLine(char tag, uint8_t n) {
  Slot &s = slots[n];
  Serial.print(tag);
  Serial.print(',');
  printTime();
  Serial.print(',');
  Serial.print(bootCount);
  Serial.print(',');
  Serial.print(millis() / 1000);
  Serial.print(',');
  Serial.print(SENSOR_BAY[n]);
  Serial.print(',');
  Serial.print(n / BANKS_PER_CHARGER + 1);
  Serial.print(',');
  Serial.print(n % BANKS_PER_CHARGER + 1);
  Serial.print(',');
  printState(s.state);
  Serial.print(',');
  Serial.print(s.v, 2);
  Serial.print(',');
  Serial.print(s.i, 2);
  Serial.print(',');
  Serial.print(s.pct);
  Serial.print(',');
  Serial.print(s.ah, 3);
  Serial.print(',');
  Serial.print(s.chargeSec / 60);
  Serial.print(',');
  uint32_t fullMin = (s.state == FULL && epoch >= s.fullAt) ? (epoch - s.fullAt) / 60 : 0;
  Serial.println(fullMin);

  // the removal line carries the final counts, then they reset
  if (tag == 'E' && s.state == EMPTY && (s.flags & F_CLEAR)) clearCounters(s);
}

// One line per pass keeps the LED animation smooth and leaves
// quiet gaps so the SD logger can flush.
void emitOne() {
  uint16_t *q = qEvent ? &qEvent : (qSample ? &qSample : (qLive ? &qLive : NULL));
  if (!q) return;
  char tag = (q == &qEvent) ? 'E' : ((q == &qSample) ? 'S' : 'L');
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    uint16_t bit = (uint16_t)1 << n;
    if (*q & bit) {
      *q &= ~bit;
      emitLine(tag, n);
      return;
    }
  }
}

void scheduleLogs(uint32_t now) {
  if (now - lastLogCharging >= LOG_CHARGING_MS) {
    lastLogCharging = now;
    for (uint8_t n = 0; n < NUM_SLOTS; n++) {
      if (slots[n].state == CHARGING) qSample |= (uint16_t)1 << n;
    }
  }
  if (now - lastLogPresent >= LOG_PRESENT_MS) {
    lastLogPresent = now;
    for (uint8_t n = 0; n < NUM_SLOTS; n++) {
      if (slots[n].state != EMPTY) qSample |= (uint16_t)1 << n;
    }
  }
  if (liveOn && (int32_t)(now - liveUntil) >= 0) liveOn = false;
  if (liveOn && now - lastLive >= LIVE_MS) {
    lastLive = now;
    qLive = ((uint16_t)1 << NUM_SLOTS) - 1;
  }
}

// ---------- serial commands ----------
// T 2026-11-12 14:30:00   set the clock
// L                       live view keepalive
// I 7                     blink bay 7, I 0 stops
// ?                       print status
void printStatus() {
  Serial.print(F("# fw," FW_VERSION ",boot,"));
  Serial.print(bootCount);
  Serial.print(F(",clock,"));
  if (rtcOk) printTime();
  else Serial.print(F("NOT SET"));
  Serial.println();
}

void handleCommand() {
  cmdBuf[cmdLen] = 0;
  char c = cmdBuf[0];

  if (c == 'L') {
    if (!liveOn) Serial.println(F("# live on"));
    liveOn = true;
    liveUntil = millis() + LIVE_TIMEOUT_MS;
    lastLive = millis() - LIVE_MS;
  } else if (c == 'I') {
    identifyBay = (uint8_t)atoi(cmdBuf + 1);
    identifyUntil = millis() + IDENTIFY_MS;
    Serial.print(F("# identify,"));
    Serial.println(identifyBay);
  } else if (c == 'T') {
    // pull six numbers out of the line
    uint16_t f[6];
    uint8_t count = 0;
    char *p = cmdBuf + 1;
    while (*p && count < 6) {
      if (isDigit(*p)) f[count++] = (uint16_t)strtoul(p, &p, 10);
      else p++;
    }
    bool ok = count == 6 && f[0] >= 2000 && f[0] <= 2099 && f[1] >= 1 && f[1] <= 12 &&
              f[2] >= 1 && f[2] <= 31 && f[3] <= 23 && f[4] <= 59 && f[5] <= 59;
    if (ok) {
      Clock c2 = {(uint8_t)f[5], (uint8_t)f[4], (uint8_t)f[3], (uint8_t)f[2], (uint8_t)f[1], (uint8_t)(f[0] - 2000)};
      ok = rtcSet(c2);
    }
    if (ok) {
      rtcOk = rtcRead();
      epoch = rtcOk ? clockEpoch(clk) : millis() / 1000;
      for (uint8_t n = 0; n < NUM_SLOTS; n++) {
        if (slots[n].state == FULL) slots[n].fullAt = epoch;
      }
      Serial.print(F("# time set,"));
      printTime();
      Serial.println();
    } else {
      Serial.println(F("# time error"));
    }
  } else if (c == '?') {
    printStatus();
  }
}

void serviceSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    lastRx = millis();
    if (c == '\n' || c == '\r') {
      if (cmdLen > 0) handleCommand();
      cmdLen = 0;
    } else if (cmdLen < sizeof(cmdBuf) - 1) {
      cmdBuf[cmdLen++] = c;
    }
  }
  // drop a half-received line so it cannot stall the LEDs
  if (cmdLen > 0 && millis() - lastRx > 200) cmdLen = 0;
}

// ---------- display ----------
// red at 0 percent, green at 100
uint32_t pctColor(uint8_t pct, uint8_t val) {
  uint16_t hue = (uint32_t)pct * 21845UL / 100;
  return strip.gamma32(strip.ColorHSV(hue, 255, val));
}

// triangle wave, 60 to 255
uint8_t pulse(uint32_t now, uint16_t periodMs) {
  uint16_t t = now % periodMs;
  uint16_t half = periodMs / 2;
  uint16_t ramp = (t < half) ? t : periodMs - t;
  return 60 + (uint32_t)ramp * 195 / half;
}

// level 0 is the bottom pixel of the bar, whichever way it is wired
void setBarPixel(uint8_t bay, uint8_t level, uint32_t color) {
  uint8_t idx = BAY_DIN_TOP[bay] ? (PIX_PER_BAR - 1 - level) : level;
  strip.setPixelColor((uint16_t)BAY_CHAIN_POS[bay] * PIX_PER_BAR + idx, color);
}

void fillBar(uint8_t bay, uint32_t color) {
  for (uint8_t p = 0; p < PIX_PER_BAR; p++) setBarPixel(bay, p, color);
}

void drawSlot(uint8_t n, uint32_t now) {
  Slot &s = slots[n];
  uint8_t bay = SENSOR_BAY[n] - 1;
  bool blinkOn = (now / 500) % 2;

  fillBar(bay, 0);

  if (identifyBay == bay + 1) {
    if ((now / 150) % 2) fillBar(bay, strip.Color(255, 255, 255));
    return;
  }

  switch (s.state) {
    case EMPTY:
      // one dim pixel shows the bay is alive
      setBarPixel(bay, 0, strip.Color(0, 0, 25));
      break;

    case CHARGING: {
      uint8_t lit = max(1, (s.pct * PIX_PER_BAR + 99) / 100);
      for (uint8_t p = 0; p < lit; p++) {
        uint8_t val = (p == lit - 1) ? pulse(now, 1200) : 255;
        setBarPixel(bay, p, pctColor(s.pct, val));
      }
      break;
    }

    case FULL:
      fillBar(bay, strip.Color(0, 255, 0));
      break;

    case IDLE:
      // battery connected but charger is not charging it
      if (blinkOn) fillBar(bay, strip.Color(255, 90, 0));
      break;

    default:
      // sensor did not answer
      if (blinkOn) setBarPixel(bay, 0, strip.Color(255, 0, 255));
      break;
  }
}

// ---------- main ----------
void setup() {
  Serial.begin(SERIAL_BAUD);
  Wire.begin();
  Wire.setClock(100000);
  Wire.setWireTimeout(3000, true);  // a dead branch must not hang the loop

  strip.begin();
  strip.setBrightness(BRIGHTNESS);
  strip.show();

  uint16_t magic;
  EEPROM.get(EE_ADDR_MAGIC, magic);
  if (magic != EE_MAGIC) {
    EEPROM.put(EE_ADDR_MAGIC, EE_MAGIC);
    bootCount = 0;
  } else {
    EEPROM.get(EE_ADDR_BOOT, bootCount);
  }
  bootCount++;
  EEPROM.put(EE_ADDR_BOOT, bootCount);

  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    memset(&slots[n], 0, sizeof(Slot));
    slots[n].state = EMPTY;
    slots[n].pending = EMPTY;
  }

  rtcOk = rtcRead();
  epoch = rtcOk ? clockEpoch(clk) : 0;

  delay(50);  // let the INA260s finish a first conversion
  sampleAll(true);

  printHeader();
  printStatus();
  restoreCheckpoint();
}

void loop() {
  uint32_t now = millis();

  serviceSerial();

  if (now - lastSample >= SAMPLE_MS) {
    lastSample = now;
    bool retry = now - lastRetry >= RETRY_MS;
    if (retry) lastRetry = now;
    sampleAll(retry);
    tick(retry);
    scheduleLogs(now);
    serviceCheckpoint(now);
  }

  if (identifyBay && (int32_t)(now - identifyUntil) >= 0) identifyBay = 0;

  // show() blocks interrupts, so hold the frame while a command arrives
  if (now - lastFrame >= FRAME_MS && cmdLen == 0 && !Serial.available()) {
    lastFrame = now;
    for (uint8_t n = 0; n < NUM_SLOTS; n++) drawSlot(n, now);
    strip.show();
  }

  emitOne();
}
