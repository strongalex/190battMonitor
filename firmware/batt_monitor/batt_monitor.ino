// FRC 190 pit battery charge monitor
// 5x NOCO GEN5X3, 15 bays, one INA260 and one 8-pixel lightbar per bay
// Board: Arduino Nano (5V, ATmega328P). Library: Adafruit NeoPixel
// Settings live in config.h. System guide: docs/HANDOFF.md

#include <Wire.h>
#include <EEPROM.h>
#include <Adafruit_NeoPixel.h>
#include "config.h"
#ifdef __AVR__
#include <util/delay.h>
#endif

// INA260 registers
const uint8_t REG_CONFIG = 0x00;
const uint8_t REG_CURRENT = 0x01;
const uint8_t REG_VBUS = 0x02;
const uint8_t REG_MFG_ID = 0xFE;
const uint16_t INA_MFG_ID = 0x5449;
const uint16_t INA_CONFIG = 0x6727;  // 64 averages, 1.1 ms, continuous
const float LSB = 0.00125;           // V and A per count
const uint8_t RTC_REG_BEAT = 0x07;   // DS3231 alarm 1, used as memory
const uint8_t RTC_REG_SD = 0x0B;     // DS3231 alarm 2, keeps the last SD result

enum State : uint8_t { EMPTY, CHARGING, FULL, IDLE, FAULT, CHECK };

const uint8_t F_OK = 1;       // sensor answered
const uint8_t F_SEEDED = 2;   // filter has a first reading
const uint8_t F_CLEAR = 4;    // zero the counters after the removal line prints
const uint8_t F_FULLED = 8;   // reached full at least once this session
const uint8_t F_HELD = 16;    // counters came from a checkpoint, keep the start voltage
const uint8_t F_LEFT = 32;    // a battery was just pulled, waiting out the used grace period
const uint8_t F_FAILS = 0xC0; // failed reads in a row, top two bits
static_assert(FAULT_AFTER >= 1 && FAULT_AFTER <= 3, "FAULT_AFTER must be 1 to 3, it is counted in two bits");

const uint8_t CF_ORDER = 1;    // match order lights are on
const uint8_t CF_RECYCLE = 2;  // a used battery rejoins the order once it is full again
const uint8_t CF_SKIP = 4;     // the next light skips batteries that are not full yet
const uint8_t CF_ALL = CF_ORDER | CF_RECYCLE | CF_SKIP;

// Indexed by sensor: charger * 3 + bank
struct Slot {
  float v;
  float i;
  float ah;
  uint32_t pendingSince;
  uint32_t chargeSec;
  uint32_t fullAt;   // clock time it turned full, 0 = not yet
  uint8_t state;
  uint8_t pending;
  uint8_t pct;
  uint8_t flags;
  uint8_t v0;        // voltage when plugged in, packed
  uint8_t rest;      // voltage after resting at full, packed
  uint8_t outS;      // seconds since the battery was pulled, while F_LEFT is set
  uint8_t ir;        // milliohms at the start of charging, 0 = not measured
  uint16_t v0mv;     // voltage when plugged in, full resolution, for the resistance reading
  uint16_t stateS;   // seconds in the current state, stops at 65535
};

// Everything the pit PC app can change. Indexed by bay - 1. Saved to EEPROM.
struct Config {
  uint8_t batt[NUM_SLOTS];  // battery id in each bay, 0 = unassigned
  uint8_t rank[NUM_SLOTS];  // place in the match order, 0 = not in it
  uint8_t mark[NUM_SLOTS];  // manual mark color, 0 = none
  uint16_t used;            // one bit per bay, battery already used
  uint8_t flags;
  uint8_t brightness;
  uint8_t quietFrom;        // quiet hours, by the clock; from == to means off
  uint8_t quietTo;
  uint8_t backup[2];        // battery ids of the cart backups, 0 = none
  uint8_t reserved[8];      // room for new settings without moving the EEPROM layout
} __attribute__((packed));

struct CheckpointSlot {
  uint16_t mah;
  uint16_t chargeMin;
  uint16_t fullMin;  // minutes at full plus one, 0 = not full
  uint8_t v0;
  uint8_t ir;
} __attribute__((packed));

struct Checkpoint {
  uint32_t epoch;
  CheckpointSlot s[NUM_SLOTS];
} __attribute__((packed));

// One finished stay in a bay. The newest SESSION_SLOTS are kept.
struct Session {
  uint16_t seq;
  uint32_t end;       // clock seconds since 2000, 0 = clock was not set
  uint8_t batt;
  uint8_t bayFlags;   // bay number, bit 7 = reached full
  uint16_t mah;
  uint16_t chargeMin;
  uint8_t v0;
  uint8_t rest;
  uint8_t ir;
} __attribute__((packed));

struct Clock {
  uint8_t s, m, h, d, mo, y;
};

// EEPROM layout. Config and checkpoint are stored twice, see saveBlock().
const uint16_t EE_MAGIC = 0xB194;
const int EE_ADDR_MAGIC = 0;
const int EE_ADDR_BOOT = 2;
const int EE_ADDR_CFG = 4;
const int EE_ADDR_CP = EE_ADDR_CFG + 2 * (sizeof(Config) + 3);
const int EE_ADDR_SESS = EE_ADDR_CP + 2 * (sizeof(Checkpoint) + 3);
const int EE_ADDR_MAP = EE_ADDR_SESS + SESSION_SLOTS * sizeof(Session);
static_assert(EE_ADDR_MAP + 2 * (NUM_SLOTS + 3) <= 1024, "EEPROM is full");

Slot slots[NUM_SLOTS];
Config cfg;
uint8_t sensorBay[NUM_SLOTS];  // bay each sensor feeds, set from the app (P)
uint8_t mapSeq = 0;
Adafruit_NeoPixel strip(NUM_SLOTS * PIX_PER_BAR, LED_PIN, NEO_GRB + NEO_KHZ800);

Clock clk;
bool rtcOk = false;
uint32_t epoch = 0;  // RTC seconds since 2000, or uptime seconds without a clock
uint16_t bootCount = 0;

uint16_t qEvent = 0;   // one bit per sensor, lines waiting to print
uint16_t qSample = 0;
uint16_t qLive = 0;
// A battery plugged in while the monitor runs waits for its charger to push
// current, which a working charger always does, even into a full battery.
uint16_t sawEmpty = 0;   // one bit per sensor, bay read empty since its last battery
uint16_t noCurrent = 0;  // a new battery has had no charge current yet
bool qOrder = false;   // the match order changed on its own, print it
uint16_t hNext = 0;    // session replay cursor, 0 = idle

uint8_t cfgSeq = 0;
uint8_t cpSeq = 0;
uint16_t sessSeq = 0;  // number of the newest saved session
bool cfgDirty = false;
bool cpDirty = false;
uint8_t nextBay = 0;   // bay to use next, 0 = none

uint32_t lastBeat = 0;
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
uint8_t alertBay = 0;          // match alert running on this bay, 0 = none
uint32_t alertUntil = 0;
bool qAlert = false;           // the alert ended on its own, print it
uint32_t lastActivity = 0;     // clock time of the last state change or command
bool quietNow = false;
bool qSet = false;             // quiet changed, print the settings line
uint8_t shownBrightness = 0;

char cmdBuf[56];
uint8_t cmdLen = 0;
uint32_t lastRx = 0;

// ---------- reset cause ----------
// Opening the USB port can reset the Nano. Remember why we booted so a
// reset like that skips the startup animation.
#ifdef __AVR__
uint8_t resetFlags __attribute__((section(".noinit")));
void grabResetFlags() __attribute__((naked, used, section(".init3")));
void grabResetFlags() {
  __asm__ __volatile__("sts resetFlags, r2\n");  // the new bootloader passes the cause in r2
  if (MCUSR) {
    resetFlags = MCUSR;  // the old bootloader leaves it in place
    MCUSR = 0;
  }
}
bool coldBoot() {
  return resetFlags == 0 || (resetFlags & (_BV(PORF) | _BV(BORF)));
}
#else
bool coldBoot();  // the test rig decides
#endif

// ---------- I2C ----------
bool selectMux(uint8_t ch) {
  Wire.beginTransmission(MUX_ADDR);
  Wire.write((uint8_t)(1 << ch));
  return Wire.endTransmission() == 0;
}

