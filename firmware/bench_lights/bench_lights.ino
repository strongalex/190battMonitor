// Bench light demo for Gompei Power: a Nano with just 5 lightbars.
//
// Shows every pattern the real monitor uses, on 5 bars, so the Nano and the
// bars can be tested on a bench before the sensors and chargers are wired.
// Nothing else needs to be connected. Setup steps are in README.md next to
// this file.
//
// It plays the startup wave, then steps through four pages, about 8 seconds
// each. Send any character in the Serial Monitor (57600 baud) to skip to the
// next page. The Serial Monitor also says what each bar is showing.
//
// Only library needed: Adafruit NeoPixel (Library Manager).

#include <Adafruit_NeoPixel.h>

// ---------- settings ----------
const uint8_t LED_PIN = 6;        // data pin, through a 330 ohm resistor to the first bar's DIN
const uint8_t NUM_BARS = 5;
const uint8_t PIX_PER_BAR = 8;    // 8 for NeoPixel Sticks. 1 for single pixels: each "bar" is one light
const bool DIN_AT_TOP = false;    // true if the bars are mounted with their DIN end at the top
const uint8_t BRIGHTNESS = 40;    // 0 to 255. 40 is safe on USB power alone with 5 sticks
const uint16_t PAGE_MS = 8000;

// The real monitor's colors (firmware/batt_monitor/config.h)
const uint32_t COL_EMPTY = 0x0C0C0C, COL_IDLE = 0xFF0000, COL_METER = 0xFF9600, COL_TAPER = 0xFF3C00;
const uint32_t COL_FULL = 0x00FF00, COL_FAULT = 0xFF00FF, COL_NEXT = 0x28A0FF, COL_USED = 0x8000FF;
const uint32_t COL_WHITE = 0xFFFFFF, COL_CRIMSON = 0xFF1428;

Adafruit_NeoPixel strip(NUM_BARS * PIX_PER_BAR, LED_PIN, NEO_GRB + NEO_KHZ800);

// ---------- drawing ----------
// level 0 is the bottom light of a bar
void setPixel(uint8_t bar, uint8_t level, uint32_t color) {
  uint8_t idx = DIN_AT_TOP ? (PIX_PER_BAR - 1 - level) : level;
  strip.setPixelColor((uint16_t)bar * PIX_PER_BAR + idx, color);
}

void fill(uint8_t bar, uint8_t height, uint32_t color) {
  for (uint8_t p = 0; p < height && p < PIX_PER_BAR; p++) setPixel(bar, p, color);
}

uint32_t dim(uint32_t c, uint8_t level) {
  uint8_t r = (uint32_t)((c >> 16) & 0xFF) * level / 255;
  uint8_t g = (uint32_t)((c >> 8) & 0xFF) * level / 255;
  uint8_t b = (uint32_t)(c & 0xFF) * level / 255;
  return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b;
}

// a soft pulse between about a quarter and full, over one period
uint32_t pulse(uint32_t c, uint32_t now, uint16_t periodMs) {
  uint16_t t = now % periodMs, half = periodMs / 2;
  uint16_t ramp = t < half ? t : periodMs - t;
  return dim(c, 60 + (uint32_t)ramp * 195 / half);
}

bool blinkOn(uint32_t now, uint16_t periodMs) { return (now % periodMs) < periodMs / 2; }

// the top light, or the whole light when bars are single pixels
uint8_t top() { return PIX_PER_BAR - 1; }
uint8_t body() { return PIX_PER_BAR > 1 ? PIX_PER_BAR - 1 : 1; }  // lights under the top one

// ---------- the patterns, one per bar ----------
void idle(uint8_t bar, uint32_t) { fill(bar, PIX_PER_BAR, COL_IDLE); }
void idleLong(uint8_t bar, uint32_t now) { if (blinkOn(now, 700)) fill(bar, PIX_PER_BAR, COL_IDLE); }
void taper(uint8_t bar, uint32_t now) { fill(bar, PIX_PER_BAR, pulse(COL_TAPER, now, 2400)); }
void full(uint8_t bar, uint32_t) { fill(bar, PIX_PER_BAR, COL_FULL); }
void empty(uint8_t bar, uint32_t) { setPixel(bar, 0, COL_EMPTY); }
void fault(uint8_t bar, uint32_t now) { if (blinkOn(now, 1000)) setPixel(bar, 0, COL_FAULT); }
void identify(uint8_t bar, uint32_t now) { if (blinkOn(now, 300)) fill(bar, PIX_PER_BAR, COL_WHITE); }

// yellow meter filling up, its top light blinking
void charging(uint8_t bar, uint32_t now) {
  uint8_t lit = 1 + (now / 800) % PIX_PER_BAR;
  fill(bar, lit - 1, COL_METER);
  if (blinkOn(now, 1000)) setPixel(bar, lit - 1, COL_METER);
}

// order lights: the top light is kept for the order, the bar below it shows charge
void next(uint8_t bar, uint32_t now) { fill(bar, body(), COL_FULL); setPixel(bar, top(), pulse(COL_NEXT, now, 1600)); }
void used(uint8_t bar, uint32_t) { fill(bar, PIX_PER_BAR > 1 ? 3 : 0, COL_METER); setPixel(bar, top(), COL_USED); }
void waiting(uint8_t bar, uint32_t) { if (PIX_PER_BAR > 1) fill(bar, body(), COL_FULL); }
void backup(uint8_t bar, uint32_t) { fill(bar, body(), COL_FULL); setPixel(bar, top(), COL_WHITE); }

