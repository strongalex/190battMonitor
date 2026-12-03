// Runs the hardware check sketch (firmware/hw_check) against the simulated
// rack: the supply verdict, the sensor and clock report, the lights, and that
// it never writes anything. Built and run by ./run.sh
#include <dlfcn.h>
#include <stdio.h>
#include <string>
#include <vector>
#include "sim.h"
#include "../hw_check/config.h"

static const char *path;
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

static bool has(const std::string &text) { return sim.out.find(text) != std::string::npos; }

// A fresh rack and a fresh load of the sketch, so every global starts over.
static void fresh() {
  sim = Sim();
  if (fw) dlclose(fw);
  fw = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!fw) {
    printf("cannot load the check sketch: %s\n", dlerror());
    exit(2);
  }
  fwSetup = (void (*)())dlsym(fw, "_Z5setupv");
  fwLoop = (void (*)())dlsym(fw, "_Z4loopv");
}

static void boot() {
  sim.bootMs = sim.wallMs;
  fwSetup();
}

// Run the loop for a while, a few milliseconds at a time.
static void run(uint32_t ms) {
  for (uint32_t t = 0; t < ms; t += 5) {
    fwLoop();
    sim.advance(5);
  }
}

// Color of a bay's light at a level, 0 = bottom, as the sketch asked for it.
static uint32_t px(const uint32_t *frame, int bay, int level) {
  int idx = BAY_DIN_TOP[bay - 1] ? (PIX_PER_BAR - 1 - level) : level;
  return frame[BAY_CHAIN_POS[bay - 1] * PIX_PER_BAR + idx];
}

// The status frame with the top lights on (the heartbeat blinks them).
static const uint32_t *statusOn() {
  for (int k = 0; k < 400; k++) {
    fwLoop();
    sim.advance(5);
    if (sim.led13) return sim.pixels;
  }
  return sim.pixels;
}

static void testAllGood() {
  fresh();
  sim.vccMv = 5020;
  sim.plug(1, 12.8, 0);
  sim.plug(9, 12.4, 0);
  boot();
  CHECK(has("external supply"));
  CHECK(has("15 of 15 sensors answering"));
  CHECK(has("mux ok at 0x70"));
  CHECK(has("clock 2026-11-15 09:00:"));
  CHECK(has("bay 1 13.20 V"));    // the simulated charger holds a full battery at 13.2 V
  CHECK(has("bay 2 0.01 V 0.00 A (no battery)"));
  CHECK(has("checking it ticks in the next report"));
  CHECK(has("sd card ready"));
  CHECK(has("ALL GOOD"));
  CHECK(sim.logRestarts == 1 && !sim.logCommand);
  sim.out.clear();
  run(5200);                      // the next report has two clock readings
  CHECK(has(", ticking"));
  CHECK(has("ALL GOOD"));
  const uint32_t *f = statusOn();
  CHECK(px(f, 1, 7) == 0x00FF00);  // power, green
  CHECK(px(f, 15, 7) == 0x00FF00);
  CHECK(px(f, 1, 6) == 0x00FF00);  // clock
  CHECK(px(f, 15, 6) == 0x00FF00);
  CHECK(px(f, 1, 5) == 0x00FF00);  // SD card
  CHECK(px(f, 15, 5) == 0x00FF00);
  CHECK(px(f, 1, 0) == 0x00FF00);  // sensor with a battery
  CHECK(px(f, 9, 0) == 0x00FF00);
  CHECK(px(f, 2, 0) == 0x002800);  // sensor, no battery
  CHECK(px(f, 1, 3) == 0);         // nothing else lit
}

static void testPowerVerdicts() {
  fresh();
  sim.vccMv = 4620;  // USB through the Nano's diode
  boot();
  CHECK(has("looks like USB only"));
  CHECK(has("SEE ABOVE"));
  CHECK(px(statusOn(), 4, 7) == 0xFF9600);

  fresh();
  sim.vccMv = 4300;
  boot();
  CHECK(has("TOO LOW"));
  CHECK(px(statusOn(), 4, 7) == 0xFF0000);

  fresh();
  sim.vccMv = 5050;
  boot();
  sim.vccMv = 4700;  // the supply sags
  sim.out.clear();
  run(5200);
  CHECK(has("dipped by more than 0.25 V"));
  CHECK(has("lowest 4.71"));        // 4.70 V, as the converter rounds it
  CHECK(has("highest 5.05"));
}