// every channel off, so no pod hangs on the clock's bus
void muxOff() {
  Wire.beginTransmission(MUX_ADDR);
  Wire.write((uint8_t)0);
  Wire.endTransmission();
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

void startWire() {
  Wire.begin();
  Wire.setClock(I2C_HZ);
  Wire.setWireTimeout(3000, true);  // a dead branch must not hang the loop
}

bool busStuck() {
  return digitalRead(SDA) == LOW || digitalRead(SCL) == LOW;
}

// A chip caught mid-message, say by a pod plugged in live, can hold SDA low
// and silence the whole bus. Clocking SCL until it lets go frees it.
// True if the bus was stuck and is free now.
bool clearBus() {
  if (!busStuck()) return false;
  Wire.end();
  pinMode(SDA, INPUT);
  pinMode(SCL, INPUT);
  digitalWrite(SCL, LOW);  // pulls low whenever it is switched to an output
  for (uint8_t k = 0; k < 9 && digitalRead(SDA) == LOW; k++) {
    pinMode(SCL, OUTPUT);
    delayMicroseconds(5);
    pinMode(SCL, INPUT);
    delayMicroseconds(5);
  }
  // a stop: SDA rises while SCL is high
  digitalWrite(SDA, LOW);
  pinMode(SDA, OUTPUT);
  delayMicroseconds(5);
  pinMode(SDA, INPUT);
  delayMicroseconds(5);
  bool freed = !busStuck();
  startWire();
  return freed;
}

void printJam(uint8_t ch) {
  Serial.print(F("# i2c,cleared,ch,"));
  Serial.println(ch);
}

bool i2cPresent(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

void printHex2(uint8_t v) {
  const char digits[] = "0123456789ABCDEF";
  Serial.print(digits[v >> 4]);
  Serial.print(digits[v & 0x0F]);
}

const uint8_t SCAN_READS = 20;
bool initSensor(uint8_t addr);

// ,44 for an address that answers. A sensor is also set up and read
// SCAN_READS times, as the monitor does it. ,44/35 means 35 percent of those
// tries failed, ,44? all of them.
void printScanned(uint8_t a) {
  Serial.print(',');
  printHex2(a);
  for (uint8_t k = 0; k < BANKS_PER_CHARGER; k++) {
    if (a != INA_ADDR[k]) continue;
    uint8_t bad = 0;
    for (uint8_t t = 0; t < SCAN_READS; t++) {
      uint16_t v;
      if (!initSensor(a) || !readReg16(a, REG_VBUS, v) || !readReg16(a, REG_CURRENT, v)) bad++;
    }
    if (bad == SCAN_READS) {
      Serial.print('?');
    } else if (bad) {
      Serial.print('/');
      Serial.print(bad * 100 / SCAN_READS);
    }
  }
}

// D: lists every address that answers. The main bus first, with every mux
// channel off, then what each channel adds. Addresses are in hex.
// # i2c,mux,1  # i2c,main,68  # i2c,ch,0,40,41,44 ... # i2c,end
void scanI2c() {
  if (clearBus()) Serial.println(F("# i2c,cleared"));
  uint8_t seen[16];  // one bit per address found on the main bus
  memset(seen, 0, sizeof(seen));
  bool mux = i2cPresent(MUX_ADDR);
  if (mux) muxOff();
  Serial.print(F("# i2c,mux,"));
  Serial.println(mux ? 1 : 0);
  Serial.print(F("# i2c,main"));
  for (uint8_t a = 1; a < 127; a++) {
    if (a == MUX_ADDR || !i2cPresent(a)) continue;
    seen[a >> 3] |= 1 << (a & 7);
    printScanned(a);
  }
  Serial.println();
  for (uint8_t ch = 0; mux && ch < 8; ch++) {
    Wire.beginTransmission(MUX_ADDR);
    Wire.write((uint8_t)(1 << ch));
    Wire.endTransmission();
    Serial.print(F("# i2c,ch,"));
    Serial.print(ch);
    for (uint8_t a = 1; a < 127; a++) {
      if (a == MUX_ADDR || (seen[a >> 3] & (1 << (a & 7))) || !i2cPresent(a)) continue;
      printScanned(a);
    }
    Serial.println();
    if (clearBus()) printJam(ch);
  }
  if (mux) muxOff();
  Serial.println(F("# i2c,end"));
}

// every bay used exactly once
bool validMap(const uint8_t *m) {
  uint16_t seen = 0;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    if (m[n] < 1 || m[n] > NUM_SLOTS) return false;
    uint16_t bit = (uint16_t)1 << (m[n] - 1);
    if (seen & bit) return false;
    seen |= bit;
  }
  return true;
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

// The DS3231 alarm registers are four spare bytes that the coin cell keeps
// alive. The time is parked there every few seconds. After a reset that
// tells us how long the power was out, with no EEPROM wear.
void writeBeat() {
  Wire.beginTransmission(RTC_ADDR);
  Wire.write(RTC_REG_BEAT);
  for (uint8_t k = 0; k < 4; k++) Wire.write((uint8_t)(epoch >> (8 * k)));
  Wire.endTransmission();
}

bool readBeat(uint32_t &beat) {
  uint8_t b[4];
  if (!rtcReadReg(RTC_REG_BEAT, b, 4)) return false;
  beat = 0;
  for (uint8_t k = 4; k-- > 0;) beat = (beat << 8) | b[k];
  return true;
}

// ---------- EEPROM blocks ----------
// A block is stored as [seq][data][checksum 2]. There are two copies, and
// a save always overwrites the older one. If power dies mid-write, the
// checksum fails and the other copy is used.
uint16_t eeSum(int addr, uint8_t len) {
  uint8_t a = 0, b = 0x5A;
  while (len--) {
    a += EEPROM.read(addr++);
    b += a;
  }
  return ((uint16_t)b << 8) | a;
}

void saveBlock(int addr, const void *data, uint8_t len, uint8_t &seq) {
  seq++;
  const uint8_t *p = (const uint8_t *)data;
  addr += (seq & 1) * (len + 3);
  EEPROM.update(addr, seq);  // update() only rewrites bytes that changed
  for (uint8_t k = 0; k < len; k++) EEPROM.update(addr + 1 + k, p[k]);
  uint16_t sum = eeSum(addr, len + 1);
  EEPROM.update(addr + 1 + len, sum & 0xFF);
  EEPROM.update(addr + 2 + len, sum >> 8);
}

bool loadBlock(int addr, void *data, uint8_t len, uint8_t &seq) {
  uint8_t *p = (uint8_t *)data;
  bool found = false;
  for (uint8_t c = 0; c < 2; c++) {
    int a = addr + c * (len + 3);
    uint8_t s = EEPROM.read(a);
    if ((s & 1) != c) continue;
    if (found && (int8_t)(s - seq) < 0) continue;  // older than the copy we have
    uint16_t sum = eeSum(a, len + 1);
    if (EEPROM.read(a + 1 + len) != (sum & 0xFF) || EEPROM.read(a + 2 + len) != (sum >> 8)) continue;
    for (uint8_t k = 0; k < len; k++) p[k] = EEPROM.read(a + 1 + k);
    seq = s;
    found = true;
  }
  return found;
}

// ---------- small helpers ----------
float mapf(float x, float inLo, float inHi, float outLo, float outHi) {
  float t = constrain((x - inLo) / (inHi - inLo), 0.0, 1.0);
  return outLo + t * (outHi - outLo);
}

// One byte holds 10.02 V to 15.10 V in 0.02 V steps. 0 means not measured.
uint8_t packV(float v) { return (uint8_t)constrain((v - 10.0) * 50.0 + 0.5, 1.0, 255.0); }
float unpackV(uint8_t b) { return b ? 10.0 + b * 0.02 : 0.0; }

uint16_t bayBit(uint8_t bay) { return (uint16_t)1 << bay; }

// ---------- cart backups ----------
// The cart backups are kept out of the rotation. Their bars carry a steady
// white top pixel while they sit in the rack.
bool isBackup(uint8_t bay) {
  uint8_t id = cfg.batt[bay];
  return id && (id == cfg.backup[0] || id == cfg.backup[1]);
}

// ---------- match order ----------
// The first battery in the order that is in its bay and not yet used.
// With CF_SKIP, the first one of those that is full, if any is.
void findNext() {
  uint8_t best = 255, bestFull = 255;
  uint8_t first = 0, firstFull = 0;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    uint8_t bay = sensorBay[n] - 1;
    uint8_t r = cfg.rank[bay];
    uint8_t st = slots[n].state;
    if (!r || (cfg.used & bayBit(bay)) || st == EMPTY || st == FAULT || isBackup(bay)) continue;
    if (r < best) {
      best = r;
      first = bay + 1;
    }
    if (st == FULL && r < bestFull) {
      bestFull = r;
      firstFull = bay + 1;
    }
  }
  uint8_t pick = (cfg.flags & CF_SKIP) && firstFull ? firstFull : first;
  if (pick != nextBay) qOrder = true;  // the log and the app hear when the light moves
  nextBay = pick;
}

void orderChanged() {
  cfgDirty = true;
  qOrder = true;
}

void markUsed(uint8_t bay) {
  if (!(cfg.flags & CF_ORDER) || !cfg.rank[bay] || (cfg.used & bayBit(bay))) return;
  cfg.used |= bayBit(bay);
  orderChanged();
}

// A pulled battery counts as used once it has stayed out for the grace
// period, so reseating one does not use it up.
void serviceGrace(uint32_t dt) {
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    if (!(s.flags & F_LEFT)) continue;
    s.outS = (uint8_t)min((uint32_t)s.outS + dt, 255UL);
    if (s.outS < USED_GRACE_S) continue;
    s.flags &= ~F_LEFT;
    markUsed(sensorBay[n] - 1);
  }
}

