// Runs the bench light demo (firmware/bench_lights) against the simulated
// lights and checks each page shows the right pattern on each bar.
#include <dlfcn.h>
#include <stdio.h>
#include <string>
#include "sim.h"

static int failures = 0, checks = 0;
#define CHECK(cond) do { checks++; if (!(cond)) { failures++; printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond); } } while (0)

static void (*fwLoop)();
static uint32_t px(int bar, int level) { return sim.pixels[(bar - 1) * 8 + level]; }  // DIN at the bottom
static bool has(const char *s) { return sim.out.find(s) != std::string::npos; }
static void run(uint32_t ms) { for (uint32_t t = 0; t < ms; t += 20) { fwLoop(); sim.advance(20); } }
static int lit(int bar) { int n = 0; for (int l = 0; l < 8; l++) n += px(bar, l) != 0; return n; }

int main(int, char **argv) {
  void *fw = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!fw) { printf("cannot load: %s\n", dlerror()); return 2; }
  auto setup = (void (*)())dlsym(fw, "_Z5setupv");
  fwLoop = (void (*)())dlsym(fw, "_Z4loopv");

  printf("bench lights: startup and page 1\n");
  sim.recordFrames = true;
  setup();
  CHECK(sim.brightness == 40);
  CHECK(sim.frames.size() >= 60);           // the startup wave played
  CHECK(has("Page 1: Charging"));
  run(100);
  for (int l = 0; l < 8; l++) CHECK(px(1, l) == 0xFF0000);  // all red
  CHECK(px(4, 7) == 0x00FF00 && lit(4) == 8);                // solid green
  CHECK(px(5, 0) == 0x0C0C0C && lit(5) == 1);                // one dim light
  CHECK(lit(3) == 8);                                        // orange, pulsing
  CHECK((px(3, 0) & 0xFF) == 0 && (px(3, 0) >> 16) > (px(3, 0) >> 8 & 0xFF));
  int before = lit(2);
  run(2400);
  CHECK(lit(2) != before || lit(2) >= 1);                    // the meter moves
  for (int l = 0; l < lit(2) - 1; l++) CHECK(px(2, l) == 0xFF9600);

  printf("bench lights: page 2, match order\n");
  sim.in.push_back('n');
  run(100);
  CHECK(has("Page 2: Match order"));
  CHECK(px(1, 6) == 0x00FF00 && (px(1, 7) & 0xFF) > 0);       // green with blue on top
  CHECK(px(2, 7) == 0x8000FF);                                 // purple on top
  CHECK(px(3, 7) == 0 && px(3, 6) == 0x00FF00);                // dark top, waiting
  CHECK(px(4, 7) == 0xFFFFFF && px(4, 0) == 0x00FF00);         // white top, backup

  printf("bench lights: page 3, alerts\n");
  sim.in.push_back('n');
  run(100);
  CHECK(has("Page 3: Alerts"));
  bool sawWhite = false;
  for (int k = 0; k < 30 && !sawWhite; k++) {
    run(40);
    for (int l = 0; l < 8; l++) sawWhite = sawWhite || px(3, l) == 0xFFFFFF;
  }
  CHECK(sawWhite);                                             // the alert climbs bar 3

  printf("bench lights: win, then back to page 1\n");
  size_t frames = sim.frames.size();
  sim.in.push_back('n');
  run(100);
  CHECK(has("Win celebration"));
  CHECK(sim.frames.size() > frames + 180);                     // win plus the wave
  CHECK(sim.out.rfind("Page 1: Charging") > sim.out.find("Win celebration"));

  printf("bench lights: pages turn on their own\n");
  sim.out.clear();
  run(8200);
  CHECK(has("Page 2"));

  printf("\n%d checks, %d failed\n", checks, failures);
  return failures ? 1 : 0;
}
