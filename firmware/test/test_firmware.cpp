// Runs the real sketch against the simulated rack and checks what a person
// would see: the lightbars and the serial log. Build and run with ./run.sh
#include <dlfcn.h>
#include <stdio.h>
#include <functional>
#include <string>
#include <vector>
#include "sim.h"
#include "../batt_monitor/config.h"

static const char *fwPath;
static void *fw = nullptr;
static void (*fwSetup)();
static void (*fwLoop)();
static int failures = 0;
static int checks = 0;

#define CHECK(cond)                                                     \
  do {                                                                  \
    checks++;                                                           \
    if (!(cond)) {                                                      \
      failures++;                                                       \
      printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond);          \
    }                                                                   \
  } while (0)

#define CHECK_EQ(a, b)                                                  \
  do {                                                                  \
    checks++;                                                           \
    std::string _a = (a), _b = (b);                                     \
    if (_a != _b) {                                                     \
      failures++;                                                       \
      printf("  FAIL %s:%d  got \"%s\" want \"%s\"\n", __FILE__, __LINE__, _a.c_str(), _b.c_str()); \
    }                                                                   \
  } while (0)

// ---------- driving the firmware ----------
// Loading the sketch fresh each boot resets every global, like a real reset.
static void boot() {
  if (fw) dlclose(fw);
  fw = dlopen(fwPath, RTLD_NOW | RTLD_LOCAL);
  if (!fw) {
    printf("cannot load firmware: %s\n", dlerror());
    exit(2);
  }
  fwSetup = (void (*)())dlsym(fw, "_Z5setupv");
  fwLoop = (void (*)())dlsym(fw, "_Z4loopv");
  sim.bootMs = sim.wallMs;
  sim.in.clear();
  fwSetup();
}

static void run(double seconds) {
  for (long k = 0; k < (long)(seconds * 200); k++) {
    sim.advance(5);
    fwLoop();
  }
}

static void powerCut(double seconds) {
  for (long k = 0; k < (long)seconds; k++) sim.advance(1000);
  boot();
}

static void freshRack() {
  sim = Sim();
  boot();
}

static void send(const std::string &cmd) {
  for (char c : "\n" + cmd + "\n") sim.in.push_back(c);
  run(0.5);
}

static std::vector<std::string> takeLines() {
  std::vector<std::string> lines;
  std::string cur;
  for (char c : sim.out) {
    if (c == '\n') {
      lines.push_back(cur);
      cur.clear();
    } else if (c != '\r') {
      cur += c;
    }
  }
  sim.out.clear();
  return lines;
}

static std::vector<std::string> split(const std::string &s) {
  std::vector<std::string> parts;
  std::string cur;
  for (char c : s) {
    if (c == ',') {
      parts.push_back(cur);
      cur.clear();
    } else {
      cur += c;
    }
  }
  parts.push_back(cur);
  return parts;
}

// last line that starts with the prefix, or ""
static std::string lastLine(const std::vector<std::string> &lines, const std::string &prefix) {
  for (size_t k = lines.size(); k-- > 0;) {
    if (lines[k].compare(0, prefix.size(), prefix) == 0) return lines[k];
  }
  return "";
}

static int countLines(const std::vector<std::string> &lines, const std::string &prefix) {
  int n = 0;
  for (const std::string &l : lines) n += l.compare(0, prefix.size(), prefix) == 0;
  return n;
}

// last data line with this tag for a bay, split into fields, or empty
static std::vector<std::string> dataLine(const std::vector<std::string> &lines, char tag, int bay) {
  for (size_t k = lines.size(); k-- > 0;) {
    std::vector<std::string> f = split(lines[k]);
    if (f.size() == 18 && f[0].size() == 1 && f[0][0] == tag && f[4] == std::to_string(bay)) return f;
  }
  return {};
}

// one field of the last data line for a bay, or "(none)" if there is no such line
static std::string field(const std::vector<std::string> &lines, char tag, int bay, size_t k) {
  std::vector<std::string> f = dataLine(lines, tag, bay);
  return k < f.size() ? f[k] : "(none)";
}

static bool sawState(const std::vector<std::string> &lines, int bay, const std::string &state) {
  for (const std::string &l : lines) {
    std::vector<std::string> f = split(l);
    if (f.size() == 18 && f[0] == "E" && f[4] == std::to_string(bay) && f[7] == state) return true;
  }
  return false;
}

// ---------- reading the lightbars ----------
static char colorName(uint32_t c) {
  double r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, b = c & 0xFF;
  double top = r > g ? (r > b ? r : b) : (g > b ? g : b);
  if (top == 0) return '.';
  r /= top; g /= top; b /= top;
  if (r > 0.8 && g > 0.8 && b > 0.8) return 'W';
  if (r == 1 && g < 0.1 && b < 0.1) return 'R';
  if (r == 1 && g >= 0.15 && g <= 0.35 && b < 0.1) return 'O';
  if (r == 1 && g >= 0.45 && g <= 0.7 && b < 0.1) return 'Y';
  if (g == 1 && r < 0.1 && b < 0.1) return 'G';
  if (b == 1 && g > 0.4 && g < 0.8 && r < 0.3) return 'B';
  if (r == 1 && b > 0.8 && g < 0.1) return 'M';
  if (b == 1 && r > 0.3 && r < 0.7 && g < 0.1) return 'P';  // purple
  if (r == 1 && g < 0.5 && b > 0.05 && b < 0.5) return 'C';  // crimson
  return '?';
}

// the eight pixels of a bay from bottom to top, as letters
static std::string bar(int bay) {
  std::string s;
  for (int level = 0; level < PIX_PER_BAR; level++) {
    int idx = BAY_DIN_TOP[bay - 1] ? PIX_PER_BAR - 1 - level : level;
    s += colorName(sim.pixels[BAY_CHAIN_POS[bay - 1] * PIX_PER_BAR + idx]);
  }
  return s;
}

// every look the bar takes over a few seconds, for blinking states
static bool barShows(int bay, const std::string &want, double seconds = 1.2) {
  for (int k = 0; k < (int)(seconds * 20); k++) {
    run(0.05);
    if (bar(bay) == want) return true;
  }
  return false;
}

// the checking sweep: one dim dot moving up and down, nothing else lit
static bool sweeping(int bay) {
  std::string first;
  bool moved = false;
  for (int k = 0; k < 30; k++) {
    run(0.05);
    std::string b = bar(bay);
    if (b.find_first_not_of(".W") != std::string::npos || b.find('W') == std::string::npos) return false;
    if (first.empty()) first = b;
    else if (b != first) moved = true;
  }
  return moved;
}

// ---------- tests ----------
static void testEmptyRack() {
  freshRack();
  std::vector<std::string> lines = takeLines();
  CHECK(lastLine(lines, "tag,time,boot").size() > 0);
  CHECK(lastLine(lines, "# fw").find("# fw,2.15.0,boot,1,clock,2026-11-15T09:00:0") == 0);
  CHECK(lastLine(lines, "# fw").find(",sess,0") != std::string::npos);
  CHECK_EQ(lastLine(lines, "# bays"), "# bays,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0");
  CHECK_EQ(lastLine(lines, "# order"), "# order,0,0");
  CHECK_EQ(lastLine(lines, "# set"), "# set,60,22,6,0");
  run(1);
  for (int bay = 1; bay <= 15; bay++) CHECK_EQ(bar(bay), "W.......");
  CHECK(sim.brightness == BRIGHTNESS_DEFAULT);
}