// move a bay to the back of the order and mark it unused
void requeue(uint8_t bay) {
  uint8_t old = cfg.rank[bay];
  uint8_t count = 0;
  for (uint8_t b = 0; b < NUM_SLOTS; b++) {
    if (cfg.rank[b] > old) cfg.rank[b]--;
    if (cfg.rank[b]) count++;
  }
  cfg.rank[bay] = count;
  cfg.used &= ~bayBit(bay);
  orderChanged();
}

// ---------- charge logic ----------
uint8_t classify(float v, float i) {
  if (v < V_PRESENT) return EMPTY;
  if (i >= I_CHARGING) return CHARGING;
  if (v >= V_FULL) return FULL;
  return IDLE;  // battery present, low, and no charge current
}

uint32_t holdTime(uint8_t from, uint8_t to) {
  if (to == CHECK) return HOLD_CHECK_MS;
  if (to == IDLE) return from == EMPTY || from == CHECK ? HOLD_DETECT_MS : HOLD_IDLE_MS;
  if (to == FULL) return HOLD_FULL_MS;
  return HOLD_DEFAULT_MS;
}

// Rough estimate from charge phase, not a true state of charge.
// Low current only means taper once the voltage is up. Before that it is
// the charger ramping up, so stay on the voltage scale.
uint8_t estimatePct(float v, float i) {
  if (i >= I_BULK || v < V_TAPER) return (uint8_t)mapf(v, V_BULK_LO, V_BULK_HI, 5, PCT_TAPER);
  return (uint8_t)mapf(i, I_BULK, I_CHARGING, PCT_TAPER, 99);
}

void clearCounters(Slot &s) {
  s.ah = 0;
  s.chargeSec = 0;
  s.fullAt = 0;
  s.pct = 0;
  s.v0 = 0;
  s.rest = 0;
  s.ir = 0;
  s.v0mv = 0;
  s.flags &= ~(F_CLEAR | F_FULLED | F_HELD);
}

void setState(uint8_t n, uint8_t st) {
  Slot &s = slots[n];
  if (s.state == st) return;
  // battery came back before the removal line printed
  if (s.flags & F_CLEAR) clearCounters(s);
  uint8_t was = s.state;
  s.state = st;
  s.stateS = 0;
  lastActivity = epoch;

  uint8_t bay = sensorBay[n] - 1;
  bool wasUsed = cfg.used & bayBit(bay);
  s.flags &= ~F_LEFT;  // back before the grace period ran out
  if (st == EMPTY) {
    s.flags |= F_CLEAR;
    // a battery really left, not a sensor coming back with nothing in the bay
    if (was == CHARGING || was == FULL || was == IDLE || was == CHECK) {
      s.flags |= F_LEFT;
      s.outS = 0;
    }
    // they grabbed the battery the match alert was pointing at
    if (alertBay == bay + 1) {
      alertBay = 0;
      qAlert = true;
    }
  } else if (st == CHARGING) {
    s.fullAt = 0;
  } else if (st == FULL) {
    if (!s.fullAt) s.fullAt = epoch ? epoch : 1;
    s.pct = 100;
    s.flags |= F_FULLED;
    if ((cfg.flags & CF_RECYCLE) && wasUsed) requeue(bay);
  }
  qEvent |= (uint16_t)1 << n;
  cpDirty = true;
}

void markFault(uint8_t n) {
  Slot &s = slots[n];
  s.flags &= ~(F_OK | F_SEEDED | F_FAILS);
  s.pending = FAULT;
  setState(n, FAULT);
}

// A read that fails once is tried again at the next pass, with a fresh
// setup of the sensor. Only FAULT_AFTER failures in a row show a fault, so a
// glitch on the bus does not flash the bar. A sensor coming back from a
// fault gets the same allowance.
bool waitingRetry(const Slot &s) { return s.state == FAULT && !(s.flags & (F_OK | F_FAILS)); }

void sensorFailed(uint8_t n) {
  Slot &s = slots[n];
  bool waiting = waitingRetry(s);
  s.flags &= ~F_OK;
  uint8_t fails = ((s.flags & F_FAILS) >> 6) + 1;
  if (waiting || fails >= FAULT_AFTER) {
    markFault(n);
    return;
  }
  s.flags = (s.flags & ~F_FAILS) | (fails << 6);
}

