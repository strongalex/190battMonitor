// Simulated rack for running the firmware on a PC: 15 batteries and charger
// banks behind INA260s on a TCA9548A, a DS3231, the EEPROM, the LED chain,
// and the serial port. Time only moves when the test moves it.
#pragma once
#include <stdint.h>
#include <deque>
#include <string>
#include <utility>
#include <vector>

struct SimBay {
  bool present = false;     // battery plugged in
  bool charger = true;      // charger bank is working
  bool sensorOk = true;     // INA260 answers
  bool readsFail = false;   // answers its address, but reads come back empty
  int failPct = 0;          // percent of reads that come back empty
  double rest = 12.3;       // open-circuit volts
  double need = 0;          // amp-hours the battery still wants
  double startDelay = 3.0;  // seconds from plug-in to charge start
  double kick = 3.0;        // seconds of current a charger pushes into any new battery, full or not
  double since = 0;
  double onFor = 0;         // seconds the charger has been pushing current
  double ir = 0.020;        // ohms, battery plus leads
  bool done = false;
  double v = 0, i = 0;      // what the sensor reports
  double flashV = 0;        // charger output for a moment after a pull
  double flashFor = 0;      // seconds of flash left
};

struct Sim {
  uint8_t eeprom[1024];
  std::vector<std::pair<int, uint8_t>> eeWrites;  // every byte write, in order
  uint64_t wallMs = 0;      // never resets
  uint64_t bootMs = 0;      // wall time of the last boot
  bool muxOk = true;
  bool sdaStuck = false;    // a chip holds SDA low
  int stuckPulses = 3;      // SCL pulses that free it, 0 = never
  int jamCh = -1;           // a pod on this mux channel holds SDA after every read
  bool sclDriven = false;   // the sketch is pulling SCL low
  bool sdaDriven = false;
  bool rtcPresent = true;
  bool rtcStopped = false;  // coin cell died
  bool rtcFrozen = false;   // answers, but its time stands still
  int64_t rtcBase = 0;      // seconds since 2000 at wallMs = rtcSetMs
  uint64_t rtcSetMs = 0;
  uint8_t rtcAlarm[4] = {0, 0, 0, 0};  // alarm 1 registers, kept by the coin cell
  uint8_t rtcAlarm2 = 0;                // alarm 2 minutes register, also kept
  SimBay bay[15];           // index = bay - 1, wired as SENSOR_BAY says
  uint32_t pixels[120];
  uint8_t brightness = 0;
  unsigned shows = 0;
  bool recordFrames = false;                  // keep a copy of every frame shown
  std::vector<std::vector<uint32_t>> frames;
  double vccMv = 5020;                        // the Nano's 5 V rail, for the hardware check
  uint8_t led13 = 0;
  std::string out;
  std::deque<char> in;
  bool cold = true;          // the next boot is a power-up, not a reset
  bool logPresent = true;   // OpenLog on the Nano's TX
  bool logWired = true;     // its TXO wired back to D4
  bool cardOk = true;
  bool logCommand = false;  // in command mode
  int logEsc = 0;           // escape characters in a row
  uint64_t logLastMs = 0;   // when the last byte arrived
  int logRestarts = 0;
  std::string logLine;
  std::deque<char> logOut;  // what OpenLog sends back
  void logByte(char c);

  Sim();
  void advance(uint32_t ms);  // move time and the battery model
  uint32_t rtcNow() const { return (uint32_t)(rtcBase + (int64_t)(wallMs - rtcSetMs) / 1000); }
  void plug(int bay, double restVolts, double needAh);
  void pull(int bay);
};
extern Sim sim;

uint32_t epoch2000(int y, int mo, int d, int h, int mi, int s);
