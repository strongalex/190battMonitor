# Battery Charge Monitor System Guide and Handoff

This is the single source of truth for the pit battery charge monitor. Read it top to bottom once. After that, the Troubleshooting and Commissioning sections are the ones you will come back to.

## 1. Status

| Item | State |
|---|---|
| Electrical design | Complete on paper. Not yet built. |
| Firmware | Written. Compiles for the ATmega328P with no warnings. Never run on hardware. |
| Pit PC tool | Written. Log summary tested against sample data. Serial features untested. |
| Lightbar mounts | Concept only. No CAD yet. |
| NFC battery ID | Not started. See Future Work. |

Treat every threshold and timing value as a starting guess until someone watches a full charge cycle on real hardware.

## 2. What it does

The chargers sit at the back of the battery rack, so nobody can see their status lights. This system puts a lightbar beside each of the 15 battery bays. Each bar shows whether that battery is charging, how far along it is, and when it is ready.

It also keeps a log on a microSD card and can feed a live table to the pit PC over USB.

It does not control charging. The NOCO chargers do all of that on their own. If the monitor loses power or breaks, every battery keeps charging normally.

## 3. How it works

The NOCO GEN5X3 has no data output. So the monitor measures each charger lead directly.

An INA260 sensor sits in the positive wire between each charger bank and its battery. It reports the charge current and the battery voltage. The Arduino reads all 15 sensors four times a second and works out the charge phase from those two numbers.

| Phase | Current | Voltage | Lightbar |
|---|---|---|---|
| No battery | Zero | Near zero | One dim blue pixel |
| Bulk charge | Near 5 A | Rising from 12 V toward 14.4 V | Bar filling, 5 to 75 percent |
| Absorption | Tapering toward zero | Held near 14.4 V | Bar filling, 75 to 99 percent |
| Full | Under 0.3 A | Above 12.7 V | Solid green |
| Problem | Under 0.3 A | Battery present but under 12.7 V | Blinking amber |
| Sensor fault | No answer on I2C | | One blinking magenta pixel |

The percentage is an estimate from the charge phase. It can be off by 10 to 20 percent mid-charge. The states are reliable. The amp-hour count is the accurate number, because it is a direct sum of measured current over time.

The monitor cannot measure battery health. A worn battery charges fast and still turns green. Keep using a load tester to pick match batteries.

## 4. Architecture

```mermaid
flowchart TD
    PSU[5 V 4 A supply] --> NANO[Arduino Nano]
    PSU --> BARS[15 lightbars, power in parallel]
    NANO -- D6 data, daisy chained --> BARS
    NANO -- I2C --> RTC[DS3231 clock]
    NANO -- I2C --> MUX[TCA9548A mux]
    NANO -- TX --> LOG[OpenLog microSD]
    NANO -- USB --> PC[Pit PC, optional]
    MUX -- ch 0 --> C1[Charger 1 module, 3x INA260]
    MUX -- ch 1 --> C2[Charger 2 module, 3x INA260]
    MUX -- ch 2 --> C3[Charger 3 module, 3x INA260]
    MUX -- ch 3 --> C4[Charger 4 module, 3x INA260]
    MUX -- ch 4 --> C5[Charger 5 module, 3x INA260]
```

There are five identical sensor modules, one per charger. Each holds three INA260 boards. The mux exists because the INA260 only offers four I2C addresses and the system needs 15 sensors. Each charger gets its own mux channel, and every module reuses the same three addresses.

## 5. Hardware

The rack is the legacy WCP SuperPit battery rack (WCP-1155 Rev1). It has 15 bays in 3 columns of 5, and five NOCO GEN5X3 chargers at 5 A per bank.

The full parts list with prices and links lives in the project cost sheet at https://claude.ai/artifact/GsU339YjnmADFvUJ219AEZ. Ask the original author for access if the link does not open.

| Qty | Part | Role |
|---|---|---|
| 15 | Adafruit INA260 (PID 4226) | Voltage and current sensor, one per bay |
| 15 | Adafruit NeoPixel Stick 8 (PID 1426) | Lightbar, one per bay |
| 1 | Adafruit TCA9548A (PID 2717) | I2C mux |
| 1 | Arduino Nano, 5 V ATmega328P | Controller |
| 1 | Adafruit 5 V 4 A supply (PID 1466) | Powers everything |
| 1 | SparkFun OpenLog (DEV-13712) | Writes serial output to microSD |
| 1 | Adafruit DS3231 (PID 3013) and CR1220 cell | Clock for timestamps |
| 15 | 100 ohm resistor | Ground reference links |
| 1 | 330 ohm resistor | LED data line |
| 1 | 1 k and 2 k resistor | Logger RX divider |
| 1 | 1000 uF 10 V capacitor | LED supply smoothing |
| 1 | 10 uF capacitor | Blocks PC auto-reset, removable |

