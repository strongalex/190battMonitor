// Site configuration. Edit this file, not the sketch.
#pragma once
#include <Arduino.h>

#define FW_VERSION "2.15.0"

// ---------- layout ----------
const uint8_t NUM_CHARGERS = 5;
const uint8_t BANKS_PER_CHARGER = 3;
const uint8_t NUM_SLOTS = NUM_CHARGERS * BANKS_PER_CHARGER;
const uint8_t PIX_PER_BAR = 8;

// Bays are numbered 1 to 15, top to bottom, left column first.
//   col 1 = bays 1-5, col 2 = bays 6-10, col 3 = bays 11-15

// Which bay each sensor feeds. Index = mux channel * 3 + bank, zero based.
// Each pod covers one row of the rack, bank 1 in column 1 to bank 3 in
// column 3. This is the starting map. The app can change it, and the
// monitor keeps the app's map in EEPROM.
const uint8_t SENSOR_BAY[NUM_SLOTS] = {
  1, 6, 11,     // charger 1 (mux ch 0), row 1
  2, 7, 12,     // charger 2 (mux ch 1), row 2
  3, 8, 13,     // charger 3 (mux ch 2), row 3
  4, 9, 14,     // charger 4 (mux ch 3), row 4
  5, 10, 15     // charger 5 (mux ch 4), row 5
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
  1, 1, 1, 1, 1,
  1, 1, 1, 1, 1
};

// ---------- pins and addresses ----------
const uint8_t LED_PIN = 6;
const uint8_t BRIGHTNESS_DEFAULT = 60;  // the pit PC app can change it, 5 to 255
const uint8_t MUX_ADDR = 0x70;
// false reads charger 1's sensors straight off the Nano, for bench testing without a mux
const bool USE_MUX = false;
const uint8_t RTC_ADDR = 0x68;
const uint8_t INA_ADDR[BANKS_PER_CHARGER] = {0x40, 0x41, 0x44};
const uint32_t SERIAL_BAUD = 9600;   // OpenLog's default, so a logger that resets itself still matches
const uint8_t LOG_RX_PIN = 4;        // OpenLog TXO, optional, for the SD check

// ---------- clock and SD check (V command, or the app's button) ----------
// The SD part needs the OpenLog TXO wire. Without it, it reports NO REPLY.
const bool SD_CHECK = true;
const uint16_t HW_SHOW_MS = 3000;  // ms the clock and SD lights show after a check

// ---------- charge thresholds ----------
const float V_PRESENT = 2.0;    // V, below this the bay is empty
const float V_FULL = 12.7;      // V, resting voltage that counts as full
const float V_BULK_LO = 12.0;   // V, maps to 5 percent
const float V_BULK_HI = 14.4;   // V, maps to 75 percent
const float V_TAPER = 14.0;     // V, falling current only counts as taper above this
const float I_CHARGING = 0.30;  // A, below this the charger is done or idle
const float I_BULK = 4.0;       // A, above this the charger is in bulk
const float I_COUNT_MIN = 0.03; // A, ignore sensor noise in the Ah count
const float FILTER_ALPHA = 0.2;
const float V_SNAP = 1.0;       // V, a jump this big skips the filter
const float V_MAX = 17.5;       // V, above anything a battery reads (repair mode is 16.5), so the bay is empty
const uint8_t PCT_TAPER = 75;   // percent where the bar switches from meter to taper

// ---------- colors, 0xRRGGBB ----------
const uint32_t COL_EMPTY = 0x0C0C0C;  // one dim pixel, bay is alive
const uint32_t COL_PAT_RED = 0x480000;    // an empty bay shows its battery's pattern in these,
const uint32_t COL_PAT_WHITE = 0x282828;  // dimmer than a bay with a battery in it
const uint32_t COL_CHECK = 0x707070;  // dot that sweeps a new battery's bar until its charger starts
const uint32_t COL_IDLE  = 0xFF0000;  // battery in, not charging
const uint32_t COL_METER = 0xFF9600;  // yellow charge meter
const uint32_t COL_TAPER = 0xFF3C00;  // orange, current is tapering
const uint32_t COL_FULL  = 0x00FF00;
const uint32_t COL_FAULT = 0xFF00FF;  // sensor not answering
const uint32_t COL_NEXT  = 0x28A0FF;  // light blue, use this battery next
const uint32_t COL_ALERT = 0xFFFFFF;  // match alert comet
const uint32_t COL_BACKUP = 0xFFFFFF; // steady top pixel on a cart backup's bar
const uint32_t COL_USED  = 0x8000FF;  // purple, already used. Not yellow, so it
                                      // never reads as the top of a charge meter

