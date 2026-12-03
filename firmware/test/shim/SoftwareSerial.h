// Software serial for the hardware check's SD probe. Reads what the
// simulated OpenLog sends back.
#pragma once
#include <stdint.h>

class SoftwareSerial {
public:
  SoftwareSerial(uint8_t, uint8_t) {}
  void begin(uint32_t) {}
  int available();
  int read();
};