// mux channel must already be selected
void sampleSlot(uint8_t n, uint8_t addr, bool retry) {
  Slot &s = slots[n];
  if (!(s.flags & F_OK)) {
    // a sensor showing a fault waits for the retry, one that only just failed does not
    if ((waitingRetry(s) && !retry) || !initSensor(addr)) {
      sensorFailed(n);
      return;
    }
    s.flags |= F_OK;
  }

  uint16_t rawV, rawI;
  if (!readReg16(addr, REG_VBUS, rawV) || !readReg16(addr, REG_CURRENT, rawI)) {
    sensorFailed(n);
    return;
  }
  s.flags &= ~F_FAILS;

  float v = rawV * LSB;
  float i = fabs((int16_t)rawI * LSB);

  // a charger flashes far above any battery as its battery comes out
  if (v > V_MAX) {
    v = 0;
    i = 0;
  }

  // a battery going in or out is a step, not noise
  if (!(s.flags & F_SEEDED) || fabs(v - s.v) > V_SNAP) {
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

  // A new battery shows the checking sweep until current flows. One that
  // never gets any shows red, even when full, so a dead charger bank shows.
  uint16_t bit = (uint16_t)1 << n;
  if (target == EMPTY) {
    sawEmpty |= bit;
    noCurrent &= ~bit;
  } else if (s.state == EMPTY && (sawEmpty & bit)) {
    sawEmpty &= ~bit;
    noCurrent |= bit;
  }
  if (i >= I_CHARGING) noCurrent &= ~bit;
  if ((noCurrent & bit) && (target == FULL || target == IDLE)) {
    target = (s.state == IDLE || (s.state == CHECK && s.stateS >= CHECK_S)) ? IDLE : CHECK;
  }
  if (target != s.pending) {
    s.pending = target;
    s.pendingSince = now;
  }

  // voltage of a battery that was just plugged in, before the charger starts
  if (s.state == EMPTY && target != EMPTY && s.i < I_CHARGING && !(s.flags & (F_HELD | F_CLEAR))) {
    uint8_t p = packV(s.v);
    if (p > s.v0) s.v0 = p;
    uint16_t mv = (uint16_t)constrain(s.v * 1000.0, 0.0, 20000.0);
    if (mv > s.v0mv) s.v0mv = mv;
  }

  // Resistance, roughly: the voltage jump in the first instant the charger
  // pushes full current. It includes the leads and connector, so compare a
  // battery with its own past readings, ideally in the same bay.
  if (!s.ir && s.v0mv && s.chargeSec == 0 && i >= I_BULK && !(s.flags & F_HELD)) {
    float r = (v - s.v0mv / 1000.0) / i;
    if (r > 0) s.ir = (uint8_t)constrain(r * 1000.0 + 0.5, 1.0, 255.0);
  }

  if (s.pending != s.state && now - s.pendingSince >= holdTime(s.state, s.pending)) {
    setState(n, s.pending);
  }

  if (s.state == CHARGING) {
    uint8_t p = estimatePct(s.v, s.i);
    if (p > s.pct) {  // never count down mid-charge
      if (s.pct < PCT_TAPER && p >= PCT_TAPER) qEvent |= (uint16_t)1 << n;  // log the start of taper
      s.pct = p;
    }
  } else if (s.state == FULL && target == FULL && epoch - s.fullAt >= REST_AFTER_FULL_S) {
    s.rest = packV(s.v);  // skipped once the battery is on its way out
  }
}

// A channel whose sensors all wait for a retry stays off the bus until it.
// A pod that holds the bus is freed at once, so the others never see it, and
// it only gets every fourth retry while it keeps doing it.
uint8_t jammed = 0;  // one bit per mux channel
uint8_t retries = 0;

void sampleAll(bool retry) {
  if (clearBus()) Serial.println(F("# i2c,cleared"));
  if (retry) retries++;
  for (uint8_t c = 0; c < NUM_CHARGERS; c++) {
    uint8_t first = c * BANKS_PER_CHARGER;
    uint8_t bit = 1 << c;
    bool due = retry && (!(jammed & bit) || (retries & 3) == 0);
    bool idle = true;
    for (uint8_t k = 0; k < BANKS_PER_CHARGER; k++) idle &= waitingRetry(slots[first + k]);
    if (idle && !due) continue;

    bool muxOk = USE_MUX ? selectMux(c) : (c == 0);
    bool reading = false;
    for (uint8_t k = 0; k < BANKS_PER_CHARGER; k++) {
      if (muxOk) sampleSlot(first + k, INA_ADDR[k], due);
      else sensorFailed(first + k);
      reading |= slots[first + k].flags & F_OK;
    }
    if (USE_MUX && clearBus()) {
      // the first time may be a glitch, a second time in a row is not
      bool again = jammed & bit;
      jammed |= bit;
      for (uint8_t k = 0; k < BANKS_PER_CHARGER; k++) {
        if (again) markFault(first + k);
        else sensorFailed(first + k);
      }
      printJam(c);
    } else if (reading) {
      jammed &= ~bit;
    }
  }
  if (USE_MUX) muxOff();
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
  if (dt >= 1 && dt <= 10) {
    integrate(dt);
    serviceGrace(dt);
    for (uint8_t n = 0; n < NUM_SLOTS; n++) slots[n].stateS = (uint16_t)min((uint32_t)slots[n].stateS + dt, 65535UL);
  }
  epoch = t;
  if (rtcOk && epoch - lastBeat >= BEAT_S) {
    lastBeat = epoch;
    writeBeat();
  }
  if (was != rtcOk) {
    lastActivity = epoch;
    // time base changed, restart the full timers
    for (uint8_t n = 0; n < NUM_SLOTS; n++) {
      if (slots[n].state == FULL) slots[n].fullAt = epoch ? epoch : 1;
    }
  }
}

uint16_t fullMinutes(const Slot &s) {
  if (s.state != FULL || epoch < s.fullAt) return 0;
  return (uint16_t)min((epoch - s.fullAt) / 60, 65000UL);
}

// ---------- EEPROM checkpoint ----------
void saveCheckpoint() {
  if (!rtcOk) return;
  Checkpoint cp;
  cp.epoch = epoch;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    CheckpointSlot &c = cp.s[n];
    memset(&c, 0, sizeof(c));
    if (s.state == EMPTY || (s.flags & F_CLEAR)) continue;
    c.mah = (uint16_t)constrain(s.ah * 1000.0, 0.0, 65000.0);
    c.chargeMin = (uint16_t)min(s.chargeSec / 60, 65000UL);
    if (s.state == FULL) c.fullMin = fullMinutes(s) + 1;
    c.v0 = s.v0;
    c.ir = s.ir;
  }
  saveBlock(EE_ADDR_CP, &cp, sizeof(cp), cpSeq);
}

// call after the first sample pass
void restoreCheckpoint() {
  Checkpoint cp;
  uint32_t beat;
  if (!rtcOk || !readBeat(beat) || !loadBlock(EE_ADDR_CP, &cp, sizeof(cp), cpSeq)) return;
  if (epoch < beat || epoch - beat > RESUME_WINDOW_S || cp.epoch > epoch) return;

  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Slot &s = slots[n];
    CheckpointSlot &c = cp.s[n];
    if (!(s.flags & F_SEEDED) || s.v < V_PRESENT) continue;
    s.ah = c.mah / 1000.0;
    s.chargeSec = (uint32_t)c.chargeMin * 60;
    s.v0 = c.v0;
    s.ir = c.ir;
    s.flags |= F_HELD;
    if (c.fullMin) {
      s.fullAt = cp.epoch - (uint32_t)(c.fullMin - 1) * 60;
      s.flags |= F_FULLED;
    }
  }
  Serial.print(F("# resumed counts after outage of s,"));
  Serial.println(epoch - beat);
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

void printState(const Slot &s) {
  switch (s.state) {
    case EMPTY: Serial.print(F("EMPTY")); break;
    case CHARGING: Serial.print(s.pct >= PCT_TAPER ? F("TAPER") : F("CHARGING")); break;
    case FULL: Serial.print(F("FULL")); break;
    case IDLE: Serial.print(F("IDLE")); break;
    case CHECK: Serial.print(F("CHECK")); break;
    default: Serial.print(F("FAULT")); break;
  }
}

void comma() { Serial.print(','); }

void printHeader() {
  Serial.println(F("tag,time,boot,up_s,bay,charger,bank,state,volts,amps,pct,ah,charge_min,full_min,batt,q,v0,ir_mohm"));
}

void printStatus() {
  Serial.print(F("# fw," FW_VERSION ",boot,"));
  Serial.print(bootCount);
  Serial.print(F(",clock,"));
  if (rtcOk) printTime();
  else Serial.print(F("NOT SET"));
  Serial.print(F(",sess,"));
  Serial.println(sessSeq);
}

void printBayList(const __FlashStringHelper *name, const uint8_t *list) {
  Serial.print(name);
  for (uint8_t b = 0; b < NUM_SLOTS; b++) {
    comma();
    Serial.print(list[b]);
  }
  Serial.println();
}

// # order,flags,next bay,then the bays in order with a u after used ones
void printOrder() {
  Serial.print(F("# order,"));
  Serial.print(cfg.flags);
  comma();
  Serial.print(nextBay);
  for (uint8_t r = 1; r <= NUM_SLOTS; r++) {
    for (uint8_t b = 0; b < NUM_SLOTS; b++) {
      if (cfg.rank[b] != r) continue;
      comma();
      Serial.print(b + 1);
      if (cfg.used & bayBit(b)) Serial.print('u');
    }
  }
  Serial.println();
}

// what: 1 = battery ids, 2 = match order, 4 = manual marks, 8 = settings, 16 = cart backups
// # map,1,2,3,...  the bay each sensor feeds, mux channel 0 bank 1 first
void printMap() {
  Serial.print(F("# map"));
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    Serial.print(',');
    Serial.print(sensorBay[n]);
  }
  Serial.println();
}

void printConfig(uint8_t what) {
  if (what & 16) {
    Serial.print(F("# backups,"));
    Serial.print(cfg.backup[0]);
    comma();
    Serial.println(cfg.backup[1]);
  }
  if (what & 1) printBayList(F("# bays"), cfg.batt);
  if (what & 2) printOrder();
  if (what & 4) printBayList(F("# marks"), cfg.mark);
  if (what & 8) {
    // # set,brightness,quiet from,quiet to,dimmed now
    Serial.print(F("# set,"));
    Serial.print(cfg.brightness);
    comma();
    Serial.print(cfg.quietFrom);
    comma();
    Serial.print(cfg.quietTo);
    comma();
    Serial.println(quietNow ? 1 : 0);
  }
}