static void testStartupAnimation() {
  sim = Sim();
  // watch the animation by counting crimson pixels each time the strip updates
  int peak = 0;
  // setup() blocks in the animation, so sample from inside delay() via show count
  boot();
  // after setup the strip is cleared and the frame count shows the animation ran
  CHECK(sim.shows >= 90);
  (void)peak;
  run(0.2);
  CHECK_EQ(bar(1), "W.......");
  CHECK(millis() > 1800 && millis() < 3500);
}

// The clock and SD lights shown at power-up, as frames.
static bool sawHardwareLights(uint32_t clockColor, uint32_t cardColor) {
  for (const std::vector<uint32_t> &f : sim.frames) {
    bool all = true;
    for (int bay = 1; bay <= 15; bay++) {
      int top = BAY_DIN_TOP[bay - 1] ? 0 : PIX_PER_BAR - 1;
      int step = BAY_DIN_TOP[bay - 1] ? 1 : -1;
      int base = BAY_CHAIN_POS[bay - 1] * PIX_PER_BAR;
      all = all && f[base + top + step] == clockColor && f[base + top + 2 * step] == cardColor;
    }
    if (all) return true;
  }
  return false;
}

// share of the next secs seconds a bay spends showing a fault
static double faultShare(int bay, int secs) {
  int faulted = 0;
  bool inFault = true;
  for (int t = 0; t < secs * 4; t++) {
    run(0.25);
    for (const std::string &l : takeLines()) {
      std::vector<std::string> f = split(l);
      if (f.size() == 18 && f[0] == "E" && f[4] == std::to_string(bay)) inFault = f[7] == "FAULT";
    }
    faulted += inFault;
  }
  return faulted / (secs * 4.0);
}

static void testGlitches() {
  freshRack();
  sim.plug(9, 12.3, 2.0);
  run(8);
  takeLines();

  // a read or two lost to noise does not flash the bar
  sim.bay[8].sensorOk = false;
  run(0.4);
  sim.bay[8].sensorOk = true;
  run(2);
  std::vector<std::string> lines = takeLines();
  CHECK(!sawState(lines, 9, "FAULT"));
  CHECK(bar(9)[0] == 'Y');

  // a sensor that answers its address but cannot be read faults, and the scan marks it
  sim.bay[6].readsFail = true;  // bay 7: mux channel 1, bank 2
  run(2);
  CHECK(sawState(takeLines(), 7, "FAULT"));
  send("D");
  CHECK_EQ(lastLine(takeLines(), "# i2c,ch,1"), "# i2c,ch,1,40,41?,44");
  sim.bay[6].readsFail = false;
  run(8);
  CHECK(field(takeLines(), 'E', 7, 7) != "FAULT");

  // a slightly flaky sensor comes back from a fault and holds its reading
  sim.bay[8].readsFail = true;  // bay 9: mux channel 3, bank 2
  run(2);
  CHECK(sawState(takeLines(), 9, "FAULT"));
  sim.bay[8].readsFail = false;
  sim.bay[8].failPct = 3;
  CHECK(faultShare(9, 60) < 0.15);

  // the scan says how flaky
  sim.bay[8].failPct = 10;
  send("D");
  std::string ch3 = lastLine(takeLines(), "# i2c,ch,3");
  CHECK(ch3.compare(0, 17, "# i2c,ch,3,40,41/") == 0 && ch3.substr(ch3.size() - 3) == ",44");
  int pct = ch3.size() > 17 ? atoi(ch3.c_str() + 17) : -1;
  CHECK(pct >= 5 && pct <= 60);
}

static void testBusClear() {
  freshRack();
  sim.plug(2, 12.6, 0);
  run(30);
  takeLines();

  // a pod plugged in live leaves a chip holding SDA low
  sim.sdaStuck = true;
  run(3);
  std::vector<std::string> lines = takeLines();
  CHECK(countLines(lines, "# i2c,cleared") == 1);
  CHECK(!sim.sdaStuck);
  CHECK(!sawState(lines, 2, "FAULT"));

  // a line shorted for good: no stream of messages, and the bays fault
  sim.sdaStuck = true;
  sim.stuckPulses = 0;
  run(60);
  lines = takeLines();
  CHECK(countLines(lines, "# i2c,cleared") == 0);
  CHECK(sawState(lines, 2, "FAULT"));
  sim.sdaStuck = false;
  run(30);
  CHECK(field(takeLines(), 'E', 2, 7) != "FAULT");
}

static void testJammingPod() {
  freshRack();
  sim.plug(1, 12.3, 2.0);  // mux channel 0
  sim.plug(5, 12.3, 2.0);  // mux channel 4
  run(8);
  takeLines();

  // the channel 4 pod holds the bus after every read
  sim.jamCh = 4;
  run(40);
  std::vector<std::string> lines = takeLines();
  CHECK(sawState(lines, 5, "FAULT"));
  CHECK(!sawState(lines, 1, "FAULT"));
  CHECK(countLines(lines, "# i2c,cleared,ch,4") >= 2);
  CHECK(countLines(lines, "# i2c,cleared,ch,4") <= 4);
  int plain = 0;
  for (const std::string &l : lines) plain += l == "# i2c,cleared";
  CHECK(plain == 0);  // never left on the bus for the clock to trip over
  CHECK(field(lines, 'E', 5, 1) != "");

  // the scan says which channel did it
  send("D");
  lines = takeLines();
  CHECK(countLines(lines, "# i2c,cleared,ch,4") == 1);
  CHECK_EQ(lastLine(lines, "# i2c,ch,0"), "# i2c,ch,0,40,41,44");

  sim.jamCh = -1;
  run(25);
  CHECK_EQ(field(takeLines(), 'E', 5, 7), "CHARGING");
}

static void testBatteryPattern() {
  freshRack();
  send("A 5 1");
  run(1);
  CHECK_EQ(bar(5), "RRRWWWW.");  // battery 1 is out, its bay shows its pattern
  send("A 6 2");
  run(1);
  CHECK_EQ(bar(6), "WWWWRRR.");
  CHECK_EQ(bar(7), "W.......");  // nothing set to this bay
  send("C 5 6");
  run(1);
  CHECK_EQ(bar(5), "RRRWWWWB");  // a mark keeps the top pixel
  send("C 5 0");
  sim.plug(5, 12.3, 2.0);
  run(8);
  CHECK(bar(5)[0] == 'Y');
  sim.pull(5);
  run(4);
  CHECK_EQ(bar(5), "RRRWWWW.");
}

