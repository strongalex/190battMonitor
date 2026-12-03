// Software I2C scan on A4 (SDA) and A5 (SCL)
// Bypasses the Nano's I2C hardware. Serial at 57600.

const uint8_t SDA_PIN = A4;
const uint8_t SCL_PIN = A5;

void lineLow(uint8_t p) {
  digitalWrite(p, LOW);
  pinMode(p, OUTPUT);
}

void lineHigh(uint8_t p) {
  pinMode(p, INPUT_PULLUP);
}

void wait() {
  delayMicroseconds(20);
}

void start() {
  lineHigh(SDA_PIN);
  lineHigh(SCL_PIN);
  wait();
  lineLow(SDA_PIN);
  wait();
  lineLow(SCL_PIN);
  wait();
}

void stop() {
  lineLow(SDA_PIN);
  wait();
  lineHigh(SCL_PIN);
  wait();
  lineHigh(SDA_PIN);
  wait();
}

// true if the device pulls SDA low to acknowledge
bool writeByte(uint8_t b) {
  for (uint8_t i = 0; i < 8; i++) {
    if (b & 0x80) lineHigh(SDA_PIN);
    else lineLow(SDA_PIN);
    wait();
    lineHigh(SCL_PIN);
    wait();
    lineLow(SCL_PIN);
    wait();
    b <<= 1;
  }
  lineHigh(SDA_PIN);
  wait();
  lineHigh(SCL_PIN);
  wait();
  bool ack = digitalRead(SDA_PIN) == LOW;
  lineLow(SCL_PIN);
  wait();
  return ack;
}

bool probe(uint8_t addr) {
  start();
  bool ack = writeByte(addr << 1);
  stop();
  return ack;
}

void setup() {
  Serial.begin(57600);
  lineHigh(SDA_PIN);
  lineHigh(SCL_PIN);
}

void loop() {
  Serial.println(F("\n--- software I2C scan on A4/A5 ---"));
  Serial.print(F("SDA idle: "));
  Serial.println(digitalRead(SDA_PIN) ? F("high") : F("LOW"));
  Serial.print(F("SCL idle: "));
  Serial.println(digitalRead(SCL_PIN) ? F("high") : F("LOW"));

  uint8_t found = 0;
  for (uint8_t a = 1; a < 127; a++) {
    if (probe(a)) {
      Serial.print(F("  found 0x"));
      if (a < 16) Serial.print('0');
      Serial.println(a, HEX);
      found++;
    }
  }
  if (!found) Serial.println(F("  nothing found"));

  delay(3000);
}