// Colors for manual marks. The app sends the index, 1 based.
const uint32_t MARK_COLORS[] PROGMEM = {
  0xFFFFFF,  // 1 white
  0xFF0000,  // 2 red
  0xFF3C00,  // 3 orange
  0xFF9600,  // 4 yellow
  0x00FF00,  // 5 green
  0x28A0FF,  // 6 light blue
  0x0000FF,  // 7 blue
  0x8000FF,  // 8 purple
  0xFF0060   // 9 pink
};
const uint8_t NUM_MARK_COLORS = sizeof(MARK_COLORS) / sizeof(MARK_COLORS[0]);

// ---------- timing ----------
const uint16_t SAMPLE_MS = 250;
const uint16_t FRAME_MS = 50;
const uint16_t RETRY_MS = 5000;          // a sensor showing a fault is tried again this often
const uint8_t FAULT_AFTER = 3;            // failed reads in a row before a bay shows a fault, 1 to 3
const uint32_t I2C_HZ = 50000;            // slower than standard, more forgiving on long pod cables
const uint16_t RX_HOLD_MS = 80;           // no LED update this soon after a serial byte
const uint32_t HOLD_DEFAULT_MS = 2000;
const uint32_t HOLD_DETECT_MS = 4000;     // empty to red when a battery is plugged in
const uint32_t HOLD_CHECK_MS = 1000;      // empty to the checking sweep
const uint16_t CHECK_S = 60;              // a new battery that gets no charge current this long shows red
const uint16_t CHECK_SWEEP_MS = 1400;     // one trip up and down the bar
const uint32_t HOLD_FULL_MS = 10000;
const uint32_t HOLD_IDLE_MS = 30000;      // charging or full to red

const uint16_t METER_PULSE_MS = 1000;     // top pixel of the charge meter
const uint16_t TAPER_PULSE_MS = 2400;     // slow orange blink
const uint16_t NEXT_PULSE_MS = 1600;      // light blue "use next" pixel
const uint16_t ESCALATE_S = 300;          // red this long starts blinking to get noticed
const uint16_t ESCALATE_BLINK_MS = 700;
const uint16_t ALERT_STEP_MS = 110;       // speed of the match alert comet
const uint16_t ALERT_MAX_S = 3600;        // longest match alert the app can ask for
const uint32_t QUIET_IDLE_S = 10800;      // dim after 3 h with nothing charging or changing, 0 = never
const uint8_t QUIET_DIV = 6;              // quiet brightness is the normal one divided by this
const uint8_t QUIET_FROM_DEFAULT = 22;    // quiet hours on a fresh board, by the clock
const uint8_t QUIET_TO_DEFAULT = 6;       // set both the same to start with them off
const bool STARTUP_ANIMATION = true;

const uint32_t LOG_CHARGING_MS = 30000;   // S lines for charging bays
const uint32_t LOG_PRESENT_MS = 300000;   // S lines for every occupied bay
const uint32_t LIVE_MS = 2000;            // L lines while a PC is listening
const uint32_t LIVE_TIMEOUT_MS = 60000;
const uint32_t IDENTIFY_MS = 15000;
const uint8_t USED_GRACE_S = 60;          // a battery in the match order counts as used
                                          // once it has been out of its bay this long
const uint32_t REST_AFTER_FULL_S = 3600;  // rest voltage is taken this long after full

const uint32_t CHECKPOINT_MS = 300000;    // EEPROM save while charging
const uint32_t CHECKPOINT_MIN_MS = 10000; // rate limit after a state change
const uint32_t RESUME_WINDOW_S = 900;     // longest outage that keeps counts
const uint8_t BEAT_S = 10;                // how often the time is parked in the clock chip

// Finished charge sessions kept in EEPROM for the app to collect later.
const uint8_t SESSION_SLOTS = 20;