// X,seq,end,batt,bay,full,ah,charge_min,v0,rest_v,ir_mohm
void printSession(const Session &r) {
  Serial.print(F("X,"));
  Serial.print(r.seq);
  comma();
  Serial.print(r.end);
  comma();
  Serial.print(r.batt);
  comma();
  Serial.print(r.bayFlags & 0x7F);
  comma();
  Serial.print(r.bayFlags >> 7);
  comma();
  Serial.print(r.mah / 1000.0, 3);
  comma();
  Serial.print(r.chargeMin);
  comma();
  Serial.print(unpackV(r.v0), 2);
  comma();
  Serial.print(unpackV(r.rest), 2);
  comma();
  Serial.println(r.ir);
}

// ---------- sessions ----------
int sessionAddr(uint16_t seq) {
  return EE_ADDR_SESS + (seq % SESSION_SLOTS) * sizeof(Session);
}

// A battery left its bay. Save a summary where the app can collect it later.
void endSession(uint8_t n) {
  Slot &s = slots[n];
  if (!(s.flags & F_FULLED) && s.chargeSec < 60) return;  // it was barely here

  uint8_t bay = sensorBay[n];
  Session r;
  r.seq = ++sessSeq;
  r.end = rtcOk ? epoch : 0;
  r.batt = cfg.batt[bay - 1];
  r.bayFlags = bay | ((s.flags & F_FULLED) ? 0x80 : 0);
  r.mah = (uint16_t)constrain(s.ah * 1000.0, 0.0, 65000.0);
  r.chargeMin = (uint16_t)min(s.chargeSec / 60, 65000UL);
  r.v0 = s.v0;
  r.rest = s.rest;
  r.ir = s.ir;

  // The record number goes in last. A half-written record is never valid.
  int addr = sessionAddr(r.seq);
  EEPROM.put(addr, (uint16_t)0);
  const uint8_t *p = (const uint8_t *)&r;
  for (uint8_t k = 2; k < sizeof(r); k++) EEPROM.update(addr + k, p[k]);
  EEPROM.put(addr, r.seq);
  printSession(r);
}

// tag: E = state change, S = periodic sample, L = live view
void emitLine(char tag, uint8_t n) {
  Slot &s = slots[n];
  uint8_t bay = sensorBay[n];
  Serial.print(tag);
  comma();
  printTime();
  comma();
  Serial.print(bootCount);
  comma();
  Serial.print(millis() / 1000);
  comma();
  Serial.print(bay);
  comma();
  Serial.print(n / BANKS_PER_CHARGER + 1);
  comma();
  Serial.print(n % BANKS_PER_CHARGER + 1);
  comma();
  printState(s);
  comma();
  Serial.print(s.v, 2);
  comma();
  Serial.print(s.i, 2);
  comma();
  Serial.print(s.pct);
  comma();
  Serial.print(s.ah, 3);
  comma();
  Serial.print(s.chargeSec / 60);
  comma();
  Serial.print(fullMinutes(s));
  comma();
  Serial.print(cfg.batt[bay - 1]);
  comma();
  // place in the match order: - none, Q waiting, N next, U used
  char q = '-';
  if (cfg.rank[bay - 1]) q = (cfg.used & bayBit(bay - 1)) ? 'U' : (bay == nextBay ? 'N' : 'Q');
  Serial.print(q);
  comma();
  Serial.print(unpackV(s.v0), 2);
  comma();
  Serial.println(s.ir);

  // the removal line carries the final counts, then they reset
  if (tag == 'E' && s.state == EMPTY && (s.flags & F_CLEAR)) {
    endSession(n);
    clearCounters(s);
  }
}