static void testSensorMap() {
  freshRack();
  run(1);
  takeLines();
  send("P");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,1,6,11,2,7,12,3,8,13,4,9,14,5,10,15");

  // the app thinks channel 0's pod covers row 3 and channel 2's covers row 1,
  // so a battery in bay 1 (wired to channel 0) shows in bay 3
  send("P 3 8 13 2 7 12 1 6 11 4 9 14 5 10 15");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,3,8,13,2,7,12,1,6,11,4,9,14,5,10,15");
  sim.plug(1, 12.2, 3.0);
  run(60);
  std::vector<std::string> lines = takeLines();
  CHECK(sawState(lines, 3, "CHARGING"));
  CHECK(!sawState(lines, 1, "CHARGING"));
  CHECK_EQ(bar(1), "W.......");
  CHECK(bar(3) != "W.......");

  // a map that uses a bay twice is refused
  send("P 1 1 11 2 7 12 3 8 13 4 9 14 5 10 15");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,3,8,13,2,7,12,1,6,11,4,9,14,5,10,15");
  send("P 1 2 3");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,3,8,13,2,7,12,1,6,11,4,9,14,5,10,15");

  // kept through a restart, and in the dump
  boot();
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,3,8,13,2,7,12,1,6,11,4,9,14,5,10,15");
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,3,8,13,2,7,12,1,6,11,4,9,14,5,10,15");

  // P 0 goes back to config.h
  send("P 0");
  CHECK_EQ(lastLine(takeLines(), "# map"), "# map,1,6,11,2,7,12,3,8,13,4,9,14,5,10,15");
}

static void testI2cScan() {
  sim = Sim();
  sim.bay[6].sensorOk = false;  // bay 7: row 2 column 2, mux channel 1 bank 2
  boot();
  takeLines();
  send("D");
  std::vector<std::string> lines = takeLines();
  CHECK_EQ(lastLine(lines, "# i2c,mux"), "# i2c,mux,1");
  CHECK_EQ(lastLine(lines, "# i2c,main"), "# i2c,main,68");
  CHECK_EQ(lastLine(lines, "# i2c,ch,0"), "# i2c,ch,0,40,41,44");
  CHECK_EQ(lastLine(lines, "# i2c,ch,1"), "# i2c,ch,1,40,44");
  CHECK_EQ(lastLine(lines, "# i2c,ch,2"), "# i2c,ch,2,40,41,44");
  CHECK_EQ(lastLine(lines, "# i2c,ch,4"), "# i2c,ch,4,40,41,44");
  CHECK_EQ(lastLine(lines, "# i2c,ch,7"), "# i2c,ch,7");
  CHECK_EQ(lastLine(lines, "# i2c,end"), "# i2c,end");
  run(3);
  CHECK_EQ(bar(9), "W.......");  // the scan leaves the sensors readable

  // no mux: only the main bus
  sim = Sim();
  sim.muxOk = false;
  sim.rtcPresent = false;
  boot();
  takeLines();
  send("D");
  lines = takeLines();
  CHECK_EQ(lastLine(lines, "# i2c,mux"), "# i2c,mux,0");
  CHECK_EQ(lastLine(lines, "# i2c,main"), "# i2c,main");
  CHECK(countLines(lines, "# i2c,ch") == 0);
  CHECK_EQ(lastLine(lines, "# i2c,end"), "# i2c,end");
}

static void testHardwareCheck() {
  // power-up runs only the quick clock check, nothing saved for the SD card yet
  sim = Sim();
  boot();
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,SKIPPED");
  CHECK(sim.logRestarts == 0);

  // V runs the full check, shows it on the bars, and saves the SD result
  sim.recordFrames = true;
  send("V");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,OK");
  CHECK(sim.logRestarts == 1 && !sim.logCommand);
  CHECK(sawHardwareLights(0x00FF00, 0x00FF00));
  boot();
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,OK");
  CHECK(sim.logRestarts == 1);
  send("?");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,OK");

  // no TXO wire: the logger still restarts, but nothing comes back
  sim = Sim();
  sim.logWired = false;
  boot();
  sim.recordFrames = true;
  send("V");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,NO REPLY");
  CHECK(sim.logRestarts == 1 && !sim.logCommand);
  CHECK(sawHardwareLights(0x00FF00, 0xFF9600));

  sim = Sim();
  sim.cardOk = false;
  sim.rtcPresent = false;
  boot();
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,NO ANSWER,sd,SKIPPED");
  sim.recordFrames = true;
  send("V");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,NO ANSWER,sd,CARD FAILED");
  CHECK(sawHardwareLights(0xFF0000, 0xFF0000));

  sim = Sim();
  sim.rtcFrozen = true;
  boot();
  send("V");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,STOPPED,sd,OK");

  // a clock that lost its time is fine once the app sets it
  sim = Sim();
  sim.rtcStopped = true;
  boot();
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,LOST TIME,sd,SKIPPED");
  send("T 2026-11-20 10:00:00");
  send("?");
  CHECK_EQ(lastLine(takeLines(), "# hw"), "# hw,clock,OK,sd,SKIPPED");
}

static void testChargeCycle() {
  freshRack();
  run(1);
  takeLines();
  sim.plug(4, 12.2, 3.0);
  run(0.5);
  CHECK_EQ(bar(4), "W.......");  // not debounced yet
  run(1.5);
  CHECK(sweeping(4));  // a dot sweeps the bar until the charger starts

  run(6);
  std::vector<std::string> lines = takeLines();
  CHECK(sawState(lines, 4, "CHARGING"));
  CHECK_EQ(bar(4), "YYYYY...");
  // the top lit pixel of the meter pulses, the ones under it are steady
  uint32_t lo = 0xFFFFFF, hi = 0;
  for (int k = 0; k < 30; k++) {
    run(0.05);
    uint32_t top = sim.pixels[BAY_CHAIN_POS[3] * 8 + (7 - 4)] >> 16;
    lo = top < lo ? top : lo;
    hi = top > hi ? top : hi;
    CHECK(sim.pixels[BAY_CHAIN_POS[3] * 8 + 7] == COL_METER);
  }
  CHECK(lo < 90 && hi > 230);

  run(29 * 60);
  lines = takeLines();
  CHECK(sawState(lines, 4, "TAPER"));
  CHECK(barShows(4, "OOOOOOOO"));
  std::vector<std::string> s = dataLine(lines, 'S', 4);
  CHECK(s.size() == 18);
  if (s.size() == 18) {
    CHECK_EQ(s[1].substr(0, 13), "2026-11-15T09");
    CHECK_EQ(s[5], "4");       // charger 4, row 4
    CHECK_EQ(s[6], "1");       // bank 1, column 1
    CHECK_EQ(s[16], "12.20");  // voltage when it was plugged in
  }

  run(45 * 60);
  lines = takeLines();
  CHECK(sawState(lines, 4, "FULL"));
  CHECK_EQ(bar(4), "GGGGGGGG");

  // rest an hour at full, then pull it
  run(65 * 60);
  takeLines();
  sim.pull(4);
  run(4);
  lines = takeLines();
  std::vector<std::string> e = dataLine(lines, 'E', 4);
  CHECK(e.size() == 18 && e[7] == "EMPTY");
  if (e.size() == 18) {
    double ah = atof(e[11].c_str());
    CHECK(ah > 2.85 && ah < 3.05);
    int chargeMin = atoi(e[12].c_str());
    CHECK(chargeMin >= 55 && chargeMin <= 65);
  }
  std::vector<std::string> x = split(lastLine(lines, "X,"));
  CHECK(x.size() == 11);
  if (x.size() == 11) {
    CHECK_EQ(x[1], "1");
    CHECK(strtoul(x[2].c_str(), nullptr, 10) == sim.rtcNow() - 2 || strtoul(x[2].c_str(), nullptr, 10) == sim.rtcNow() - 1 ||
          strtoul(x[2].c_str(), nullptr, 10) == sim.rtcNow() - 3);
    CHECK_EQ(x[4], "4");
    CHECK_EQ(x[5], "1");
    CHECK_EQ(x[8], "12.20");
    CHECK_EQ(x[9], "13.20");
  }
  CHECK_EQ(bar(4), "W.......");

  // the next battery in that bay starts from zero
  sim.plug(4, 12.5, 1.5);
  run(10);
  e = dataLine(takeLines(), 'E', 4);
  CHECK(e.size() == 18 && atof(e[11].c_str()) < 0.05 && e[16] == "12.50");
}

