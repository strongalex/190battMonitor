// I2C check for the charge monitor hub
// Lists the main bus, then what each mux channel adds. Serial at 57600.

#include <Wire.h>

const uint8_t MUX_ADDR = 0x70;
const uint8_t NUM_CHANNELS = 8;

uint8_t mainBus[16];  // one bit per address seen with all channels off

bool present(uint8_t a) {
  Wire.beginTransmission(a);
  return Wire.endTransmission() == 0;
}

bool selectMux(uint8_t mask) {
  Wire.beginTransmission(MUX_ADDR);
  Wire.write(mask);
  return Wire.endTransmission() == 0;
}

void printAddr(uint8_t a) {
  Serial.print(F("  0x"));
  if (a < 16) Serial.print('0');
  Serial.println(a, HEX);
}

void setup() {
  Serial.begin(57600);
  Wire.begin();
  Wire.setWireTimeout(3000, true);
}

void loop() {
  Serial.println(F("\n--- I2C scan ---"));

  bool muxOk = selectMux(0);
  Serial.println(muxOk ? F("Mux at 0x70 answered") : F("Mux at 0x70 NOT answering"));

  Serial.println(F("Main bus:"));
  memset(mainBus, 0, sizeof(mainBus));
  uint8_t found = 0;
  for (uint8_t a = 1; a < 127; a++) {
    if (a == MUX_ADDR || !present(a)) continue;
    mainBus[a / 8] |= 1 << (a % 8);
    printAddr(a);
    found++;
  }
  if (!found) Serial.println(F("  nothing"));

  if (muxOk) {
    for (uint8_t ch = 0; ch < NUM_CHANNELS; ch++) {
      Serial.print(F("Channel "));
      Serial.print(ch);
      Serial.println(':');
      if (!selectMux(1 << ch)) {
        Serial.println(F("  mux stopped answering"));
        break;
      }
      found = 0;
      for (uint8_t a = 1; a < 127; a++) {
        if (a == MUX_ADDR || (mainBus[a / 8] & (1 << (a % 8)))) continue;
        if (present(a)) {
          printAddr(a);
          found++;
        }
      }
      if (!found) Serial.println(F("  nothing"));
    }
    selectMux(0);
  }

  delay(5000);
}
