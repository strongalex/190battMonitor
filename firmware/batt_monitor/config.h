// Site configuration. Edit this file, not the sketch.
#pragma once
#include <Arduino.h>

#define FW_VERSION "1.0.0"

// ---------- layout ----------
const uint8_t NUM_CHARGERS = 5;
const uint8_t BANKS_PER_CHARGER = 3;
const uint8_t NUM_SLOTS = NUM_CHARGERS * BANKS_PER_CHARGER;
const uint8_t PIX_PER_BAR = 8;

// Bays are numbered 1 to 15, top to bottom, left column first.
//   col 1 = bays 1-5, col 2 = bays 6-10, col 3 = bays 11-15

// Which bay each sensor feeds. Index = charger * 3 + bank, zero based.
// Edit after tracing each charger lead to its bay.
const uint8_t SENSOR_BAY[NUM_SLOTS] = {
  1, 2, 3,      // charger 1 (mux ch 0)
  4, 5, 6,      // charger 2 (mux ch 1)
  7, 8, 9,      // charger 3 (mux ch 2)
  10, 11, 12,   // charger 4 (mux ch 3)
  13, 14, 15    // charger 5 (mux ch 4)
};

// Position of each bay's lightbar in the LED data chain. Index = bay - 1.
// Chain runs down col 1, up col 2, down col 3.
const uint8_t BAY_CHAIN_POS[NUM_SLOTS] = {
  0, 1, 2, 3, 4,
  9, 8, 7, 6, 5,
  10, 11, 12, 13, 14
};

// 1 if the DIN end of that bay's bar is at the top. Index = bay - 1.
const uint8_t BAY_DIN_TOP[NUM_SLOTS] = {
  1, 1, 1, 1, 1,
  0, 0, 0, 0, 0,
  1, 1, 1, 1, 1
};

// ---------- pins and addresses ----------
const uint8_t LED_PIN = 6;
const uint8_t BRIGHTNESS = 60;
const uint8_t MUX_ADDR = 0x70;
const uint8_t RTC_ADDR = 0x68;
const uint8_t INA_ADDR[BANKS_PER_CHARGER] = {0x40, 0x41, 0x44};
const uint32_t SERIAL_BAUD = 57600;  // must match config.txt on the SD card

// ---------- charge thresholds ----------
const float V_PRESENT = 2.0;    // V, below this the bay is empty
const float V_FULL = 12.7;      // V, resting voltage that counts as full
const float V_BULK_LO = 12.0;   // V, maps to 5 percent
const float V_BULK_HI = 14.4;   // V, maps to 75 percent
const float I_CHARGING = 0.30;  // A, below this the charger is done or idle
const float I_BULK = 4.0;       // A, above this the charger is in bulk
const float I_COUNT_MIN = 0.03; // A, ignore sensor noise in the Ah count
const float FILTER_ALPHA = 0.2;

// ---------- timing ----------
const uint16_t SAMPLE_MS = 250;
const uint16_t FRAME_MS = 50;
const uint16_t RETRY_MS = 5000;
const uint32_t HOLD_DEFAULT_MS = 2000;
const uint32_t HOLD_FULL_MS = 10000;
const uint32_t HOLD_IDLE_MS = 30000;

const uint32_t LOG_CHARGING_MS = 30000;   // S lines for charging bays
const uint32_t LOG_PRESENT_MS = 300000;   // S lines for every occupied bay
const uint32_t LIVE_MS = 5000;            // L lines while a PC is listening
const uint32_t LIVE_TIMEOUT_MS = 60000;
const uint32_t IDENTIFY_MS = 15000;

const uint32_t CHECKPOINT_MS = 300000;    // EEPROM save while charging
const uint32_t CHECKPOINT_MIN_MS = 10000; // rate limit after a state change
const uint32_t RESUME_WINDOW_S = 900;     // longest outage that keeps counts