static void testNotCharging() {
  freshRack();
  run(1);
  sim.bay[1].charger = false;
  sim.plug(2, 12.1, 2.0);
  run(3);
  CHECK(sweeping(2));
  CHECK(sawState(takeLines(), 2, "CHECK"));
  run(CHECK_S - 5);
  CHECK(sweeping(2));  // still giving the charger time
  run(12);
  CHECK_EQ(bar(2), "RRRRRRRR");  // all red: battery in, charger never started
  CHECK(sawState(takeLines(), 2, "IDLE"));
  sim.bay[1].charger = true;
  sim.bay[1].since = 0;
  run(7);
  CHECK(sawState(takeLines(), 2, "CHARGING"));
  CHECK(bar(2)[0] == 'Y');

  // a charged battery turns green once its charger's first push is over
  sim.plug(7, 12.9, 0);
  run(20);
  CHECK_EQ(bar(7), "GGGGGGGG");
}

static void testSlowRampIsNotTaper() {
  // a charger that eases in at low current must not jump the bar to taper
  freshRack();
  run(1);
  sim.plug(5, 12.0, 4.0);
  SimBay &b = sim.bay[4];
  for (int k = 0; k < 2000; k++) {  // hold the sensor at 1.5 A and 12.6 V for 10 s
    sim.advance(5);
    b.v = 12.6;
    b.i = 1.5;
    fwLoop();
  }
  std::vector<std::string> lines = takeLines();
  CHECK(sawState(lines, 5, "CHARGING"));
  CHECK(!sawState(lines, 5, "TAPER"));
  CHECK(bar(5)[0] == 'Y');
}

// A charger flashes near 19 V for a moment after its battery comes out.
// That reads as the battery leaving, never as taper.
static void testRemovalFlash() {
  freshRack();
  sim.plug(1, 12.2, 3.0);
  run(60);
  CHECK(sawState(takeLines(), 1, "CHARGING"));
  sim.pull(1);
  sim.bay[0].flashV = 19.3;
  sim.bay[0].flashFor = 1.0;
  run(0.8);
  CHECK(bar(1).find('O') == std::string::npos);
  run(5);
  std::vector<std::string> lines = takeLines();
  CHECK(!sawState(lines, 1, "TAPER"));
  CHECK(sawState(lines, 1, "EMPTY"));
  CHECK_EQ(bar(1), "W.......");
}

static void testFaults() {
  freshRack();
  sim.plug(9, 12.3, 2.0);
  run(8);
  takeLines();
  sim.bay[8].sensorOk = false;
  run(1);
  CHECK(sawState(takeLines(), 9, "FAULT"));
  CHECK(barShows(9, "M......."));
  CHECK(barShows(9, "........"));
  sim.bay[8].sensorOk = true;
  run(8);
  CHECK(bar(9)[0] == 'Y');

  sim.muxOk = false;
  run(1);
  for (int bay = 1; bay <= 15; bay += 7) CHECK(barShows(bay, "M......."));
  sim.muxOk = true;
  run(8);
  CHECK_EQ(bar(1), "W.......");
}

static void testBarDirection() {
  freshRack();
  sim.plug(1, 12.2, 3.0);  // column 1, data enters at the top
  sim.plug(6, 12.2, 3.0);  // column 2, also data in at the top
  run(8);
  CHECK_EQ(bar(1), "YYYYY...");
  CHECK_EQ(bar(6), "YYYYY...");
  CHECK(sim.pixels[0 * 8 + 7] != 0 && sim.pixels[0 * 8 + 0] == 0);
  CHECK(sim.pixels[9 * 8 + 7] != 0 && sim.pixels[9 * 8 + 0] == 0);
}

