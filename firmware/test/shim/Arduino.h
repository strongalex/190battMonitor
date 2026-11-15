// Just enough of the Arduino API to run the sketch on a PC for tests.
#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <string>

#define PROGMEM
#define pgm_read_dword(p) (*(const uint32_t *)(p))
class __FlashStringHelper;
#define F(s) ((const __FlashStringHelper *)(s))

#define min(a, b) ((a) < (b) ? (a) : (b))
#define max(a, b) ((a) > (b) ? (a) : (b))
#define constrain(x, lo, hi) ((x) < (lo) ? (lo) : ((x) > (hi) ? (hi) : (x)))
inline bool isDigit(char c) { return c >= '0' && c <= '9'; }

uint32_t millis();
void delay(uint32_t ms);

class SerialPort {
public:
  void begin(uint32_t) {}
  int available();
  int read();
  void print(const __FlashStringHelper *s);
  void print(const char *s);
  void print(char c);
  void print(unsigned char v);
  void print(int v);
  void print(unsigned int v);
  void print(long v);
  void print(unsigned long v);
  void print(double v, int digits = 2);
  void println();
  template <typename T> void println(T v) { print(v); println(); }
  void println(double v, int digits) { print(v, digits); println(); }
};
extern SerialPort Serial;
