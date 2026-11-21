#pragma once
#include "Arduino.h"

#define NEO_GRB 0
#define NEO_KHZ800 0

// Keeps the colors the sketch asked for, before brightness scaling.
class Adafruit_NeoPixel {
public:
  Adafruit_NeoPixel(uint16_t n, uint8_t pin, int type);
  ~Adafruit_NeoPixel();
  void begin() {}
  void show();
  void clear();
  void setBrightness(uint8_t b);
  void setPixelColor(uint16_t n, uint32_t c);
  uint16_t numPixels() const { return 120; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) {
    return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b;
  }
};