// One line per pass keeps the LED animation smooth and leaves
// quiet gaps so the SD logger can flush.
void emitOne() {
  // at 9600 baud a line takes about 80 ms, so wait for the last one to go out
  if (Serial.availableForWrite() < SERIAL_TX_BUFFER_SIZE - 1) return;
  if (qOrder) {
    qOrder = false;
    printOrder();
    return;
  }
  if (qAlert) {
    qAlert = false;
    Serial.println(F("# alert,0"));
    return;
  }
  if (qSet) {
    qSet = false;
    printConfig(8);
    return;
  }
  if (hNext && !qEvent) {
    if (hNext > sessSeq) {
      hNext = 0;
      Serial.print(F("# sessions,"));
      Serial.println(sessSeq);
    } else {
      Session r;
      EEPROM.get(sessionAddr(hNext), r);
      if (r.seq == hNext) printSession(r);
      hNext++;
    }
    return;
  }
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

// ---------- display ----------
// scale a 0xRRGGBB color, val 255 = unchanged
uint32_t dim(uint32_t c, uint8_t val) {
  uint16_t k = val + 1;
  return strip.Color((uint8_t)((((c >> 16) & 0xFF) * k) >> 8),
                     (uint8_t)((((c >> 8) & 0xFF) * k) >> 8),
                     (uint8_t)(((c & 0xFF) * k) >> 8));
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

void fillBar(uint8_t bay, uint8_t height, uint32_t color) {
  for (uint8_t p = 0; p < height; p++) setBarPixel(bay, p, color);
}

// Color of the mark pixel at the top of a bar, 0 = none.
// A manual mark from the app wins over the match order.
uint32_t markColor(const Slot &s, uint8_t bay, uint32_t now) {
  uint8_t m = cfg.mark[bay];
  if (m) return pgm_read_dword(&MARK_COLORS[m - 1]);
  if (s.state == EMPTY) return 0;
  if (isBackup(bay)) return COL_BACKUP;
  if (!(cfg.flags & CF_ORDER) || !cfg.rank[bay]) return 0;
  if (cfg.used & bayBit(bay)) return COL_USED;
  if (bay + 1 == nextBay) return dim(COL_NEXT, pulse(now, NEXT_PULSE_MS));
  return 0;
}

// Each battery's pattern for the lower seven pixels of an empty bay's bar,
// bit 0 at the bottom, 1 = red. Its sticker shows the same. Simple patterns
// come first, and the first ten differ in three pixels or more. The desktop
// app keeps the same table in lib/patterns.ts.
const uint8_t PATTERN_PIXELS = PIX_PER_BAR - 1;
const uint8_t BATT_PATTERNS[] PROGMEM = {
  0x07, 0x70, 0x1C, 0x63, 0x1B, 0x4E, 0x36, 0x49, 0x28, 0x55, 0x7C, 0x79, 0x0D, 0x31,
  0x58, 0x64, 0x2F, 0x3D, 0x42, 0x7A, 0x53, 0x0A, 0x12, 0x22, 0x6D, 0x25, 0x56, 0x0F,
  0x78, 0x03, 0x1F, 0x60, 0x0E, 0x1E, 0x38, 0x3C, 0x43, 0x47, 0x61, 0x71, 0x06, 0x0C,
  0x18, 0x30, 0x3E, 0x41, 0x4F, 0x67, 0x73, 0x0B, 0x13, 0x17, 0x19, 0x1D, 0x23, 0x27,
  0x33, 0x39, 0x46, 0x4C, 0x5C, 0x62, 0x66, 0x68, 0x6C, 0x72, 0x74, 0x05, 0x09, 0x11,
  0x21, 0x37, 0x3B, 0x44, 0x48, 0x50, 0x5E, 0x6E, 0x76, 0x16, 0x1A, 0x26, 0x2C, 0x2E,
  0x32, 0x34, 0x3A, 0x45, 0x4B, 0x4D, 0x51, 0x59, 0x65, 0x69, 0x14, 0x24, 0x57, 0x5B,
  0x5D, 0x6B, 0x75, 0x15, 0x29, 0x2B, 0x2D, 0x35, 0x4A, 0x52, 0x54, 0x5A, 0x6A, 0x2A
};
const uint8_t NUM_PATTERNS = sizeof(BATT_PATTERNS);

uint8_t battPattern(uint8_t id) {
  return pgm_read_byte(&BATT_PATTERNS[(id - 1) % NUM_PATTERNS]);
}

void drawSlot(uint8_t n, uint32_t now) {
  Slot &s = slots[n];
  uint8_t bay = sensorBay[n] - 1;
  bool blinkOn = (now / 500) % 2;

  fillBar(bay, PIX_PER_BAR, 0);

  if (identifyBay == bay + 1) {
    if ((now / 150) % 2) fillBar(bay, PIX_PER_BAR, 0xFFFFFF);
    return;
  }

  // A bar in the match order, or with a manual mark, gives its top pixel
  // to that light. Every other bar keeps all eight for charge status.
  bool marks = ((cfg.flags & CF_ORDER) && cfg.rank[bay]) || cfg.mark[bay] || (isBackup(bay) && s.state != EMPTY);
  uint8_t h = marks ? PIX_PER_BAR - 1 : PIX_PER_BAR;

  switch (s.state) {
    case EMPTY:
      if (cfg.batt[bay]) {
        // its battery is out, so show which one belongs here
        uint8_t pat = battPattern(cfg.batt[bay]);
        for (uint8_t p = 0; p < PATTERN_PIXELS; p++) setBarPixel(bay, p, ((pat >> p) & 1) ? COL_PAT_RED : COL_PAT_WHITE);
      } else {
        // one dim pixel shows the bay is alive
        setBarPixel(bay, 0, COL_EMPTY);
      }
      break;

    case CHARGING:
      if (s.pct >= PCT_TAPER) {
        // nearly done, current is dropping
        fillBar(bay, h, dim(COL_TAPER, pulse(now, TAPER_PULSE_MS)));
      } else {
        // meter fills the bar over the bulk phase, top pixel blinks
        uint8_t lit = constrain((s.pct * h + PCT_TAPER - 1) / PCT_TAPER, 1, h);
        fillBar(bay, lit - 1, COL_METER);
        setBarPixel(bay, lit - 1, dim(COL_METER, pulse(now, METER_PULSE_MS)));
      }
      break;

    case FULL:
      fillBar(bay, h, COL_FULL);
      break;

    case IDLE:
      // battery connected but the charger is not charging it. Red that
      // has lasted a while starts blinking so it does not blend in.
      if (s.stateS < ESCALATE_S || (now / ESCALATE_BLINK_MS) % 2) fillBar(bay, h, COL_IDLE);
      break;

    case CHECK: {
      // a new battery: a dot sweeps up and down until its charger starts
      uint16_t t = now % CHECK_SWEEP_MS, half = CHECK_SWEEP_MS / 2;
      int16_t pos = (int32_t)(t < half ? t : CHECK_SWEEP_MS - t) * (h - 1) * 4 / half;  // quarter pixels
      for (uint8_t p = 0; p < h; p++) {
        int16_t d = abs((int16_t)(p * 4) - pos);
        if (d < 4) setBarPixel(bay, p, dim(COL_CHECK, 255 - d * 63));
      }
      break;
    }

    default:
      // sensor did not answer
      if (blinkOn) setBarPixel(bay, 0, COL_FAULT);
      break;
  }

  if (marks) setBarPixel(bay, PIX_PER_BAR - 1, markColor(s, bay, now));

  // Match alert: a white comet climbs the bar, over its normal colors, so
  // the charge state still shows between passes.
  if (alertBay == bay + 1) {
    uint8_t head = (now / ALERT_STEP_MS) % (PIX_PER_BAR + 4);
    for (uint8_t p = 0; p < PIX_PER_BAR; p++) {
      uint8_t back = head - p;
      if (head >= p && back < 3) setBarPixel(bay, p, dim(COL_ALERT, 255 >> (back * 2)));
    }
  }
}

// Seconds of quiet: overnight by the clock, or when nothing has charged or
// changed for a long time. Anything that needs eyes wakes the rack up.
bool computeQuiet() {
  if (identifyBay || alertBay) return false;
  bool night = false;
  if (rtcOk && cfg.quietFrom != cfg.quietTo && cfg.quietFrom < 24 && cfg.quietTo < 24) {
    uint8_t hr = clk.h;
    night = cfg.quietFrom < cfg.quietTo ? (hr >= cfg.quietFrom && hr < cfg.quietTo)
                                        : (hr >= cfg.quietFrom || hr < cfg.quietTo);
  }
  if (night) return true;
  if (!QUIET_IDLE_S || epoch < lastActivity || epoch - lastActivity < QUIET_IDLE_S) return false;
  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    if (slots[n].state == CHARGING) return false;
  }
  return true;
}

// A crimson wave rolls across the rack, left to right and bottom to top,
// with a white leading edge, then fades out. About two seconds.
void startupAnimation() {
  const uint8_t rows = NUM_SLOTS / 3;
  for (uint8_t t = 0; t < 90; t++) {
    uint8_t fade = t < 58 ? 255 : 255 - (t - 58) * 8;
    for (uint8_t bay = 0; bay < NUM_SLOTS; bay++) {
      uint8_t start = (bay / rows) * 12 + (rows - 1 - bay % rows) * 3;
      for (uint8_t p = 0; p < PIX_PER_BAR; p++) {
        int8_t age = t - start - p * 2;  // frames since the wave got here
        uint32_t c = 0;
        if (age >= 0) {
          uint8_t white = age < 5 ? (5 - age) * 40 : 0;
          c = dim(strip.Color(255, white, white < 24 ? 24 : white), fade);
        }
        setBarPixel(bay, p, c);
      }
    }
    strip.show();
    delay(20);
  }
  strip.clear();
  strip.show();
}

// Three crimson fountains climb every bar at once with white tips, then
// the rack flashes white and fades. About two and a half seconds.
void winAnimation() {
  for (uint8_t t = 0; t < 120; t++) {
    uint8_t fade = t < 90 ? 255 : 255 - (t - 90) * 8;
    for (uint8_t bay = 0; bay < NUM_SLOTS; bay++) {
      uint8_t col = bay / (NUM_SLOTS / 3);
      for (uint8_t p = 0; p < PIX_PER_BAR; p++) {
        uint32_t c = 0;
        if (t >= 72 && t < 80) {
          c = 0xFFFFFF;  // the flash
        } else if (t < 72) {
          uint8_t phase = (uint8_t)(t + 24 - p * 2 - col * 3) % 24;
          if (phase < 7) c = phase == 0 ? 0xFFFFFF : strip.Color(255, 20, 40);
        } else {
          c = strip.Color(255, 20, 40);
        }
        setBarPixel(bay, p, dim(c, fade));
      }
    }
    strip.show();
    delay(20);
  }
  strip.clear();
  strip.show();
}

// ---------- power-up check of the clock and SD logger ----------
const uint8_t HC_OK = 0, HC_NO_ANSWER = 1, HC_LOST = 2, HC_STOPPED = 3;
const uint8_t HS_OK = 0, HS_FAILED = 1, HS_NO_REPLY = 2, HS_OFF = 3, HS_SKIPPED = 4;
const uint8_t SD_TAG = 0xA0;  // marks a saved SD result in RTC_REG_SD
const char LOG_ESCAPE = 26;  // ctrl-Z, three in a row, as in sdcard/config.txt
uint8_t hwClock = HC_NO_ANSWER;
uint8_t hwSd = HS_OFF;

#ifdef __AVR__
// One byte from OpenLog TXO, read by polling. It only runs at power-up, so
// it needs no buffer. Returns -1 if no byte starts within ms.
int logRead(uint16_t ms) {
  volatile uint8_t *in = portInputRegister(digitalPinToPort(LOG_RX_PIN));
  uint8_t mask = digitalPinToBitMask(LOG_RX_PIN);
  uint32_t start = millis();
  while (*in & mask) {
    if (millis() - start >= ms) return -1;
  }
  uint8_t b = 0;
  noInterrupts();
  _delay_us(1.5e6 / SERIAL_BAUD - 2.5);  // middle of the first data bit
  for (uint8_t k = 0; k < 8; k++) {
    b >>= 1;
    if (*in & mask) b |= 0x80;
    _delay_us(1e6 / SERIAL_BAUD - 1.0);  // less the loop's own time
  }
  interrupts();
  return b;
}
#else
int logRead(uint16_t ms);  // the test rig plays the logger
#endif

// OpenLog gets its escape, then reset. Restarting, it prints 1, then 2 once
// the card opens, then < when ready. The reset always goes out, so the
// logger never stays in command mode.
uint8_t checkSd() {
  if (millis() < 2000) delay(2000 - millis());  // let OpenLog finish starting
  Serial.print(F("# sd restart "));
  // OpenLog only spots an escape at the start of a read, so let it catch up first
  Serial.flush();
  delay(100);
  for (uint8_t k = 0; k < 3; k++) Serial.print(LOG_ESCAPE);
  Serial.flush();
  bool prompt = false;
  uint32_t until = millis() + 1500;
  while (!prompt && (int32_t)(until - millis()) > 0) prompt = logRead(until - millis()) == '>';
  Serial.print(F("reset\r"));
  Serial.flush();
  uint8_t result = HS_NO_REPLY;
  if (prompt) {
    int prev = -1;
    until = millis() + 6000;
    while ((int32_t)(until - millis()) > 0) {
      int c = logRead(prev == '1' ? 1500 : 4000);
      if (c < 0) break;
      if (c == '1') result = HS_FAILED;
      if (prev == '1' && c == '2') {
        result = HS_OK;
        break;
      }
      prev = c;
    }
    if (result == HS_OK) {
      while (logRead(1000) > 0 && (int32_t)(until - millis()) > 0) {}  // through the <
    }
  } else {
    delay(2000);  // nothing heard, so give the logger time to restart
  }
  Serial.println();
  return result;
}

uint8_t rtcSeconds() {
  uint8_t s;
  return rtcReadReg(0x00, &s, 1) ? s : 0xFF;
}

// Each bar shows the clock on its second light from the top and the SD
// logger on its third. Green = working, yellow = look at it, red = failed.
void showHardware() {
  uint32_t clockColor = hwClock == HC_OK ? 0x00FF00 : hwClock == HC_NO_ANSWER ? 0xFF0000 : 0xFF9600;
  uint32_t cardColor = hwSd == HS_OK ? 0x00FF00 : hwSd == HS_FAILED ? 0xFF0000 : hwSd == HS_NO_REPLY ? 0xFF9600 : 0;
  strip.clear();
  for (uint8_t bay = 0; bay < NUM_SLOTS; bay++) {
    setBarPixel(bay, PIX_PER_BAR - 2, clockColor);
    setBarPixel(bay, PIX_PER_BAR - 3, cardColor);
  }
  strip.show();
  delay(HW_SHOW_MS);
  strip.clear();
  strip.show();
}

// The full check takes a few seconds, so it runs only when asked (V). At
// power-up only the quick clock check runs, and the SD result saved by the
// last full check is reported.
void checkHardware(bool full) {
  uint8_t status, s0 = 0xFF;
  hwClock = HC_NO_ANSWER;
  if (rtcReadReg(0x0F, &status, 1)) {
    hwClock = status & 0x80 ? HC_LOST : HC_OK;
    s0 = rtcSeconds();
  }
  if (!full) {
    uint8_t saved;
    bool ok = hwClock != HC_NO_ANSWER && rtcReadReg(RTC_REG_SD, &saved, 1) && (saved & 0xF0) == SD_TAG;
    hwSd = ok && (saved & 0x0F) <= HS_OFF ? (saved & 0x0F) : HS_SKIPPED;
    return;
  }
  uint32_t t0 = millis();
  hwSd = SD_CHECK ? checkSd() : HS_OFF;
  if (hwClock != HC_NO_ANSWER) {
    Wire.beginTransmission(RTC_ADDR);
    Wire.write(RTC_REG_SD);
    Wire.write((uint8_t)(SD_TAG | hwSd));
    Wire.endTransmission();
  }
  if (hwClock == HC_OK) {
    if (millis() - t0 < 1100) delay(1100 - (millis() - t0));
    if (rtcSeconds() == s0) hwClock = HC_STOPPED;
  }
  showHardware();
}

// # hw,clock,OK,sd,OK
void printHardware() {
  Serial.print(F("# hw,clock,"));
  Serial.print(hwClock == HC_OK ? F("OK") : hwClock == HC_NO_ANSWER ? F("NO ANSWER") : hwClock == HC_LOST ? F("LOST TIME") : F("STOPPED"));
  Serial.print(F(",sd,"));
  Serial.println(hwSd == HS_OK ? F("OK") : hwSd == HS_FAILED ? F("CARD FAILED") : hwSd == HS_NO_REPLY ? F("NO REPLY")
               : hwSd == HS_OFF ? F("OFF") : F("SKIPPED"));
}

// ---------- serial commands ----------
// ?                       print status
// T 2026-11-12 14:30:00   set the clock
// L                       live view keepalive
// I 7                     blink bay 7, I 0 stops
// G                       print battery ids, match order, marks, settings
// A 7 12                  battery 12 is now in bay 7, id 0 = unassigned
// O 3,7u,1                match order by bay, u = already used, O alone clears
// F 1                     flags: 1 = order lights on, 2 = recycle when full,
//                         4 = the next light skips batteries that are not full
// C 7 6                   manual mark on bay 7 in color 6, color 0 = off, bay 0 = all
// B 60                    brightness 5 to 255
// H 12                    replay saved sessions newer than number 12
// Z                       play the startup animation
// M 7 900                 match alert on bay 7 for 900 seconds, M 0 stops
// W                       play the win celebration
// Q 22 6                  quiet hours 22:00 to 06:00, Q 0 0 turns them off
// K 7 12                  batteries 7 and 12 are the cart backups, K 0 0 clears

// next number in the command, or -1 at the end
int16_t nextNum(char *&p) {
  while (*p && !isDigit(*p)) p++;
  if (!*p) return -1;
  return (int16_t)strtoul(p, &p, 10);
}

void handleCommand() {
  cmdBuf[cmdLen] = 0;
  char c = cmdBuf[0];
  char *p = cmdBuf + 1;
  uint32_t now = millis();
  // polling does not count as someone using the rack
  if (c != 'L' && c != '?' && c != 'G' && c != 'H') lastActivity = epoch;

  if (c == 'L') {
    if (!liveOn) Serial.println(F("# live on"));
    liveOn = true;
    liveUntil = now + LIVE_TIMEOUT_MS;
    lastLive = now - LIVE_MS;
  } else if (c == 'I') {
    identifyBay = (uint8_t)nextNum(p);
    identifyUntil = now + IDENTIFY_MS;
    Serial.print(F("# identify,"));
    Serial.println(identifyBay);
  } else if (c == 'T') {
    int16_t f[6];
    for (uint8_t k = 0; k < 6; k++) f[k] = nextNum(p);
    bool ok = f[0] >= 2000 && f[0] <= 2099 && f[1] >= 1 && f[1] <= 12 && f[2] >= 1 && f[2] <= 31 &&
              f[3] >= 0 && f[3] <= 23 && f[4] >= 0 && f[4] <= 59 && f[5] >= 0 && f[5] <= 59;
    if (ok) {
      Clock c2 = {(uint8_t)f[5], (uint8_t)f[4], (uint8_t)f[3], (uint8_t)f[2], (uint8_t)f[1], (uint8_t)(f[0] - 2000)};
      ok = rtcSet(c2);
    }
    if (ok) {
      rtcOk = rtcRead();
      epoch = rtcOk ? clockEpoch(clk) : now / 1000;
      lastActivity = epoch;  // a new clock is not hours of idling
      for (uint8_t n = 0; n < NUM_SLOTS; n++) {
        if (slots[n].state == FULL) slots[n].fullAt = epoch;
      }
      if (hwClock != HC_STOPPED) hwClock = HC_OK;
      Serial.print(F("# time set,"));
      printTime();
      Serial.println();
    } else {
      Serial.println(F("# time error"));
    }
  } else if (c == '?') {
    printStatus();
    printHardware();
  } else if (c == 'D') {
    scanI2c();
  } else if (c == 'V') {
    checkHardware(true);
    printHardware();
  } else if (c == 'G') {
    printConfig(31);
    printMap();
  } else if (c == 'P') {
    // P 4 5 6 1 2 3 ...  the bay for each sensor in turn, P 0 back to config.h, P alone to ask
    uint8_t m[NUM_SLOTS];
    int16_t first = nextNum(p);
    bool ok = false;
    if (first == 0) {
      memcpy(m, SENSOR_BAY, NUM_SLOTS);
      ok = true;
    } else if (first > 0) {
      m[0] = (uint8_t)min(first, 255);
      for (uint8_t n = 1; n < NUM_SLOTS; n++) {
        int16_t b = nextNum(p);
        m[n] = b < 0 ? 0 : (uint8_t)min(b, 255);
      }
      ok = validMap(m);
    }
    if (ok && memcmp(m, sensorBay, NUM_SLOTS) != 0) {
      memcpy(sensorBay, m, NUM_SLOTS);
      saveBlock(EE_ADDR_MAP, sensorBay, NUM_SLOTS, mapSeq);
      lastActivity = epoch;
    }
    printMap();
  } else if (c == 'A') {
    int16_t bay = nextNum(p);
    int16_t id = nextNum(p);
    if (bay >= 1 && bay <= NUM_SLOTS && id >= 0 && id <= 255) {
      // a battery can only be in one bay
      for (uint8_t b = 0; b < NUM_SLOTS; b++) {
        if (id && cfg.batt[b] == id) cfg.batt[b] = 0;
      }
      cfg.batt[bay - 1] = (uint8_t)id;
      cfgDirty = true;
    }
    printConfig(1);
  } else if (c == 'O') {
    memset(cfg.rank, 0, sizeof(cfg.rank));
    cfg.used = 0;
    uint8_t r = 0;
    int16_t bay;
    while ((bay = nextNum(p)) >= 0) {
      if (bay < 1 || bay > NUM_SLOTS || cfg.rank[bay - 1]) continue;
      cfg.rank[bay - 1] = ++r;
      if (*p == 'u') cfg.used |= bayBit(bay - 1);
    }
    cfgDirty = true;
    findNext();
    printConfig(2);
    qOrder = false;  // just printed it
  } else if (c == 'F') {
    int16_t f = nextNum(p);
    if (f >= 0) {
      cfg.flags = f & CF_ALL;
      cfgDirty = true;
    }
    findNext();
    printConfig(2);
    qOrder = false;
  } else if (c == 'C') {
    int16_t bay = nextNum(p);
    int16_t color = nextNum(p);
    if (bay >= 0 && bay <= NUM_SLOTS && color >= 0 && color <= NUM_MARK_COLORS) {
      for (uint8_t b = 0; b < NUM_SLOTS; b++) {
        if (bay == 0 || bay == b + 1) cfg.mark[b] = (uint8_t)color;
      }
      cfgDirty = true;
    }
    printConfig(4);
  } else if (c == 'B') {
    int16_t b = nextNum(p);
    if (b >= 0) {
      cfg.brightness = (uint8_t)constrain(b, 5, 255);
      cfgDirty = true;
    }
    printConfig(8);
  } else if (c == 'Q') {
    int16_t from = nextNum(p);
    int16_t to = nextNum(p);
    if (from >= 0 && from <= 23 && to >= 0 && to <= 23) {
      cfg.quietFrom = (uint8_t)from;
      cfg.quietTo = (uint8_t)to;
      cfgDirty = true;
      quietNow = computeQuiet();
    }
    printConfig(8);
  } else if (c == 'M') {
    int16_t bay = nextNum(p);
    int16_t secs = nextNum(p);
    if (bay >= 0 && bay <= NUM_SLOTS) {
      alertBay = (uint8_t)bay;
      alertUntil = now + (uint32_t)(secs > 0 ? min(secs, (int16_t)ALERT_MAX_S) : 900) * 1000UL;
    }
    qAlert = false;
    Serial.print(F("# alert,"));
    Serial.println(alertBay);
  } else if (c == 'K') {
    int16_t a = nextNum(p);
    int16_t b = nextNum(p);
    if (a >= 0 && a <= 250 && b >= -1 && b <= 250) {
      cfg.backup[0] = (uint8_t)a;
      cfg.backup[1] = (uint8_t)(b < 0 ? 0 : b);
      cfgDirty = true;
      findNext();
    }
    printConfig(16);
  } else if (c == 'W') {
    Serial.println(F("# win"));
    winAnimation();
  } else if (c == 'H') {
    int16_t from = nextNum(p);
    uint16_t oldest = sessSeq > SESSION_SLOTS ? sessSeq - SESSION_SLOTS + 1 : 1;
    hNext = max((uint16_t)(from < 0 ? 0 : from) + 1, oldest);
  } else if (c == 'Z') {
    startupAnimation();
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

// ---------- main ----------
void loadSettings() {
  uint16_t magic;
  EEPROM.get(EE_ADDR_MAGIC, magic);
  if (magic != EE_MAGIC) {
    // first boot on this layout, start clean
    EEPROM.put(EE_ADDR_MAGIC, EE_MAGIC);
    bootCount = 0;
    for (uint8_t k = 0; k < SESSION_SLOTS; k++) EEPROM.put(EE_ADDR_SESS + k * sizeof(Session), (uint16_t)0);
    EEPROM.update(EE_ADDR_CFG, 0xFF);                       // spoil all four block
    EEPROM.update(EE_ADDR_CFG + sizeof(Config) + 3, 0xFE);  // copies so nothing
    EEPROM.update(EE_ADDR_CP, 0xFF);                        // stale loads
    EEPROM.update(EE_ADDR_CP + sizeof(Checkpoint) + 3, 0xFE);
    EEPROM.update(EE_ADDR_MAP, 0xFF);
    EEPROM.update(EE_ADDR_MAP + NUM_SLOTS + 3, 0xFE);
  } else {
    EEPROM.get(EE_ADDR_BOOT, bootCount);
  }
  bootCount++;
  EEPROM.put(EE_ADDR_BOOT, bootCount);

  if (!loadBlock(EE_ADDR_CFG, &cfg, sizeof(cfg), cfgSeq)) {
    memset(&cfg, 0, sizeof(cfg));
    cfg.brightness = BRIGHTNESS_DEFAULT;
    cfg.quietFrom = QUIET_FROM_DEFAULT;
    cfg.quietTo = QUIET_TO_DEFAULT;
  }

  if (!loadBlock(EE_ADDR_MAP, sensorBay, NUM_SLOTS, mapSeq) || !validMap(sensorBay)) {
    memcpy(sensorBay, SENSOR_BAY, NUM_SLOTS);
  }

  // the newest session is the highest number sitting in its own place
  for (uint8_t k = 0; k < SESSION_SLOTS; k++) {
    uint16_t seq;
    EEPROM.get(EE_ADDR_SESS + k * sizeof(Session), seq);
    if (seq != 0xFFFF && seq % SESSION_SLOTS == k && seq > sessSeq) sessSeq = seq;
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  startWire();
  // the mux keeps its channel through a reset of the Nano
  clearBus();
  if (USE_MUX) muxOff();

  loadSettings();

  strip.begin();
  strip.setBrightness(cfg.brightness);
  shownBrightness = cfg.brightness;
  strip.show();
  if (STARTUP_ANIMATION && coldBoot()) startupAnimation();

  for (uint8_t n = 0; n < NUM_SLOTS; n++) {
    memset(&slots[n], 0, sizeof(Slot));
    slots[n].state = EMPTY;
    slots[n].pending = EMPTY;
  }

  pinMode(LOG_RX_PIN, INPUT_PULLUP);  // an unwired pin must idle high
  checkHardware(false);

  rtcOk = rtcRead();
  epoch = rtcOk ? clockEpoch(clk) : 0;
  lastActivity = epoch;

  delay(50);  // let the INA260s finish a first conversion
  sampleAll(true);

  printHeader();
  printStatus();
  printHardware();
  printConfig(31);
  printMap();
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
    findNext();
    scheduleLogs(now);
    serviceCheckpoint(now);
    if (cfgDirty) {
      cfgDirty = false;
      saveBlock(EE_ADDR_CFG, &cfg, sizeof(cfg), cfgSeq);
    }
  }

  if (identifyBay && (int32_t)(now - identifyUntil) >= 0) identifyBay = 0;
  if (alertBay && (int32_t)(now - alertUntil) >= 0) {
    alertBay = 0;
    qAlert = true;
  }
  bool q = computeQuiet();
  if (q != quietNow) {
    quietNow = q;
    qSet = true;
  }
  uint8_t bright = quietNow ? max(5, cfg.brightness / QUIET_DIV) : cfg.brightness;
  if (bright != shownBrightness) {
    shownBrightness = bright;
    strip.setBrightness(bright);
  }

  // show() blocks interrupts and would drop serial bytes, so hold the
  // frame while a command is arriving
  bool rxQuiet = cmdLen == 0 && !Serial.available() && now - lastRx >= RX_HOLD_MS;
  if (now - lastFrame >= FRAME_MS && rxQuiet) {
    lastFrame = now;
    for (uint8_t n = 0; n < NUM_SLOTS; n++) drawSlot(n, now);
    strip.show();
  }

  emitOne();
}