## 6. Wiring

### 6.1 Charger leads, repeat for all 15 banks

| From | To | Notes |
|---|---|---|
| Charger positive, after its inline fuse | INA260 VIN+ | Keep the NOCO 7.5 A fuse upstream of the sensor |
| INA260 VIN- | Bay connector positive | |
| Charger negative | Bay connector negative | Runs straight through |
| Charger negative | Logic GND through 100 ohm | 22 AWG sense wire |

The 100 ohm links give the sensors a ground reference so they can read voltage. The resistor limits current if two bank negatives ever sit at different potentials. Before tying them in, confirm with a multimeter that there is no voltage between any two bank negatives while charging.

Orientation matters. VIN+ faces the charger and VIN- faces the battery.

### 6.2 Sensor modules

Each module has three INA260 boards on one printed plate. All three share 5 V, GND, SDA, and SCL, and one 4-wire cable runs back to the hub.

| Bank | Address | Jumper |
|---|---|---|
| 1 | 0x40 | None |
| 2 | 0x41 | Bridge A0 |
| 3 | 0x44 | Bridge A1 |

Keep each I2C cable under about one metre.

### 6.3 Hub

| Nano pin | Connects to |
|---|---|
| 5V | Supply 5 V. Also feeds mux, clock, logger, sensor modules. Do not use VIN. |
| GND | Supply ground, all module grounds, all 100 ohm links |
| A4 (SDA) | Mux SDA, DS3231 SDA |
| A5 (SCL) | Mux SCL, DS3231 SCL |
| D6 | 330 ohm resistor, then DIN of the first lightbar |
| D1 (TX) | 1 k resistor to logger RXI. 2 k resistor from logger RXI to GND. |
| RESET | 10 uF capacitor to GND, positive leg on RESET, on a removable jumper |

Mux channels SD0/SC0 through SD4/SC4 go to chargers 1 through 5. Leave the mux address jumpers open for 0x70.

Do not connect the logger TXO pin to the Nano. The Nano only talks to the logger.

### 6.4 I2C address map

| Address | Device | Where |
|---|---|---|
| 0x70 | TCA9548A mux | Main bus |
| 0x68 | DS3231 clock | Main bus |
| 0x40, 0x41, 0x44 | INA260 | Behind each mux channel 0 to 4 |

### 6.5 Lightbars

Power is parallel. A 5 V and GND bus runs across the top of the rack, one riser pair drops down each column, and every bar taps both. Put the 1000 uF capacitor across 5 V and GND where the trunk first reaches the bars.

Data is a single daisy chain. It runs down column 1, up column 2, and down column 3. Each bar takes data in at DIN and passes it on from DOUT. The wiring sketch is on the Diagram tab of the cost sheet.

Because column 2 is wired bottom to top, its bars are upside down relative to the others. The firmware corrects for that so every bar fills upward.

A break in the data chain darkens every bar after the break. A power problem usually affects one bar.

## 7. Bay numbering and mapping

Bays are numbered 1 to 15, top to bottom, left column first.

| | Column 1 | Column 2 | Column 3 |
|---|---|---|---|
| Top | 1 | 6 | 11 |
| | 2 | 7 | 12 |
| | 3 | 8 | 13 |
| | 4 | 9 | 14 |
| Bottom | 5 | 10 | 15 |

Three tables in `firmware/batt_monitor/config.h` tie the electronics to the bays.

| Table | Meaning |
|---|---|
| `SENSOR_BAY` | Which bay each charger bank feeds |
| `BAY_CHAIN_POS` | Where each bay's bar sits in the LED data chain |
| `BAY_DIN_TOP` | Whether that bar's DIN end is at the top |

`SENSOR_BAY` ships as a placeholder. It must be edited once the charger leads are traced. The Commissioning section explains how.

The log treats a bay as a battery. That only works if each battery always returns to its own bay. Label the bays and batteries to match.

