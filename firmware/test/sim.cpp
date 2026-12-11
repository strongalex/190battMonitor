#include "sim.h"
#include "Arduino.h"
#include "Wire.h"
#include "EEPROM.h"
#include "SoftwareSerial.h"
#include "Adafruit_NeoPixel.h"
#include "../batt_monitor/config.h"
#include <stdio.h>

Sim sim;
SerialPort Serial;
TwoWire Wire;
EEPROMClass EEPROM;

static const double LSB = 0.00125;

// ---------- calendar ----------
static const int DAYS_BEFORE[12] = {0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334};

uint32_t epoch2000(int y, int mo, int d, int h, int mi, int s) {
  int yy = y - 2000;
  long days = yy * 365L + (yy + 3) / 4 + DAYS_BEFORE[mo - 1] + (d - 1);
  if (mo > 2 && yy % 4 == 0) days++;
  return (uint32_t)(((days * 24 + h) * 60 + mi) * 60 + s);
}

static void civil(uint32_t e, int out[6]) {  // s, m, h, d, mo, yy
  out[0] = e % 60; e /= 60;
  out[1] = e % 60; e /= 60;
  out[2] = e % 24; e /= 24;
  int yy = 0;
  for (;;) {
    uint32_t len = (yy % 4 == 0) ? 366 : 365;
    if (e < len) break;
    e -= len;
    yy++;
  }
  int mo = 1;
  for (;;) {
    int len = (mo == 2) ? (yy % 4 == 0 ? 29 : 28) : ((mo == 4 || mo == 6 || mo == 9 || mo == 11) ? 30 : 31);
    if ((int)e < len) break;
    e -= len;
    mo++;
  }
  out[3] = e + 1;
  out[4] = mo;
  out[5] = yy;
}

static uint8_t bcd(int v) { return (uint8_t)(((v / 10) << 4) | (v % 10)); }
static int unbcd(uint8_t b) { return (b >> 4) * 10 + (b & 0x0F); }

// ---------- rack ----------
Sim::Sim() {
  memset(eeprom, 0xFF, sizeof(eeprom));
  memset(pixels, 0, sizeof(pixels));
  rtcBase = epoch2000(2026, 11, 15, 9, 0, 0);
}

void Sim::plug(int b, double restVolts, double needAh) {
  SimBay &s = bay[b - 1];
  s.present = true;
  s.rest = restVolts;
  s.need = needAh;
  s.since = 0;
  s.done = false;
}

void Sim::pull(int b) { bay[b - 1].present = false; }

// Bulk at 5 A until one amp-hour is left, then the current tapers at
// 14.4 V, then the charger drops to a 13.2 V float.
static void stepBay(SimBay &s, double dt) {
  if (!s.present) {
    if (s.flashFor > 0) {
      s.flashFor -= dt;
      s.v = s.flashV;
      s.i = 0;
      return;
    }
    s.v = 0.01;
    s.i = 0;
    return;
  }
  s.since += dt;
  bool on = s.charger && s.since >= s.startDelay && !s.done;
  if (on && s.need <= 0.05) {
    if (s.since < s.startDelay + s.kick) {
      s.onFor += dt;
      s.i = 1.5;
      s.v = 13.6;
      return;
    }
    s.done = true;
    on = false;
  }
  if (!on) {
    s.onFor = 0;
    s.i = s.done ? 0.02 : 0.0;
    s.v = s.done ? 13.2 : s.rest;
    return;
  }
  s.onFor += dt;
  if (s.need > 1.0) {
    s.i = 5.0;
    double v = 14.4 - (s.need - 1.0) * 0.5;
    s.v = v < s.rest + 0.4 ? s.rest + 0.4 : v;
    // the first instant: only the resistance step, before the battery's
    // own voltage starts to climb
    if (s.onFor < 1.0) s.v = s.rest + s.i * s.ir;
  } else {
    s.i = 5.0 * s.need;
    s.v = 14.4;
    if (s.i < 0.25) s.done = true;
  }
  s.need -= s.i * dt / 3600.0;
}

void Sim::advance(uint32_t ms) {
  wallMs += ms;
  for (SimBay &s : bay) stepBay(s, ms / 1000.0);
}

// ---------- Arduino core ----------
uint32_t millis() { return (uint32_t)(sim.wallMs - sim.bootMs); }
void delay(uint32_t ms) { sim.advance(ms); }

// Everything printed also reaches the simulated OpenLog.
static void emit(const std::string &s) {
  sim.out += s;
  for (char c : s) sim.logByte(c);
}

