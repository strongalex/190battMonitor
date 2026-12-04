#pragma once
#include "Arduino.h"

class TwoWire {
public:
  void begin();
  void end() {}
  void setClock(uint32_t) {}
  void setWireTimeout(uint32_t, bool) {}
  void beginTransmission(uint8_t addr);
  void write(uint8_t b);
  uint8_t endTransmission(bool stop = true);
  uint8_t requestFrom(uint8_t addr, uint8_t n);
  uint8_t read();
};
extern TwoWire Wire;