// match alert: a white light climbing a full bar
void alert(uint8_t bar, uint32_t now) {
  fill(bar, PIX_PER_BAR, COL_FULL);
  uint8_t head = (now / 110) % (PIX_PER_BAR + 3);
  for (uint8_t k = 0; k < 3; k++) {
    int8_t p = (int8_t)head - k;
    if (p >= 0 && p < PIX_PER_BAR) setPixel(bar, p, dim(COL_WHITE, 255 >> k));
  }
}

struct Pattern { void (*draw)(uint8_t, uint32_t); const char *name; };
struct Page { const char *title; Pattern bars[NUM_BARS]; };

const Page PAGES[] = {
  {"Charging", {
    {idle, "all red: battery in, not charging"},
    {charging, "yellow meter, top light blinking: charging"},
    {taper, "slow orange blink: nearly done"},
    {full, "solid green: full"},
    {empty, "one dim light: empty bay"}}},
  {"Match order (top light)", {
    {next, "light blue pulsing on top: use this one next"},
    {used, "purple on top: already used"},
    {waiting, "dark top, green below: in the order, waiting its turn"},
    {backup, "steady white on top: cart backup"},
    {idleLong, "red blinking: not charging for over five minutes"}}},
  {"Alerts", {
    {identify, "whole bar flashing white: Blink this bay"},
    {full, "solid green: full"},
    {alert, "white light climbing: match alert, take this one"},
    {full, "solid green: full"},
    {fault, "one blinking magenta light: sensor not answering"}}},
};
const uint8_t NUM_PAGES = sizeof(PAGES) / sizeof(PAGES[0]);

// ---------- whole-rack effects ----------
// a crimson wave across the bars, climbing each one, then fading
void startupWave() {
  for (uint8_t t = 0; t < 60; t++) {
    uint8_t fade = t < 40 ? 255 : 255 - (t - 40) * 12;
    for (uint8_t bar = 0; bar < NUM_BARS; bar++) {
      for (uint8_t p = 0; p < PIX_PER_BAR; p++) {
        int16_t age = t - bar * 3 - p * 2;
        uint32_t c = 0;
        if (age >= 0) {
          uint8_t white = age < 5 ? (5 - age) * 40 : 0;
          c = dim(((uint32_t)255 << 16) | ((uint32_t)white << 8) | (white < 24 ? 24 : white), fade);
        }
        setPixel(bar, p, c);
      }
    }
    strip.show();
    delay(25);
  }
  strip.clear();
  strip.show();
}

// crimson fountains with white tips, a white flash, then a fade
void winCelebration() {
  for (uint8_t t = 0; t < 120; t++) {
    uint8_t fade = t < 90 ? 255 : 255 - (t - 90) * 8;
    for (uint8_t bar = 0; bar < NUM_BARS; bar++) {
      for (uint8_t p = 0; p < PIX_PER_BAR; p++) {
        uint32_t c = 0;
        if (t >= 72 && t < 80) {
          c = COL_WHITE;
        } else if (t < 72) {
          uint8_t phase = (uint8_t)(t + 24 - p * 2 - bar) % 24;
          if (phase < 7) c = phase == 0 ? COL_WHITE : COL_CRIMSON;
        } else {
          c = COL_CRIMSON;
        }
        setPixel(bar, p, dim(c, fade));
      }
    }
    strip.show();
    delay(20);
  }
  strip.clear();
  strip.show();
}

// ---------- main ----------
uint8_t page = 0;
uint32_t pageStart = 0;

void describe(uint8_t pg) {
  Serial.println();
  Serial.print(F("Page "));
  Serial.print(pg + 1);
  Serial.print(F(": "));
  Serial.println(PAGES[pg].title);
  for (uint8_t bar = 0; bar < NUM_BARS; bar++) {
    Serial.print(F("  bar "));
    Serial.print(bar + 1);
    Serial.print(F("  "));
    Serial.println(PAGES[pg].bars[bar].name);
  }
}

void nextPage() {
  page++;
  if (page >= NUM_PAGES) {
    Serial.println();
    Serial.println(F("Win celebration, then the startup wave"));
    winCelebration();
    delay(400);
    startupWave();
    page = 0;
  }
  describe(page);
  pageStart = millis();
}

void setup() {
  Serial.begin(57600);
  strip.begin();
  strip.setBrightness(BRIGHTNESS);
  strip.show();
  Serial.println(F("Gompei Power bench light demo. Send any character to skip to the next page."));
  Serial.println(F("Startup wave"));
  startupWave();
  describe(page);
  pageStart = millis();
}

void loop() {
  uint32_t now = millis();
  if (Serial.available()) {
    while (Serial.available()) Serial.read();
    nextPage();
    now = millis();
  } else if (now - pageStart >= PAGE_MS) {
    nextPage();
    now = millis();
  }
  strip.clear();
  for (uint8_t bar = 0; bar < NUM_BARS; bar++) PAGES[page].bars[bar].draw(bar, now);
  strip.show();
  delay(20);
}