static void testMissingParts() {
  fresh();
  sim.muxOk = false;
  boot();
  CHECK(has("mux NOT ANSWERING at 0x70"));
  CHECK(has("0 of 15 sensors answering"));
  CHECK(px(statusOn(), 6, 0) == 0xFF00FF);

  fresh();
  sim.bay[6].sensorOk = false;   // bay 7: charger 2, bank 2
  sim.bay[13].sensorOk = false;  // bay 14: charger 4, bank 3
  boot();
  CHECK(has("charger 2:  bay 2 "));
  CHECK(has("bay 7 MISSING (0x41)"));
  CHECK(has("bay 14 MISSING (0x44)"));
  CHECK(has("13 of 15 sensors answering"));
  const uint32_t *f = statusOn();
  CHECK(px(f, 7, 0) == 0xFF0000);
  CHECK(px(f, 8, 0) == 0x002800);

  fresh();
  sim.rtcPresent = false;
  boot();
  CHECK(has("clock NOT ANSWERING at 0x68"));
  CHECK(px(statusOn(), 3, 6) == 0xFF0000);

  fresh();
  sim.rtcFrozen = true;
  boot();
  sim.out.clear();
  run(5200);
  CHECK(has("NOT TICKING"));
  CHECK(has("SEE ABOVE"));

  fresh();
  sim.rtcStopped = true;
  boot();
  sim.out.clear();
  run(5200);
  CHECK(has("lost time at some point"));
  CHECK(!has("ALL GOOD"));
  CHECK(px(statusOn(), 3, 6) == 0xFF9600);
}

static void testSd() {
  fresh();
  sim.logWired = false;  // no TXO wire, so nothing comes back
  boot();
  CHECK(has("sd no reply. Wire OpenLog TXO to D4"));
  CHECK(sim.logRestarts == 1 && !sim.logCommand);  // restarted anyway
  CHECK(px(statusOn(), 2, 5) == 0xFF9600);
  sim.out.clear();
  run(5200);
  CHECK(has("ALL GOOD"));         // no reply is not a failure

  fresh();
  sim.cardOk = false;
  boot();
  CHECK(has("sd CARD FAILED"));
  CHECK(has("SEE ABOVE"));
  CHECK(px(statusOn(), 2, 5) == 0xFF0000);

  fresh();
  sim.logPresent = false;
  boot();
  CHECK(has("sd no reply"));

  // s checks again, then reports
  fresh();
  boot();
  sim.cardOk = false;
  sim.out.clear();
  sim.in.push_back('s');
  sim.in.push_back('\n');
  run(10);
  CHECK(sim.logRestarts == 2 && !sim.logCommand);
  CHECK(has("sd CARD FAILED"));
  CHECK(!has("check lights"));
}

static void testLightTest() {
  fresh();
  sim.recordFrames = true;
  boot();
  CHECK(sim.brightness <= 25);
  // bays 1 to 15 in order, each fully white and alone
  CHECK(sim.frames.size() >= 19);
  for (int bay = 1; bay <= 15 && bay <= (int)sim.frames.size(); bay++) {
    const uint32_t *f = sim.frames[bay].data();  // frame 0 is the blank start
    int lit = 0;
    for (int b = 1; b <= 15; b++)
      for (int l = 0; l < PIX_PER_BAR; l++)
        if (px(f, b, l)) lit++;
    CHECK(lit == PIX_PER_BAR);
    for (int l = 0; l < PIX_PER_BAR; l++) CHECK(px(f, bay, l) == 0xFFFFFF);
  }
  // then the whole chain red, green and blue
  const uint32_t want[3] = {0xFF0000, 0x00FF00, 0x0000FF};
  for (int c = 0; c < 3; c++) {
    const std::vector<uint32_t> &f = sim.frames[16 + c];
    bool all = true;
    for (uint32_t p : f) all = all && p == want[c];
    CHECK(all);
  }
  // any character sent runs it again
  size_t before = sim.frames.size();
  sim.in.push_back('t');
  run(10);
  CHECK(sim.frames.size() >= before + 19);
  CHECK(has("check lights: bays 1 to 15 in order"));
}

static void testReadsOnly() {
  fresh();
  sim.plug(3, 12.6, 0);
  int64_t baseBefore = sim.rtcBase;
  boot();
  run(30000);
  CHECK(sim.eeWrites.empty());     // the monitor's saved settings are untouched
  CHECK(sim.rtcBase == baseBefore && sim.rtcSetMs == 0);  // the clock was never set
  CHECK(!sim.rtcStopped);
  // every line is a comment, so the app and log imports ignore it
  size_t at = 0;
  bool allComments = true;
  while (at < sim.out.size()) {
    size_t end = sim.out.find('\n', at);
    if (end == std::string::npos) end = sim.out.size();
    std::string line = sim.out.substr(at, end - at);
    if (!line.empty() && line != "\r" && line.rfind("# check", 0) != 0) allComments = false;
    at = end + 1;
  }
  CHECK(allComments);
}

int main(int argc, char **argv) {
  path = argc > 1 ? argv[1] : "./hw_check.so";
  struct { const char *name; void (*fn)(); } tests[] = {
    {"hardware check: all good", testAllGood},
    {"hardware check: power verdicts", testPowerVerdicts},
    {"hardware check: missing parts", testMissingParts},
    {"hardware check: light test", testLightTest},
    {"hardware check: SD logger", testSd},
    {"hardware check: reads only", testReadsOnly},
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