void Sim::logByte(char c) {
  if (!logPresent) return;
  if (!logCommand) {
    // like OpenLog, an escape only counts at the start of a read: after a
    // pause, or right behind another counted escape
    bool fresh = wallMs - logLastMs >= 20;
    logLastMs = wallMs;
    logEsc = c == 26 && (fresh || logEsc > 0) ? logEsc + 1 : 0;
    if (logEsc == 3) {
      logCommand = true;
      logEsc = 0;
      logLine.clear();
      if (logWired) for (char r : std::string("\r\n>")) logOut.push_back(r);
    }
    return;
  }
  if (logWired) logOut.push_back(c);  // echo is on in config.txt
  if (c == '\r') {
    if (logLine == "reset") {
      logCommand = false;
      logRestarts++;
      if (logWired) for (char r : std::string(cardOk ? "12<" : "1")) logOut.push_back(r);
    }
    logLine.clear();
  } else if (c != '\n') {
    logLine += c;
  }
}

bool coldBoot() { return sim.cold; }

// The main firmware polls OpenLog's TXO at power-up.
int logRead(uint16_t ms) {
  for (uint32_t t = 0;; t++) {
    if (!sim.logOut.empty()) {
      char c = sim.logOut.front();
      sim.logOut.pop_front();
      return (unsigned char)c;
    }
    if (t >= ms) return -1;
    sim.advance(1);
  }
}

int SoftwareSerial::available() { return (int)sim.logOut.size(); }
int SoftwareSerial::read() {
  if (sim.logOut.empty()) return -1;
  char c = sim.logOut.front();
  sim.logOut.pop_front();
  return (unsigned char)c;
}

int SerialPort::available() { return (int)sim.in.size(); }
int SerialPort::read() {
  if (sim.in.empty()) return -1;
  char c = sim.in.front();
  sim.in.pop_front();
  return (unsigned char)c;
}
void SerialPort::print(const __FlashStringHelper *s) { emit((const char *)s); }
void SerialPort::print(const char *s) { emit(s); }
void SerialPort::print(char c) { emit(std::string(1, c)); }
void SerialPort::print(unsigned char v) { emit(std::to_string((unsigned)v)); }
void SerialPort::print(int v) { emit(std::to_string(v)); }
void SerialPort::print(unsigned int v) { emit(std::to_string(v)); }
void SerialPort::print(long v) { emit(std::to_string(v)); }
void SerialPort::print(unsigned long v) { emit(std::to_string(v)); }
void SerialPort::print(double v, int digits) {
  char buf[32];
  snprintf(buf, sizeof(buf), "%.*f", digits, v);
  emit(buf);
}
void SerialPort::println() { emit("\r\n"); }

// ---------- EEPROM ----------
uint8_t EEPROMClass::read(int addr) { return sim.eeprom[addr & 1023]; }
void EEPROMClass::write(int addr, uint8_t v) {
  sim.eeprom[addr & 1023] = v;
  sim.eeWrites.push_back({addr & 1023, v});
}

// ---------- LEDs ----------
Adafruit_NeoPixel::Adafruit_NeoPixel(uint16_t, uint8_t, int) {}
Adafruit_NeoPixel::~Adafruit_NeoPixel() {}
void Adafruit_NeoPixel::show() {
  sim.shows++;
  if (sim.recordFrames) sim.frames.emplace_back(sim.pixels, sim.pixels + 120);
}

// ---------- pins and analog converter ----------
uint8_t ADMUX = 0;
uint16_t ADC = 0;
AdcControl ADCSRA;
AdcControl &AdcControl::operator|=(uint8_t bits) {
  if (bits & _BV(ADSC)) {
    // the 1.1 V reference measured against the rail, as the chip would
    ADC = (uint16_t)(1100.0 * 1023.0 / sim.vccMv + 0.5);
    bits &= ~_BV(ADSC);
  }
  v |= bits;
  return *this;
}
void digitalWrite(uint8_t pin, uint8_t value) {
  if (pin == 13) sim.led13 = value;
}

// The I2C pins, for the bus clear. A pin set to OUTPUT pulls low.
void pinMode(uint8_t pin, uint8_t mode) {
  bool out = mode == OUTPUT;
  if (pin == SCL) {
    if (sim.sclDriven && !out && sim.sdaStuck && sim.stuckPulses > 0 && --sim.stuckPulses == 0) sim.sdaStuck = false;
    sim.sclDriven = out;
  }
  if (pin == SDA) sim.sdaDriven = out;
}
int digitalRead(uint8_t pin) {
  if (pin == SDA) return sim.sdaStuck || sim.sdaDriven ? LOW : HIGH;
  if (pin == SCL) return sim.sclDriven ? LOW : HIGH;
  return HIGH;
}
void TwoWire::begin() {
  sim.sclDriven = sim.sdaDriven = false;
}
void Adafruit_NeoPixel::clear() { memset(sim.pixels, 0, sizeof(sim.pixels)); }
void Adafruit_NeoPixel::setBrightness(uint8_t b) { sim.brightness = b; }
void Adafruit_NeoPixel::setPixelColor(uint16_t n, uint32_t c) {
  if (n < 120) sim.pixels[n] = c;
}

