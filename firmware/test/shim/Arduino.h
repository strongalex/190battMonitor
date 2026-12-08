// Just enough of the Arduino API to run the sketch on a PC for tests.
#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <string>

#define PROGMEM
#define pgm_read_dword(p) (*(const uint32_t *)(p))
#define pgm_read_byte(p) (*(const uint8_t *)(p))
class __FlashStringHelper;
#define F(s) ((const __FlashStringHelper *)(s))

#define min(a, b) ((a) < (b) ? (a) : (b))
#define max(a, b) ((a) > (b) ? (a) : (b))
#define constrain(x, lo, hi) ((x) < (lo) ? (lo) : ((x) > (hi) ? (hi) : (x)))
inline bool isDigit(char c) { return c >= '0' && c <= '9'; }

uint32_t millis();
void delay(uint32_t ms);

// Pins and the analog converter, for the hardware check sketch: it reads its
// own supply voltage by measuring the 1.1 V reference. A conversion finishes
// the moment it starts, giving the reading for sim.vccMv.
#ifndef _BV
#define _BV(b) (1 << (b))
#endif
#define REFS0 6
#define MUX3 3
#define MUX2 2
#define MUX1 1
#define ADSC 6
#define OUTPUT 1
#define INPUT_PULLUP 2
#define INPUT 0
#ifndef LOW
#define LOW 0
#define HIGH 1
#endif
static const uint8_t SDA = 18;
static const uint8_t SCL = 19;
int digitalRead(uint8_t pin);
inline void delayMicroseconds(unsigned) {}
extern uint8_t ADMUX;
extern uint16_t ADC;
struct AdcControl {
  uint8_t v = 0;
  AdcControl &operator|=(uint8_t bits);
  operator uint8_t() const { return v; }
};
extern AdcControl ADCSRA;
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t value);

#define SERIAL_TX_BUFFER_SIZE 64
class SerialPort {
public:
  void begin(uint32_t) {}
  void flush() {}
  int availableForWrite() { return SERIAL_TX_BUFFER_SIZE - 1; }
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