static void testCommands() {
  freshRack();
  run(1);
  takeLines();

  send("?");
  CHECK(lastLine(takeLines(), "# fw").find("# fw,2.15.0,boot,1,clock,2026-11-15T09:00:0") == 0);

  send("T 2027-03-01 08:15:30");
  CHECK_EQ(lastLine(takeLines(), "# time"), "# time set,2027-03-01T08:15:30");
  send("T 2027-13-01 08:15:30");
  CHECK_EQ(lastLine(takeLines(), "# time"), "# time error");

  send("A 3 7");
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,7,0,0,0,0,0,0,0,0,0,0,0,0");
  send("A 5 7");  // a battery is only ever in one bay
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,0,0,7,0,0,0,0,0,0,0,0,0,0");
  send("A 16 3");
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,0,0,7,0,0,0,0,0,0,0,0,0,0");
  send("A 15 250");
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,0,0,7,0,0,0,0,0,0,0,0,0,250");
  send("A 5 0");
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,0,0,0,0,0,0,0,0,0,0,0,0,250");

  send("B 120");
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,120,22,6,0");
  CHECK(sim.brightness == 120);
  send("B 0");
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,5,22,6,0");

  send("C 4 6");
  CHECK_EQ(lastLine(takeLines(), "# marks"), "# marks,0,0,0,6,0,0,0,0,0,0,0,0,0,0,0");
  CHECK_EQ(bar(4), "W......B");
  send("C 4 2");
  CHECK_EQ(bar(4), "W......R");
  send("C 4 99");  // no such color
  CHECK_EQ(bar(4), "W......R");
  send("C 0 5");
  for (int bay = 1; bay <= 14; bay++) CHECK_EQ(bar(bay), "W......G");
  CHECK_EQ(bar(15), "RWRWWRWG");  // battery 250 is set to bay 15 and out
  send("C 0 0");
  CHECK_EQ(lastLine(takeLines(), "# marks"), "# marks,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0");
  CHECK_EQ(bar(4), "W.......");

  send("I 3");
  CHECK_EQ(lastLine(takeLines(), "# identify"), "# identify,3");
  CHECK(barShows(3, "WWWWWWWW"));
  CHECK(barShows(3, "........"));
  send("I 0");
  run(0.2);
  CHECK_EQ(bar(3), "W.......");

  send("G");
  std::vector<std::string> lines = takeLines();
  CHECK(countLines(lines, "# bays") == 1 && countLines(lines, "# order") == 1 &&
        countLines(lines, "# marks") == 1 && countLines(lines, "# set") == 1);

  // live lines: all 15 bays every two seconds, and they stop on their own
  send("L");
  run(4.2);
  lines = takeLines();
  CHECK(countLines(lines, "# live on") == 1);
  CHECK(countLines(lines, "L,") >= 30 && countLines(lines, "L,") <= 45);
  run(70);
  takeLines();
  run(10);
  CHECK(countLines(takeLines(), "L,") == 0);

  // junk does no harm
  send("Q 1 2 3");
  send("O 99,0,abc");
  send("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  takeLines();
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# bays"), "# bays,0,0,0,0,0,0,0,0,0,0,0,0,0,0,250");
}

static void testNewBatteryCheck() {
  // a full battery on a dead bank would look green, so it shows red instead
  freshRack();
  run(1);
  sim.bay[7].charger = false;
  sim.plug(8, 12.9, 0);
  run(3);
  CHECK(sweeping(8));
  run(CHECK_S + 10);
  CHECK_EQ(bar(8), "RRRRRRRR");
  run(30);
  CHECK_EQ(bar(8), "RRRRRRRR");
  std::vector<std::string> lines = takeLines();
  CHECK(sawState(lines, 8, "IDLE") && !sawState(lines, 8, "FULL"));

  // the bank comes back, and its first push clears it
  sim.bay[7].charger = true;
  sim.bay[7].since = 0;
  run(25);
  CHECK_EQ(bar(8), "GGGGGGGG");

  // pulled during the check, the bay goes back to empty
  sim.pull(8);
  run(3);
  sim.bay[7].charger = false;
  sim.plug(8, 12.9, 0);
  run(5);
  sim.pull(8);
  run(4);
  CHECK_EQ(bar(8), "W.......");

  // a battery already in when the monitor starts is not checked, since its
  // charger may have finished long before
  sim = Sim();
  sim.bay[7].charger = false;
  sim.plug(8, 12.9, 0);
  boot();
  run(15);
  CHECK_EQ(bar(8), "GGGGGGGG");
}

static void testEscalatingRed() {
  freshRack();
  run(1);
  sim.bay[1].charger = false;
  sim.plug(2, 12.1, 2.0);
  run(CHECK_S + 10);
  CHECK_EQ(bar(2), "RRRRRRRR");
  // solid for the first five minutes
  bool dark = false;
  for (int k = 0; k < 40; k++) {
    run(0.05);
    dark = dark || bar(2) == "........";
  }
  CHECK(!dark);
  run(296);
  CHECK(barShows(2, "........", 2.0));  // then it blinks
  CHECK(barShows(2, "RRRRRRRR", 2.0));
  // fixed: back to normal charging
  sim.bay[1].charger = true;
  sim.bay[1].since = 0;
  run(8);
  CHECK(bar(2)[0] == 'Y');
}

static void testMatchAlert() {
  freshRack();
  sim.plug(4, 12.9, 0);
  run(20);
  takeLines();
  send("M 4 600");
  CHECK_EQ(lastLine(takeLines(), "# alert"), "# alert,4");
  // a white comet climbs over the green
  bool sawWhite = false, sawGreenTop = false;
  for (int k = 0; k < 40; k++) {
    run(0.03);
    std::string b = bar(4);
    sawWhite = sawWhite || b.find('W') != std::string::npos;
    sawGreenTop = sawGreenTop || b == "GGGGGGGG";
  }
  CHECK(sawWhite && sawGreenTop);
  CHECK_EQ(bar(5), "W.......");  // only that bay

  // grabbing the battery ends it
  sim.pull(4);
  run(3);
  CHECK_EQ(lastLine(takeLines(), "# alert"), "# alert,0");
  CHECK_EQ(bar(4), "W.......");

  // it also runs out on its own, and M 0 stops it
  sim.plug(4, 12.9, 0);
  run(15);
  send("M 4 2");
  run(3);
  CHECK_EQ(lastLine(takeLines(), "# alert"), "# alert,0");
  send("M 4 999");
  send("M 0");
  CHECK_EQ(lastLine(takeLines(), "# alert"), "# alert,0");
  CHECK_EQ(bar(4), "GGGGGGGG");
  send("M 99 5");  // no such bay
  CHECK_EQ(lastLine(takeLines(), "# alert"), "# alert,0");
}

static void testWinCelebration() {
  freshRack();
  sim.plug(1, 12.9, 0);
  run(15);
  takeLines();
  unsigned before = sim.shows;
  send("W");
  CHECK_EQ(lastLine(takeLines(), "# win"), "# win");
  CHECK(sim.shows - before >= 120);
  run(0.5);
  CHECK_EQ(bar(1), "GGGGGGGG");  // the rack picks up where it was
}

static void testQuietHours() {
  freshRack();
  sim.plug(1, 12.9, 0);
  run(15);
  send("T 2026-11-15 21:59:50");
  send("Q 22 6");
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,60,22,6,0");
  CHECK(sim.brightness == 60);
  run(12);
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,60,22,6,1");  // the app hears it go quiet
  CHECK(sim.brightness == 10);
  CHECK_EQ(bar(1), "GGGGGGGG");  // dimmer, but still showing

  // identify and alerts wake it while they run
  send("I 1");
  CHECK(sim.brightness == 60);
  send("I 0");
  run(1);
  CHECK(sim.brightness == 10);

  // morning
  send("T 2026-11-16 05:59:55");
  run(10);
  CHECK(sim.brightness == 60);
  send("Q 0 0");
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,60,0,0,0");
  send("Q 25 3");  // no such hour
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,60,0,0,0");

  // the settings survive a power cut
  send("Q 23 5");
  powerCut(5);
  CHECK_EQ(lastLine(takeLines(), "# set"), "# set,60,23,5,0");
}

static void testQuietWhenIdle() {
  freshRack();
  sim.plug(1, 12.9, 0);
  sim.plug(2, 12.2, 1.5);
  run(15);
  // charging keeps it awake
  run(2.5 * 3600);
  CHECK(sim.brightness == 60);
  // three hours after the last change with nothing charging, it dims
  run(3.2 * 3600);
  CHECK(sim.brightness == 10);
  // the app polling does not wake it, a battery being pulled does
  send("L");
  send("?");
  CHECK(sim.brightness == 10);
  sim.pull(1);
  run(4);
  CHECK(sim.brightness == 60);
}

static void testResistance() {
  freshRack();
  sim.bay[3].ir = 0.020;
  sim.bay[6].ir = 0.035;
  sim.plug(4, 12.2, 3.0);
  sim.plug(7, 12.2, 3.0);
  sim.plug(9, 12.9, 0);  // already full, nothing to measure
  send("L");
  run(10);
  std::vector<std::string> lines = takeLines();
  int ir4 = atoi(field(lines, 'L', 4, 17).c_str());
  int ir7 = atoi(field(lines, 'L', 7, 17).c_str());
  CHECK(ir4 >= 19 && ir4 <= 21);
  CHECK(ir7 >= 34 && ir7 <= 36);
  CHECK_EQ(field(lines, 'L', 9, 17), "0");

  // it survives a short outage and lands in the session record
  run(10 * 60);
  powerCut(30);
  send("L");
  run(5);
  CHECK(atoi(field(takeLines(), 'L', 4, 17).c_str()) == ir4);
  run(70 * 60);
  sim.pull(4);
  run(4);
  std::vector<std::string> x = split(lastLine(takeLines(), "X,"));
  CHECK(x.size() == 11 && atoi(x[10].c_str()) == ir4);
}

static void testCartBackups() {
  freshRack();
  send("A 1 11");
  send("A 2 12");
  send("A 3 13");
  sim.plug(1, 12.9, 0);
  sim.plug(2, 12.9, 0);
  sim.plug(3, 12.2, 2.0);
  run(20);
  takeLines();

  send("K 12 13");
  CHECK_EQ(lastLine(takeLines(), "# backups"), "# backups,12,13");
  CHECK_EQ(bar(2), "GGGGGGGW");      // steady white on top
  CHECK(bar(3)[0] == 'Y' && bar(3)[7] == 'W');  // charging backups show it too
  CHECK_EQ(bar(1), "GGGGGGGG");      // not a backup, whole bar
  for (int k = 0; k < 20; k++) {     // steady, not blinking
    run(0.05);
    CHECK(bar(2)[7] == 'W');
  }

  // a backup is never picked as next, even if it is in the order
  send("O 2,1");
  send("F 1");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,2,1");

  // a manual mark wins over the backup light
  send("C 2 2");
  CHECK_EQ(bar(2), "GGGGGGGR");
  send("C 2 0");

  // pulled to the cart, its bay shows its pattern and no backup light
  sim.pull(2);
  run(4);
  CHECK_EQ(bar(2), "RWWRRRR.");

  // the light follows the battery to another bay
  send("A 5 12");
  sim.plug(5, 12.9, 0);
  run(20);
  CHECK_EQ(bar(5), "GGGGGGGW");

  // kept through a power cut, shown by G, cleared by K 0 0
  powerCut(5);
  std::vector<std::string> lines = takeLines();
  CHECK_EQ(lastLine(lines, "# backups"), "# backups,12,13");
  run(15);
  CHECK_EQ(bar(5), "GGGGGGGW");
  send("K 0 0");
  CHECK_EQ(lastLine(takeLines(), "# backups"), "# backups,0,0");
  CHECK_EQ(bar(5), "GGGGGGGG");
  send("K 300 1");  // no such battery
  CHECK_EQ(lastLine(takeLines(), "# backups"), "# backups,0,0");
}

static void testSerialHoldsFrames() {
  freshRack();
  run(1);
  // no LED update while a command is on its way in
  sim.in.push_back('\n');
  run(0.01);
  unsigned before = sim.shows;
  run(0.06);
  CHECK(sim.shows == before);
  for (char c : std::string("I 2")) sim.in.push_back(c);
  run(0.1);
  CHECK(sim.shows == before);
  sim.in.push_back('\n');
  run(0.3);
  CHECK(sim.shows > before);
  CHECK_EQ(lastLine(takeLines(), "# identify"), "# identify,2");

  // half a command that never finishes does not freeze the bars
  for (char c : std::string("I 9")) sim.in.push_back(c);
  run(0.5);
  before = sim.shows;
  run(0.5);
  CHECK(sim.shows > before);
}

static void testMatchOrder() {
  freshRack();
  for (int bay = 1; bay <= 3; bay++) sim.plug(bay, 12.9, 0);
  run(20);
  takeLines();

  send("O 2,3,1");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,0,2,2,3,1");
  CHECK_EQ(bar(2), "GGGGGGGG");  // lights stay off until the order is switched on

  send("F 1");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,2,2,3,1");
  CHECK_EQ(bar(2), "GGGGGGGB");  // light blue on top: use this one next
  CHECK_EQ(bar(3), "GGGGGGG.");  // waiting its turn
  CHECK_EQ(bar(1), "GGGGGGG.");
  CHECK_EQ(bar(5), "W.......");  // not in the order, keeps the whole bar

  send("L");
  run(3);
  std::vector<std::string> lines = takeLines();
  CHECK_EQ(field(lines, 'L', 2, 15), "N");
  CHECK_EQ(field(lines, 'L', 3, 15), "Q");
  CHECK_EQ(field(lines, 'L', 5, 15), "-");

  // pulling the battery moves the light on at once, and the log hears it
  sim.pull(2);
  run(3);
  lines = takeLines();
  CHECK_EQ(lastLine(lines, "# order"), "# order,1,3,2,3,1");
  CHECK_EQ(bar(3), "GGGGGGGB");
  CHECK_EQ(bar(2), "W.......");

  // it only counts as used after a minute out of the rack
  run(50);
  CHECK_EQ(lastLine(takeLines(), "# order"), "");
  run(10);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,3,2u,3,1");

  // it comes back drained: purple used light over a seven pixel meter
  sim.plug(2, 12.1, 2.5);
  send("L");
  run(10);
  std::string b2 = bar(2);
  CHECK(b2[0] == 'Y' && b2[7] == 'P');
  lines = takeLines();
  CHECK_EQ(field(lines, 'L', 2, 15), "U");

  // taking a battery out of turn uses it too
  sim.pull(1);
  run(62);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,3,2u,3,1u");

  // the app can put things back
  send("O 2u,3,1");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,3,2u,3,1");

  // with the order switched off, pulling a battery marks nothing
  send("F 0");
  sim.pull(3);
  run(62);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,0,0,2u,3,1");
  CHECK(bar(2)[7] == '.');  // no mark pixel
  CHECK(bar(2)[0] == 'Y');

  // recycle: a used battery rejoins the back of the line when it is full again
  sim.plug(3, 12.9, 0);
  run(15);
  send("F 3");
  takeLines();
  run(70 * 60);
  lines = takeLines();
  CHECK(sawState(lines, 2, "FULL"));
  CHECK_EQ(lastLine(lines, "# order"), "# order,3,3,3,1,2");
  CHECK_EQ(bar(3), "GGGGGGGB");
  CHECK_EQ(bar(2), "GGGGGGG.");

  send("O");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,3,0");
  CHECK_EQ(bar(3), "GGGGGGGG");  // out of the order, back to the whole bar
}

static void testUsedGrace() {
  freshRack();
  sim.plug(1, 12.9, 0);
  sim.plug(2, 12.9, 0);
  run(15);
  send("O 1,2");
  send("F 1");
  takeLines();

  // a quick reseat does not use the battery
  sim.pull(1);
  run(30);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,2,1,2");  // light moved to bay 2
  sim.plug(1, 12.9, 0);
  run(15);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,1,2");  // and came back
  run(120);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,1,2");
  CHECK_EQ(bar(1), "GGGGGGGB");

  // a sensor that drops out and comes back to an empty bay uses nothing
  sim.bay[1].sensorOk = false;
  run(2);
  sim.bay[1].present = false;
  sim.bay[1].sensorOk = true;
  run(90);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,1,2");

  // marking a pulled battery unused in the app sticks
  sim.pull(1);
  run(65);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,0,1u,2");
  send("O 1,2");
  run(120);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,0,1,2");
}

static void testSkipToFull() {
  freshRack();
  sim.plug(1, 12.2, 3.0);  // charging
  sim.plug(2, 12.9, 0);    // full
  sim.plug(3, 12.1, 3.0);  // charging
  run(20);
  send("O 1,2,3");
  send("F 1");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,1,2,3");  // strict: first in line
  CHECK(bar(1)[7] == 'B');

  send("F 5");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,5,2,1,2,3");  // skip: first full one
  CHECK(bar(2)[7] == 'B' && bar(1)[7] == '.');

  // with nothing full, it falls back to the first in line
  sim.pull(2);
  run(65);
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,5,1,1,2u,3");

  // once bay 1 is full it is both first and full
  run(80 * 60);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,5,1,1,2u,3");
  CHECK_EQ(bar(1), "GGGGGGGB");

  send("F 9");  // unknown bits are dropped
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,1,2u,3");
}

static void testSettingsSurviveReboot() {
  freshRack();
  for (int bay = 1; bay <= 3; bay++) sim.plug(bay, 12.9, 0);
  run(15);
  send("A 1 11");
  send("A 2 12");
  send("O 2,1,3");
  send("F 1");
  send("C 9 8");
  send("B 200");
  sim.pull(2);
  run(62);

  powerCut(3600);
  std::vector<std::string> lines = takeLines();
  CHECK(lastLine(lines, "# fw").find(",boot,2,") != std::string::npos);
  CHECK_EQ(lastLine(lines, "# bays"), "# bays,11,12,0,0,0,0,0,0,0,0,0,0,0,0,0");
  CHECK_EQ(lastLine(lines, "# order").substr(0, 10), "# order,1,");
  CHECK_EQ(lastLine(lines, "# marks"), "# marks,0,0,0,0,0,0,0,0,8,0,0,0,0,0,0");
  CHECK_EQ(lastLine(lines, "# set"), "# set,200,22,6,0");
  CHECK(sim.brightness == 200);
  run(15);
  send("G");
  CHECK_EQ(lastLine(takeLines(), "# order"), "# order,1,1,2u,1,3");
  CHECK_EQ(bar(1), "GGGGGGGB");
  // live output does not carry over a reboot
  run(5);
  takeLines();
  run(5);
  CHECK(countLines(takeLines(), "L,") == 0);
}

static void testPowerLossKeepsCounts() {
  freshRack();
  sim.plug(8, 12.2, 4.0);
  run(12 * 60);
  takeLines();

  powerCut(60);
  run(8);
  std::vector<std::string> lines = takeLines();
  CHECK(lastLine(lines, "# resumed").find("# resumed counts after outage of s,") == 0);
  std::vector<std::string> e = dataLine(lines, 'E', 8);
  CHECK(e.size() == 18);
  if (e.size() == 18) {
    double ah = atof(e[11].c_str());
    CHECK(ah > 0.55 && ah < 1.05);  // 12 min at 5 A is 1.0 Ah, the last save is under 5 min old
    CHECK(atoi(e[12].c_str()) >= 7);
    CHECK_EQ(e[16], "12.20");
  }

  // a long outage starts the count over
  run(60);
  powerCut(20 * 60);
  run(8);
  lines = takeLines();
  CHECK(lastLine(lines, "# resumed").empty());
  e = dataLine(lines, 'E', 8);
  CHECK(e.size() == 18 && atof(e[11].c_str()) < 0.05);

  // a bay that emptied during a short outage does not inherit anything
  run(6 * 60);
  sim.pull(8);
  powerCut(30);
  sim.plug(8, 12.4, 1.0);
  run(8);
  e = dataLine(takeLines(), 'E', 8);
  CHECK(e.size() == 18 && atof(e[11].c_str()) < 0.05);
}

static void testFullTimerSurvivesBlip() {
  freshRack();
  sim.plug(3, 12.9, 0);
  run(40 * 60);
  takeLines();
  powerCut(20);
  run(15);
  std::vector<std::string> e = dataLine(takeLines(), 'E', 3);
  CHECK(e.size() == 18 && e[7] == "FULL");
  if (e.size() == 18) CHECK(atoi(e[13].c_str()) >= 39);  // minutes at full carried over
  // and the amp-hour count of a battery that finished long ago is kept too
  freshRack();
  sim.plug(3, 12.2, 2.0);
  run(120 * 60);
  takeLines();
  powerCut(20);
  run(15);
  e = dataLine(takeLines(), 'E', 3);
  CHECK(e.size() == 18 && atof(e[11].c_str()) > 1.8 && atoi(e[12].c_str()) > 40);
}

static void testNoClock() {
  sim = Sim();
  sim.rtcStopped = true;
  boot();
  std::vector<std::string> lines = takeLines();
  CHECK(lastLine(lines, "# fw").find("clock,NOT SET") != std::string::npos);
  sim.plug(1, 12.2, 2.0);
  run(13 * 60);
  lines = takeLines();
  std::vector<std::string> s = dataLine(lines, 'S', 1);
  CHECK(s.size() == 18);
  if (s.size() == 18) {
    CHECK_EQ(s[1], "");  // blank timestamp
    CHECK(atof(s[11].c_str()) > 0.9);
  }
  send("T 2026-11-15 10:00:00");
  CHECK_EQ(lastLine(takeLines(), "# time"), "# time set,2026-11-15T10:00:00");
  run(31);
  s = dataLine(takeLines(), 'S', 1);
  CHECK(s.size() == 18 && s[1].find("2026-11-15T10:00") == 0);
}

static void testSessions() {
  freshRack();
  send("A 6 42");
  for (int k = 0; k < 25; k++) {
    sim.plug(6, 12.9, 0);
    run(20);
    sim.pull(6);
    run(3);
  }
  std::vector<std::string> lines = takeLines();
  CHECK(countLines(lines, "X,") == 25);
  CHECK(lastLine(lines, "X,").find("X,25,") == 0);
  CHECK(split(lastLine(lines, "X,"))[3] == "42");

  // a battery that was only plugged in for a moment is not a session
  sim.plug(6, 12.2, 2.0);
  run(20);
  sim.pull(6);
  run(3);
  CHECK(countLines(takeLines(), "X,") == 0);

  powerCut(120);
  takeLines();
  send("?");
  CHECK(lastLine(takeLines(), "# fw").find(",sess,25") != std::string::npos);

  send("H 0");
  run(1);
  lines = takeLines();
  CHECK(countLines(lines, "X,") == 20);  // the newest twenty are kept
  CHECK(lines.size() >= 21 && lines[0].find("X,6,") == 0);
  CHECK_EQ(lastLine(lines, "# sessions"), "# sessions,25");

  send("H 23");
  run(1);
  lines = takeLines();
  CHECK(countLines(lines, "X,") == 2);
  CHECK(lastLine(lines, "X,").find("X,25,") == 0);

  send("H 25");
  run(1);
  lines = takeLines();
  CHECK(countLines(lines, "X,") == 0);
  CHECK_EQ(lastLine(lines, "# sessions"), "# sessions,25");

  // numbering carries on after the reboot
  sim.plug(6, 12.9, 0);
  run(20);
  sim.pull(6);
  run(3);
  CHECK(lastLine(takeLines(), "X,").find("X,26,") == 0);
}

// Cut power after every single EEPROM byte write of a save. Whatever boots
// next must see either the old state or the new one, never a mix.
static void tornWrites(const char *what, std::function<void()> change,
                       std::function<std::string()> read, const std::vector<std::string> &oldWant,
                       const std::string &newWant) {
  uint8_t before[1024];
  memcpy(before, sim.eeprom, sizeof(before));
  Sim saved = sim;
  sim.eeWrites.clear();
  change();
  std::vector<std::pair<int, uint8_t>> writes = sim.eeWrites;
  CHECK(!writes.empty());
  CHECK_EQ(read(), newWant);

  int sawOld = 0, sawNew = 0;
  for (size_t cut = 0; cut <= writes.size(); cut++) {
    sim = saved;
    memcpy(sim.eeprom, before, sizeof(before));
    for (size_t k = 0; k < cut; k++) sim.eeprom[writes[k].first] = writes[k].second;
    boot();
    std::string got = read();
    if (got == newWant) sawNew++;
    else if (got == oldWant[0] || got == oldWant.back()) sawOld++;
    else {
      failures++;
      printf("  FAIL %s torn after %zu of %zu writes: got \"%s\"\n", what, cut, writes.size(), got.c_str());
    }
    checks++;
  }
  CHECK(sawOld > 0 && sawNew > 0);
  printf("  %s: %zu byte writes, %d cuts kept the old state, %d had the new one\n", what, writes.size(), sawOld, sawNew);
}

static void testTornConfigWrite() {
  freshRack();
  send("A 3 7");
  send("O 3,4,5");
  send("B 99");
  auto read = [] {
    takeLines();
    send("G");
    std::vector<std::string> lines = takeLines();
    return lastLine(lines, "# bays") + " " + lastLine(lines, "# order") + " " + lastLine(lines, "# set");
  };
  std::string oldWant = read();
  tornWrites("config", [] { send("O 5,4,3,1u"); }, read, {oldWant},
             "# bays,0,0,7,0,0,0,0,0,0,0,0,0,0,0,0 # order,0,0,5,4,3,1u # set,99,22,6,0");
}

static void testTornSessionWrite() {
  freshRack();
  for (int k = 0; k < 22; k++) {  // wrap the ring so the new record overwrites an old one
    sim.plug(6, 12.9, 0);
    run(20);
    sim.pull(6);
    run(3);
  }
  auto read = [] {
    takeLines();
    send("H 0");
    run(1);
    std::vector<std::string> lines = takeLines();
    // every record that plays back must be whole
    for (const std::string &l : lines) {
      if (l[0] != 'X') continue;
      std::vector<std::string> f = split(l);
      if (f.size() != 11 || f[4] != "6" || f[5] != "1") return std::string("corrupt record: ") + l;
    }
    return std::to_string(countLines(lines, "X,")) + " records, " + lastLine(lines, "# sessions");
  };
  tornWrites("session", [] {
    sim.plug(6, 12.9, 0);
    run(20);
    sim.pull(6);
    run(3);
  }, read, {"20 records, # sessions,22", "19 records, # sessions,22"}, "20 records, # sessions,23");
  // 19 is the moment the oldest record is erased to make room
}

static void testTornCheckpointWrite() {
  freshRack();
  sim.plug(8, 12.2, 4.0);
  run(6 * 60);
  // the next periodic save lands in the following five minutes
  auto read = [] {
    run(8);
    std::vector<std::string> lines = takeLines();
    std::vector<std::string> e = dataLine(lines, 'E', 8);
    if (e.size() != 18 || lastLine(lines, "# resumed").empty()) return std::string("not resumed");
    double ah = atof(e[11].c_str());
    // 6 min is 0.5 Ah and 11 min is 0.9 Ah, anything else is a mangled save
    return std::string(ah > 0.35 && ah < 0.55 ? "older save" : ah > 0.75 && ah < 0.95 ? "newer save" : "bad count " + e[11]);
  };
  Sim saved = sim;
  uint8_t before[1024];
  memcpy(before, sim.eeprom, sizeof(before));
  sim.eeWrites.clear();
  run(5 * 60);
  std::vector<std::pair<int, uint8_t>> writes = sim.eeWrites;
  Sim after = sim;
  CHECK(writes.size() > 4);
  int sawOld = 0, sawNew = 0;
  for (size_t cut = 0; cut <= writes.size(); cut++) {
    sim = after;  // same moment in time, different amount of the save on the chip
    memcpy(sim.eeprom, before, sizeof(before));
    for (size_t k = 0; k < cut; k++) sim.eeprom[writes[k].first] = writes[k].second;
    powerCut(5);
    std::string got = read();
    checks++;
    if (got == "older save") sawOld++;
    else if (got == "newer save") sawNew++;
    else {
      failures++;
      printf("  FAIL checkpoint torn after %zu of %zu writes: %s\n", cut, writes.size(), got.c_str());
    }
  }
  CHECK(sawOld > 0 && sawNew > 0);
  printf("  checkpoint: %zu byte writes, %d cuts fell back to the older save, %d used the newer one\n", writes.size(), sawOld, sawNew);
  (void)saved;
}

// Prints what the monitor sends during a short busy stretch. The desktop
// app's tests read this to prove both sides agree on the format.
static void transcript() {
  freshRack();
  send("?");
  send("A 1 11");
  send("A 2 12");
  send("A 3 13");
  sim.plug(1, 12.9, 0);
  sim.plug(2, 12.2, 2.0);
  sim.bay[2].charger = false;
  sim.plug(3, 12.1, 2.0);
  run(15);
  send("O 1,2,3");
  send("F 1");
  send("C 5 6");
  send("B 80");
  send("L");
  run(31 * 60);
  sim.pull(1);
  run(40 * 60);
  sim.pull(2);
  run(5);
  send("I 4");
  send("T 2026-11-15 12:00:00");
  send("G");
  send("H 0");
  run(2);
  powerCut(30);
  run(5);
  fputs(sim.out.c_str(), stdout);
}

int main(int argc, char **argv) {
  fwPath = argc > 1 ? argv[1] : "./fw.so";
  if (argc > 2 && std::string(argv[2]) == "--transcript") {
    transcript();
    return 0;
  }
  struct { const char *name; void (*fn)(); } tests[] = {
    {"empty rack", testEmptyRack},
    {"startup animation", testStartupAnimation},
    {"charge cycle", testChargeCycle},
    {"not charging and already full", testNotCharging},
    {"new battery waits for current", testNewBatteryCheck},
    {"slow ramp is not taper", testSlowRampIsNotTaper},
    {"sensor faults", testFaults},
    {"clock and SD check", testHardwareCheck},
    {"I2C scan", testI2cScan},
    {"sensor to bay map", testSensorMap},
    {"stuck I2C bus", testBusClear},
    {"battery patterns on empty bays", testBatteryPattern},
    {"pod that jams the bus", testJammingPod},
    {"read glitches", testGlitches},
    {"charger flash on removal", testRemovalFlash},
    {"bar direction", testBarDirection},
    {"commands", testCommands},
    {"serial holds LED frames", testSerialHoldsFrames},
    {"match order", testMatchOrder},
    {"used grace period", testUsedGrace},
    {"skip to a full battery", testSkipToFull},
    {"escalating red", testEscalatingRed},
    {"match alert", testMatchAlert},
    {"win celebration", testWinCelebration},
    {"quiet hours", testQuietHours},
    {"quiet when idle", testQuietWhenIdle},
    {"resistance at charge start", testResistance},
    {"cart backups", testCartBackups},
    {"settings survive reboot", testSettingsSurviveReboot},
    {"power loss keeps counts", testPowerLossKeepsCounts},
    {"full timer survives a blip", testFullTimerSurvivesBlip},
    {"no clock", testNoClock},
    {"sessions", testSessions},
    {"torn config write", testTornConfigWrite},
    {"torn session write", testTornSessionWrite},
    {"torn checkpoint write", testTornCheckpointWrite},
  };
  for (auto &t : tests) {
    int before = failures;
    printf("%s\n", t.name);
    t.fn();
    if (failures == before) printf("  ok\n");
  }
  printf("\n%d checks, %d failed\n", checks, failures);
  return failures ? 1 : 0;
}