## 8. Firmware

Source is in `firmware/batt_monitor`. All site settings are in `config.h`. The sketch itself should rarely need editing.

**Build and upload**

1. Install the Arduino IDE and the Adafruit NeoPixel library.
2. Open `batt_monitor.ino`. Select board Arduino Nano and processor ATmega328P. Clones often need the Old Bootloader option.
3. Pull the 10 uF capacitor off RESET. Upload fails with it fitted.
4. Upload, then refit the capacitor.

The build uses about 16.6 KB of 30.7 KB flash and about 1.4 KB of 2 KB RAM. RAM is the tight resource. Avoid adding libraries that allocate buffers.

**Design notes worth knowing**

- The INA260 and DS3231 are read with raw `Wire` calls. Library objects for 15 sensors would not fit in RAM.
- `strip.show()` blocks interrupts for a few milliseconds. That makes `millis()` run a few percent slow. The amp-hour count uses the DS3231 for timing so it stays accurate. Without a working clock, amp-hours read a few percent low.
- For the same reason the firmware holds the LED frame while a serial command is arriving.
- State changes are debounced. A bay needs 2 seconds to change state, 10 seconds to be called full, and 30 seconds to be called a problem.
- The percentage never counts down during a charge.

**Serial commands at 57600 baud**

| Command | Action |
|---|---|
| `?` | Print firmware version, boot count, and clock |
| `T 2026-11-12 14:30:00` | Set the clock |
| `L` | Start or extend live output for 60 seconds |
| `I 7` | Blink bay 7 white for 15 seconds. `I 0` stops. |

## 9. Logging

The OpenLog records everything the Nano prints. It starts a new file each time it powers up. Copy `sdcard/config.txt` to the card so the logger runs at 57600 baud. Check that file against the SparkFun hookup guide if the logger writes garbage.

Use a card of 32 GB or less, formatted FAT32.

Each data line is a complete CSV record.

| Field | Meaning |
|---|---|
| tag | E for a state change, S for a periodic sample, L for live output |
| time | Clock time, blank if the clock is not set |
| boot | Boot counter, goes up by one every power-up |
| up_s | Seconds since boot, approximate |
| bay, charger, bank | Location |
| state | EMPTY, CHARGING, FULL, IDLE, FAULT |
| volts, amps | Filtered readings |
| pct | Estimated percent |
| ah | Amp-hours returned since this battery was inserted |
| charge_min | Minutes spent charging since insertion |
| full_min | Minutes since the bay turned full |

Lines starting with `#` are status messages.

Charging bays log every 30 seconds. Every occupied bay logs every 5 minutes. Every state change logs right away. The line written when a battery is removed carries its final counts.

The most useful long-term signals per battery are amp-hours returned per charge and resting voltage an hour after full. A battery that takes fewer amp-hours over the season after similar use is fading.

## 10. Pit PC tool

`tools/pit_monitor.py` needs Python 3 and `pip install -r tools/requirements.txt`.

| Command | Use |
|---|---|
| `python pit_monitor.py live` | Live table of all bays, and a CSV saved on the PC |
| `python pit_monitor.py settime` | Set the monitor clock from the PC clock |
| `python pit_monitor.py identify 7` | Blink bay 7 |
| `python pit_monitor.py summary LOG*.TXT --out season.csv` | Per-bay charge history from SD card files |

The live view also suggests which battery to grab next. It picks the full battery that has rested longest.

The PC is optional. The lightbars and SD log work without it.

## 11. Power loss behavior

| Event | What happens |
|---|---|
| Monitor loses power | Batteries keep charging. Bars go dark. |
| Power returns | Bars are correct again within a few seconds. |
| Outage under 15 minutes | Amp-hour counts resume from the last EEPROM save for bays still occupied. |
| Outage over 15 minutes | Counts start fresh. |
| Battery pulled | Bay shows empty after 2 seconds. Final counts are logged. |
| Sensor cable pulled | Those three bars blink magenta. They recover within 5 seconds of reconnecting. |
| PC plugged in | No reset, as long as the RESET capacitor is fitted. |

Counts are saved to EEPROM every 5 minutes while charging and shortly after any state change. Plug the monitor into the same power strip as the chargers so they always go down together.

One known gap. If someone swaps a battery during a short outage, the new battery inherits the old count.

## 12. Commissioning

Do these in order. Do not connect chargers until step 5.

