#pragma once
#include "Arduino.h"

class EEPROMClass {
public:
  uint8_t read(int addr);
  void write(int addr, uint8_t v);
  void update(int addr, uint8_t v) { if (read(addr) != v) write(addr, v); }
  template <typename T> T &get(int addr, T &t) {
    uint8_t *p = (uint8_t *)&t;
    for (size_t k = 0; k < sizeof(T); k++) p[k] = read(addr + k);
    return t;
  }
  template <typename T> const T &put(int addr, const T &t) {
    const uint8_t *p = (const uint8_t *)&t;
    for (size_t k = 0; k < sizeof(T); k++) update(addr + k, p[k]);
    return t;
  }
};
extern EEPROMClass EEPROM;