// ---------- I2C bus ----------
static uint8_t txAddr;
static std::vector<uint8_t> tx;
static std::deque<uint8_t> rx;
static uint8_t muxMask = 0;
static uint8_t regPtr = 0;

static bool coin(int pct) {
  static uint32_t seed = 12345;
  seed = seed * 1664525u + 1013904223u;
  return (int)((seed >> 16) % 100) < pct;
}

// bay index behind the current mux channel for an INA260 address, or -1
static int inaIndex(uint8_t addr) {
  int bank = addr == 0x40 ? 0 : addr == 0x41 ? 1 : addr == 0x44 ? 2 : -1;
  if (bank < 0 || !sim.muxOk) return -1;
  for (int ch = 0; ch < 5; ch++) {
    if (muxMask != (1 << ch)) continue;
    int b = SENSOR_BAY[ch * 3 + bank] - 1;  // the bay this sensor's leads go to
    return sim.bay[b].sensorOk ? b : -1;
  }
  return -1;
}

void TwoWire::beginTransmission(uint8_t addr) {
  txAddr = addr;
  tx.clear();
}
void TwoWire::write(uint8_t b) { tx.push_back(b); }

uint8_t TwoWire::endTransmission(bool) {
  if (sim.sdaStuck) return 4;
  if (txAddr == 0x70) {
    if (!sim.muxOk) return 2;
    if (!tx.empty()) muxMask = tx[0];
    return 0;
  }
  if (txAddr == 0x68) {
    if (!sim.rtcPresent) return 2;
    if (tx.empty()) return 0;
    regPtr = tx[0];
    if (tx.size() >= 8 && regPtr == 0) {
      sim.rtcBase = epoch2000(2000 + unbcd(tx[7]), unbcd(tx[6]), unbcd(tx[5]), unbcd(tx[3]), unbcd(tx[2]), unbcd(tx[1]));
      sim.rtcSetMs = sim.wallMs;
    } else if (tx.size() == 2 && regPtr == 0x0F) {
      if (!(tx[1] & 0x80)) sim.rtcStopped = false;
    } else if (tx.size() == 5 && regPtr == 0x07) {
      for (int k = 0; k < 4; k++) sim.rtcAlarm[k] = tx[1 + k];
    } else if (tx.size() == 2 && regPtr == 0x0B) {
      sim.rtcAlarm2 = tx[1];
    }
    return 0;
  }
  if (inaIndex(txAddr) < 0) return 2;
  if (!tx.empty()) regPtr = tx[0];
  return 0;
}

static void maybeJam() {
  if (sim.jamCh >= 0 && (muxMask & (1 << sim.jamCh))) {
    sim.sdaStuck = true;
    sim.stuckPulses = 3;
  }
}

uint8_t TwoWire::requestFrom(uint8_t addr, uint8_t n) {
  rx.clear();
  if (sim.sdaStuck) return 0;
  maybeJam();
  if (addr == 0x68) {
    if (!sim.rtcPresent) return 0;
    int c[6];
    civil(sim.rtcFrozen ? (uint32_t)sim.rtcBase : sim.rtcNow(), c);
    uint8_t regs[16] = {bcd(c[0]), bcd(c[1]), bcd(c[2]), 1, bcd(c[3]), bcd(c[4]), bcd(c[5])};
    for (int k = 0; k < 4; k++) regs[7 + k] = sim.rtcAlarm[k];
    regs[0x0B] = sim.rtcAlarm2;
    regs[0x0F] = sim.rtcStopped ? 0x80 : 0x00;
    for (uint8_t k = 0; k < n; k++) rx.push_back(regs[(regPtr + k) & 15]);
    return n;
  }
  int idx = inaIndex(addr);
  if (idx < 0 || n != 2 || sim.bay[idx].readsFail) return 0;
  if (sim.bay[idx].failPct && coin(sim.bay[idx].failPct)) return 0;
  uint16_t val = 0;
  if (regPtr == 0xFE) val = 0x5449;
  else if (regPtr == 0x02) val = (uint16_t)(sim.bay[idx].v / LSB + 0.5);
  else if (regPtr == 0x01) val = (uint16_t)(int16_t)(sim.bay[idx].i / LSB + 0.5);
  rx.push_back(val >> 8);
  rx.push_back(val & 0xFF);
  return 2;
}

uint8_t TwoWire::read() {
  if (rx.empty()) return 0xFF;
  uint8_t b = rx.front();
  rx.pop_front();
  return b;
}