1. **Hub on the bench.** Wire the Nano, mux, clock, and logger. Power from the 5 V supply. Run `python pit_monitor.py settime`. Confirm `?` reports the clock.
2. **One lightbar.** Connect a single bar. It should show one blinking magenta pixel, since no sensor is attached yet.
3. **One sensor module.** Plug a module into mux channel 0. The matching bars should change to one dim blue pixel.
4. **All lightbars.** Wire the full chain. Run `identify 1` through `identify 15`. Each command should blink the bar at that bay. If the wrong bar blinks, fix `BAY_CHAIN_POS`. If a bar fills from the top, flip its entry in `BAY_DIN_TOP`.
5. **One charger lead.** Wire one bank through its sensor. Check the ground reference voltage as described in 6.1 before fitting the 100 ohm link. Plug in a battery and watch the live view. Voltage should read within about 0.1 V of a multimeter.
6. **Trace the leads.** Plug a battery into one bay at a time. Note which bay the live view reports. Edit `SENSOR_BAY` until the reported bay matches the real one for all 15.
7. **Full cycle.** Charge one partly used battery from start to finish with the live view running. Use the result to tune thresholds.

## 13. Tuning

All values are in `config.h`.

| Value | Tune it if |
|---|---|
| `V_FULL` | Healthy batteries blink amber after charging. Lower it slightly. |
| `I_BULK` | The bar jumps to 75 percent too early or too late |
| `V_BULK_LO`, `V_BULK_HI` | The bar starts too high or stalls before absorption |
| `I_CHARGING` | Bays turn green while the charger is still finishing |
| `BRIGHTNESS` | Bars are hard to see under venue lighting. The supply has headroom. |

If the chargers run in AGM mode, they charge to a higher voltage. Raise `V_BULK_HI` to match what you observe.

## 14. Troubleshooting

| Symptom | Likely cause |
|---|---|
| All bars dark | No 5 V, or the data line is open before the first bar |
| Bars dark from one point onward | Broken data joint between the last lit bar and the first dark one |
| Three bars blink magenta | That charger's module cable is unplugged or its mux channel is wrong |
| One bar blinks magenta | That INA260 has the wrong address jumper or a bad joint |
| All 15 blink magenta | Mux not answering. Check SDA, SCL, and mux power. |
| Bar blinks amber | Battery connected but charger is not charging. Check the charger for an error or standby. A deeply drained or failed battery also does this. |
| Bar on the wrong bay responds | `SENSOR_BAY` is wrong for that lead |
| Bar fills downward | `BAY_DIN_TOP` is wrong for that bay |
| Flicker or wrong colors far from the supply | Voltage drop. Check trunk connections and the capacitor. |
| Log has no timestamps | Clock not set, or the coin cell is dead |
| SD card empty or garbled | Baud mismatch. Check `config.txt` and the RX divider. |
| Upload fails | RESET capacitor still fitted, or wrong bootloader option |
| Nano reboots when the PC connects | RESET capacitor missing |

## 15. Known limits

- The percentage is an estimate.
- Battery health is not measured.
- Bay equals battery only if people return batteries to their own bays.
- The Nano is near its RAM limit. Large new features need a bigger controller.
- EEPROM is rated for about 100,000 writes. At one save per 5 minutes of charging, that is roughly a year of continuous charging time.
- Nothing here has run on real hardware yet.

## 16. Future work

- **Lightbar mounts.** One printed part per bay, mounted vertically on the rack's vertical rails. Target about 16 mm wide, 60 mm tall, 8 mm thick, with a thin white front wall as a diffuser. Measure the rail face and a real stick before modeling.
- **Sensor plates.** One printed plate per charger to hold three INA260 boards.
- **NFC battery ID.** A reader in each bay would remove the fixed-bay assumption. The steel rack and the lead in the batteries cut NFC range, so prototype one bay with a PN532 reader and on-metal tags before committing.
- **ESP32 upgrade.** If NFC goes ahead, move to an ESP32 for memory, storage, and Wi-Fi. It needs a level shifter on the LED data line.

## 17. Repository map

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | This guide |
| `firmware/batt_monitor/batt_monitor.ino` | Firmware |
| `firmware/batt_monitor/config.h` | All site settings and bay mapping |
| `tools/pit_monitor.py` | Pit PC tool |
| `sdcard/config.txt` | OpenLog settings, copy to the card |
