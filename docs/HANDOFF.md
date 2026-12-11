# Gompei Power System Guide and Handoff

Gompei Power is Team 190's pit battery system: the charge monitor on the rack and the desktop app that goes with it. This is the single source of truth for it. Read it top to bottom once. After that, the Troubleshooting and Commissioning sections are the ones you will come back to.

## 1. Status

| Item | State |
|---|---|
| Electrical design | Hub built on the bench: Nano, mux, clock, OpenLog and lightbars. Four of five sensor pods built and reading on mux channels 0 to 3, with chargers and batteries on some. |
| Firmware 2.15 | Compiles for the ATmega328P. Passes its simulated-rack tests. Running on the bench with four pods. Version history is in section 8. |
| Desktop app | Used with the monitor over USB on the bench. Not yet used at a live event, so the Match13, Blue Alliance and Nexus links have only been tested against sample data. |
| SD logging | Works. The last SD check reported no reply on D4, so check the TXO to D4 wire. |
| Soak test | Not done yet. See the last commissioning step before leaving it to run unattended. |
| Command-line tool | Updated for the new log columns. Serial features untested. |
| Lightbar mounts | Concept only. No CAD yet. |
| NFC battery ID | Not started. See Future Work. |

Treat every threshold and timing value as a starting guess until someone watches a full charge cycle on real hardware.

## 2. What it does

The chargers sit at the back of the battery rack, so nobody can see their status lights. This system puts a lightbar beside each of the 15 battery bays. Each bar shows whether that battery is charging, how far along it is, and when it is ready.

During a competition the top light of each bar can also show the match order: light blue on the battery to use next, purple on batteries already used, steady white on the two cart backups. Ahead of our match a white light climbs the bar of the battery to take, and the rack celebrates when we win. Red that is ignored starts blinking, and the rack dims itself overnight.

It keeps a log on a microSD card. A desktop app on the pit PC can plug in over USB to watch the rack, say which battery is in which bay, set the match order, plan batteries from match forecasts, follow the live queue, track how much each match takes out of a battery, and run a pit display modeled on PitFUSION.

The PC is optional. Everything the app sets is stored in the monitor, so the lights, the match order, and the log carry on with the PC unplugged.

It does not control charging. The NOCO chargers do all of that on their own. If the monitor loses power or breaks, every battery keeps charging normally.

## 3. How it works

The NOCO GEN5X3 has no data output. So the monitor measures each charger lead directly.

An INA260 sensor sits in the positive wire between each charger bank and its battery. It reports the charge current and the battery voltage. The Arduino reads all 15 sensors four times a second and works out the charge phase from those two numbers.

| Phase | Current | Voltage | Lightbar | Log state |
|---|---|---|---|---|
| No battery, none set to the bay | Zero | Near zero | One dim white pixel | EMPTY |
| Its battery is out | Zero | Near zero | That battery's red and white pattern on the lower seven pixels, dimmer than usual | EMPTY |
| Just plugged in | Zero, waiting for the charger | Battery present | A dim white dot sweeping up and down | CHECK |
| Not charging | Under 0.3 A | Battery present but under 12.7 V, or no current since it went in | All red, blinking after five minutes | IDLE |
| Bulk charge | Near 5 A | Rising from 12 V toward 14.4 V | Yellow meter filling up, top pixel blinking | CHARGING |
| Absorption | Tapering toward zero | Held near 14.4 V | Whole bar slow-blinking orange | TAPER |
| Full | Under 0.3 A | Above 12.7 V | Solid green | FULL |
| Sensor fault | Three failed reads in a row | | One blinking magenta pixel | FAULT |

A battery that was just plugged in shows a dim white dot sweeping up and down until its charger pushes current. A working NOCO always pushes some current into a new battery, even a full one. So a battery that gets none within a minute (`CHECK_S`) turns red, and stays red even when it is full. That catches a dead charger bank that would otherwise look green. Batteries already in the rack when the monitor starts are not checked, since their chargers may have finished long before. Red that stays means the charger is not charging it, and after five minutes it starts blinking so it gets noticed.

Two more effects come from the desktop app. The match alert is a white light climbing the bar of the battery for our next match, until that battery is pulled. The win celebration is three crimson fountains and a white flash across the whole rack.

The top pixel of a bar is kept for one light at a time, in this order: a manual mark, a cart backup (steady white), then the match order (light blue next, purple used, dark waiting). A bar with none of these uses all eight pixels for charging.

On power-up a crimson wave runs across the rack for two seconds. It is skipped when the monitor restarts for any reason other than power coming on, such as the PC opening the USB port.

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
| 15 | 100 ohm resistor, 1/4 W | Ground reference links. Almost no current flows, so 1/4 W is plenty. |
| 2 | 330 ohm resistor | LED data line, and the top of the logger RX divider |
| 1 | 680 ohm resistor | Bottom of the logger RX divider |
| 1 | 1000 uF 10 V capacitor | LED supply smoothing |
| 1 | 10 uF capacitor | Blocks PC auto-reset, removable |

## 6. Wiring

### 6.1 Charger leads, repeat for all 15 banks

| From | To | Notes |
|---|---|---|
| Charger positive | INA260 VIN+ | Cut the positive lead on the charger side of the NOCO fuse |
| INA260 VIN- | The rest of the positive lead: through the NOCO fuse to the bay connector (SB120) positive | Leave the fuse where NOCO put it, near the battery end |
| Charger negative | Bay connector negative | Runs straight through |
| Charger negative | Logic GND through 100 ohm | 22 AWG sense wire |

**Keep the fuse between the sensor and the battery.** The danger in a short is the battery, which can push hundreds of amps; the charger limits itself to 5 A. A fuse next to the battery protects everything on the charger side of it, and that now includes the sensor pod and its wiring. So the order on the positive lead is charger, sensor, fuse, SB120, battery. Do not move the fuse up to the charger end: the sensor pod would then sit unprotected on the battery side.

The fuse is in the measured path, so its few milliohms show up in the resistance reading and, while charging, as a few hundredths of a volt. Every battery in that bay sees the same, so comparisons still hold. Changing a fuse can shift that bay's resistance readings by a milliohm or two, well inside what the wrong-battery check allows.

The 100 ohm links give the sensors a ground reference so they can read voltage. The resistor limits current if two bank negatives ever sit at different potentials. Before tying them in, confirm with a multimeter that there is no voltage between any two bank negatives while charging.

Orientation matters. VIN+ faces the charger and VIN- faces the battery.

### 6.2 Sensor modules

Each pod holds three INA260 boards. All three share 5 V, GND, SDA, and SCL, and one 4-wire cable runs back to the hub. On each board, VIN+ and VIN- carry the charge current. VCC and GND power the chip and are its voltage reference. Alert is not used.

A pod without its 5 V feed can still answer a scan, powered weakly through the I2C pull-ups, but it cannot keep reading. Loose header pins and crimps did exactly this on the bench, and reseating them fixed it. Use locking, keyed connectors where you can, add strain relief, and wiggle each pod cable while watching the app's Sensor map dots.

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
| D1 (TX) | 330 ohm resistor to logger RXI. 680 ohm resistor from RXI to GND, so RXI sees about 3.3 V. |
| D4 | Logger TXO, optional. The clock and SD check and the hardware check use it to confirm the SD card. |
| RESET | 10 uF capacitor to GND, positive leg on RESET, on a removable jumper |

Mux channels SD0/SC0 through SD4/SC4 go to chargers 1 through 5. Leave the mux address jumpers open for 0x70.

Never connect the logger TXO pin to D0 (RX). That pin belongs to the USB link. TXO to D4 is safe. The logger's 3.3 V output reads as high on the Nano without a divider.

### 6.4 I2C address map

| Address | Device | Where |
|---|---|---|
| 0x70 | TCA9548A mux | Main bus |
| 0x68 | DS3231 clock | Main bus |
| 0x40, 0x41, 0x44 | INA260 | Behind each mux channel 0 to 4 |

### 6.5 Lightbars

Power is parallel. A 5 V and GND bus runs across the top of the rack, one riser pair drops down each column, and every bar taps both. Put the 1000 uF capacitor across 5 V and GND where the trunk first reaches the bars.

Data is a single daisy chain. It runs down column 1, up column 2, and down column 3. Each bar takes data in at DIN and passes it on from DOUT. The wiring sketch is on the Diagram tab of the cost sheet.

Every bar is mounted the same way up, with DIN at the top. In column 2 the data still runs from the bottom bar up, so each bar's DOUT runs up to the top of the bar above it.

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
| `SENSOR_BAY` | Which bay each charger bank feeds, until the app sets its own map. It starts as one pod per row: mux channel 0 covers bays 1, 6 and 11, channel 1 covers 2, 7 and 12, and so on, bank 1 in column 1. |
| `BAY_CHAIN_POS` | Where each bay's bar sits in the LED data chain |
| `BAY_DIN_TOP` | Whether that bar's DIN end is at the top |

`SENSOR_BAY` ships as a placeholder. The easier way to fix it is the **Sensor map** card on the app's Monitor screen. Each mux channel has a "Feeds" choice that moves its whole pod to a row of the rack, like row 3 for bays 3, 8 and 13, and a bay choice for each of its three sensors. Picking a bay that another sensor already feeds swaps the two. The monitor saves the map in its own EEPROM block, so it survives restarts and reflashing, and `SENSOR_BAY` is only the starting point. "Back to the map in config.h" undoes it. A dot beside each sensor shows whether it is reading right now. It comes from the same state as the rack and the light bars, so a red dot always matches a bay showing a sensor fault.

The monitor cannot tell batteries apart. It knows a battery by the bay it sits in. The desktop app tells it which battery that is, and from then on the monitor assumes whatever comes back to that bay is the same battery. Return each battery to its own bay, or update the bay in the app when you move one.

To help with that, every battery has its own pattern of red and white lights. While a battery is out, its bay shows that pattern on the lower seven pixels of the bar. The pattern is dimmer than the lights of a bay with a battery in it. The battery's sticker shows the same pattern (see Battery stickers in section 10). Match the sticker to the bar to find its bay. The pattern comes from the battery's number, from one table that the firmware (`BATT_PATTERNS` in `batt_monitor.ino`) and the app (`desktop/src/lib/patterns.ts`) share, and a test checks that the two match. Simple patterns come first, and the first ten differ from each other in at least three lights. Every pattern has at least two red and two white lights, so it never looks like a solid red bar. There are 112 patterns, so batteries past No. 112 repeat one, and the app warns when two in the catalog share a pattern. The top pixel stays free for a mark.

## 8. Firmware

Source is in `firmware/batt_monitor`. All site settings are in `config.h`. The sketch itself should rarely need editing.

**Build and upload**

1. Install the Arduino IDE and the Adafruit NeoPixel library.
2. Open `batt_monitor.ino`. Select board Arduino Nano and processor ATmega328P. Clones often need the Old Bootloader option.
3. Pull the 10 uF capacitor off RESET. Upload fails with it fitted.
4. Upload and wait for "Done uploading", then refit the capacitor. An upload cut short leaves a monitor that only plays the startup animation or prints junk. Upload again.

Change `FW_VERSION` in both `config.h` files whenever the firmware changes, and only then. The app shows it on the Monitor screen.

The build uses about 27.3 KB of 30.7 KB flash and about 1.7 KB of 2 KB RAM, counting the LED buffer. RAM is the tight resource. Avoid adding libraries that allocate buffers.

The first boot of a new EEPROM layout clears what the monitor had stored: battery ids per bay, the match order, marks, brightness, quiet hours, cart backups and the stored sessions. Version 2.2 has a new layout, so after flashing it, connect the app and set the bays again; the app sends its cart backups by itself. The app's catalog and history are not affected. Collect the stored sessions with the app before flashing. Version 2.2 also keeps eight spare bytes in the settings block, so a future setting can be added there without another wipe.

**Versions**

| Version | Change |
|---|---|
| 2.2 | New EEPROM layout. The last version that clears stored settings. |
| 2.3 | Clock and SD check (`V`) and I2C scan (`D`) |
| 2.4 | Sensor map (`P`), set from the app |
| 2.5 | Starting map is one pod per row |
| 2.6 | Frees a stuck I2C bus on its own |
| 2.7 | Rides through brief read glitches. I2C at 50 kHz. |
| 2.8 | A sensor coming back from a fault gets the same allowance |
| 2.9 | Finds which pod holds the bus and keeps it off the bus. Mux switched off between rounds. |
| 2.10 | The scan sets up and reads each sensor the way the monitor does |
| 2.11 | Column 2 bars mounted right side up, like the others |
| 2.12 | An empty bay shows its battery's red and white pattern |
| 2.13 | That pattern is dimmer, so a bay without its battery is easy to tell apart |
| 2.14 | Serial at 9600 baud, the OpenLog's default. The app and `sdcard/config.txt` changed to match. |
| 2.15 | A new battery shows a sweeping dot until its charger pushes current. One that never gets any shows red, even when full. |

**Clock and SD check**

The app's Monitor screen has a **Check the clock and SD card** button. It sends `V`. The monitor stops for 4 to 10 seconds while it checks. Then it shows the results on every bar for 3 seconds before going back to the charge display.

| Light | Green | Yellow | Red |
|---|---|---|---|
| Second from the top, clock | Answers and ticks | Answers but lost its time or stands still. Check the coin cell. | Does not answer at 0x68. Check its wires. |
| Third from the top, SD logger | Card ready | No reply. Usually the TXO to D4 wire is missing. | Logger runs but cannot open the card. Reseat it or reformat it FAT32. |

The results print as `# hw,clock,OK,sd,OK` and show on the Monitor screen. The clock value is `OK`, `NO ANSWER`, `LOST TIME` or `STOPPED`. The SD value is `OK`, `CARD FAILED`, `NO REPLY`, `OFF` or `SKIPPED`. A clock that lost its time reads `OK` once the app sets it.

The SD check sends the logger its escape (three ctrl-Z), then `reset`. The logger restarts and prints `12<`. The 1 means it is running and the 2 means the card opened. The Nano listens on D4 by polling, so it needs no extra RAM. Without the TXO wire nothing comes back and the check reports `NO REPLY`. The restart starts a new LOG file. Set `SD_CHECK` to false in `config.h` to skip the SD part.

At power-up only the quick part runs. It asks the clock if it answers and if it ever lost its time, which takes no noticeable time. The SD value is the result of the last full check, saved in the clock's spare alarm 2 register. It reads `SKIPPED` until the first full check, or when the clock does not answer.

**I2C scan**

The Monitor screen's **Scan the I2C bus** button sends `D`. It lists every address that answers, on the main bus first, then on each mux channel. Each channel should show 0x40, 0x41 and 0x44 for its charger's three sensors, and any missing one is marked. The main bus should show the clock at 0x68, and the mux line says whether it answers at 0x70. With `USE_MUX` false, a sensor wired straight to the Nano shows on the main bus. Each sensor that answers is also set up and read 20 times, the same steps the monitor takes when it reads it. If any of those tries fail, the scan shows the share, like "answers, 35% of reads failed". A healthy sensor fails none. Failed reads from a chip that answers point at its 5 V, ground or a weak data line, more than a missing chip. The scan is a snapshot, so the Sensor map dots show what is reading now. The scan takes well under a second unless the bus is jammed.

**Read glitches.** One failed reading does not show a fault. The monitor sets the sensor up again on the next pass, a quarter second later. Only `FAULT_AFTER` failures in a row, three by default, turn the bay to a sensor fault. A bay already showing a fault is tried every `RETRY_MS`. Once it reads again, it gets the same allowance while it comes back. I2C runs at `I2C_HZ`, 50 kHz, which is more forgiving on long pod cables than the standard 100 kHz.

**Stuck bus.** Plugging a pod in with the power on can catch a chip mid-message. It then holds SDA low and nothing on the bus answers, the clock and the mux included. Before every round of readings, and before a scan, the monitor checks both lines. If one is held low, it pulses SCL up to nine times until the chip lets go, sends a stop and restarts I2C. It prints `# i2c,cleared` when that works. It also checks right after reading each mux channel, so a pod that holds the bus is freed before the next channel and named, as `# i2c,cleared,ch,1`. The first time counts as a glitch. If the same pod does it again, its three bays show a sensor fault and the pod only gets every fourth retry, about every 20 seconds, until it reads cleanly. A channel whose sensors all show a fault stays switched off between retries, and every channel is switched off after each round, so the clock never shares the bus with a pod. The Monitor screen's I2C card counts these per channel. A line shorted for good stays faulted without filling the log. Unplug pods with the power off anyway.

**Design notes worth knowing**

- The INA260 and DS3231 are read with raw `Wire` calls. Library objects for 15 sensors would not fit in RAM.
- `strip.show()` blocks interrupts for a few milliseconds. That makes `millis()` run a few percent slow. The amp-hour count uses the DS3231 for timing so it stays accurate. Without a working clock, amp-hours read a few percent low.
- For the same reason the firmware holds the LED frame while a serial command is arriving, and for 80 ms after any serial byte. The app sends one wake-up byte, waits, then sends the command.
- State changes are debounced. A bay needs 2 seconds to change state, 4 seconds to go from empty to red, 10 seconds to be called full, and 30 seconds to drop from charging or full to red.
- The percentage never counts down during a charge. Low current only counts as taper once the voltage is above `V_TAPER`, so a charger easing in does not jump the bar ahead.
- A reading above `V_MAX` counts as an empty bay. A charger flashes near 19 V for a moment when its battery is pulled, and without this the bar showed taper for a few seconds.
- Everything the app can change lives in one small block of EEPROM: battery id per bay, match order, manual marks, brightness, quiet hours, cart backups.
- That block and the counter checkpoint are each stored twice with a checksum. A save overwrites the older copy. If power dies mid-save, the other copy is used.
- The time is parked in the DS3231 alarm registers every 10 seconds. Those four bytes are kept alive by the coin cell and never wear out. After a restart they tell the firmware how long the power was out.
- Resistance is read in the first instant a charger pushes full current into a freshly plugged-in battery: the voltage jump divided by the current. It includes the leads and the connector, so it is rough. Compare a battery with its own past readings.
- Quiet hours come from the clock. The idle dim comes from the last state change or command; the app's polling (`L`, `?`, `G`, `H`) does not count, so a connected PC does not keep the rack bright all night.

**Serial commands at 9600 baud**

Every command that changes something answers with a line showing the new state. The app checks that answer and sends the command again if it does not match.

| Command | Action | Answer |
|---|---|---|
| `?` | Print firmware version, boot count, clock, and newest session number, then the last clock and SD check | `# fw,...` and `# hw,...` |
| `V` | Check the clock and SD card. Takes 4 to 10 seconds. | `# hw,...` |
| `P 13 14 15 4 5 6 ...` | Set the bay each sensor feeds, 15 bays in sensor order (channel 0 bank 1 first). A map that skips or repeats a bay is refused. `P 0` goes back to `SENSOR_BAY`. `P` alone just prints it. | `# map,...` |
| `D` | Scan the I2C bus: the main bus with every mux channel off, then what each channel adds. Addresses are hex. Each sensor is set up and read 20 times. `/35` after its address means 35 percent of those tries failed, and `?` means all of them. | `# i2c,mux,1`, `# i2c,main,68`, `# i2c,ch,0,40,41/35,44` for each channel, then `# i2c,end` |
| `T 2026-11-12 14:30:00` | Set the clock | `# time set,...` |
| `L` | Start or extend live output for 60 seconds | `# live on`, then `L` lines every 2 seconds |
| `I 7` | Blink bay 7 white for 15 seconds. `I 0` stops. | `# identify,7` |
| `G` | Print all stored settings | The `# bays`, `# order`, `# marks`, `# set` and `# backups` lines |
| `A 7 12` | Battery 12 is now in bay 7. Id 0 clears the bay. A battery can only be in one bay. | `# bays,` then 15 ids |
| `O 3,7u,1` | Set the match order by bay. `u` marks a bay as used. `O` alone clears it. | `# order,flags,next bay,` then the list |
| `F 1` | Flags, added together. 1 = order lights on. 2 = a used battery rejoins the order when full. 4 = the next light skips batteries that are not full. | `# order,...` |
| `C 7 6` | Manual mark on bay 7 in color 6. Color 0 turns it off. Bay 0 means every bay. | `# marks,` then 15 colors |
| `B 60` | Brightness, 5 to 255 | `# set,60,22,6,0`: brightness, quiet from, quiet to, dimmed now |
| `Q 22 6` | Quiet hours from 22:00 to 06:00. `Q 0 0` turns them off. | `# set,...` |
| `M 7 900` | Match alert on bay 7 for up to 900 seconds. It stops early when that battery is pulled. `M 0` stops it. | `# alert,7`, then `# alert,0` when it ends |
| `W` | Play the win celebration, about two and a half seconds | `# win` |
| `K 7 12` | Batteries 7 and 12 are the cart backups: a steady white top light while they sit in the rack, and never picked as next. `K 0 0` clears. | `# backups,7,12` |
| `H 12` | Replay stored sessions newer than number 12 | `X` lines, then `# sessions,` and the newest number |
| `Z` | Play the startup animation | None |

Mark colors are 1 white, 2 red, 3 orange, 4 yellow, 5 green, 6 light blue, 7 blue, 8 purple, 9 pink. Battery ids run from 1 to 250.

**Testing without hardware**

`firmware/test/run.sh` compiles the sketch for the PC and runs it against a simulated rack: 15 sensors behind the mux, the clock, the EEPROM, the LED chain, and batteries that charge. It needs only `g++`. The tests check the lightbar colors and the serial log through charge cycles, faults, the match order, every command, and power cuts, including a cut after every single EEPROM byte of a save. Run it after any firmware change.

`firmware/test/run.sh transcript` refreshes the sample output that the desktop app's tests read.

## 9. Logging

The OpenLog records everything the Nano prints. It starts a new file each time it powers up. Copy `sdcard/config.txt` to the card. It runs the logger at 9600 baud, the OpenLog's own default, so a logger that falls back to its defaults still matches the Nano. It also sets ignoreRX, so the logger never does an emergency reset when its RXI line sits low at power-up. Check that file against the SparkFun hookup guide if the logger writes garbage.

Use a card of 32 GB or less, formatted FAT32.

Each data line is a complete CSV record.

| Field | Meaning |
|---|---|
| tag | E for a state change, S for a periodic sample, L for live output |
| time | Clock time, blank if the clock is not set |
| boot | Boot counter, goes up by one every power-up |
| up_s | Seconds since boot, approximate |
| bay, charger, bank | Location |
| state | EMPTY, CHARGING, TAPER, FULL, IDLE, FAULT |
| volts, amps | Filtered readings |
| pct | Estimated percent |
| ah | Amp-hours returned since this battery was inserted |
| charge_min | Minutes spent charging since insertion |
| full_min | Minutes since the bay turned full |
| batt | Battery id assigned to the bay, 0 if none |
| q | Place in the match order. `-` not in it, `Q` waiting, `N` next, `U` used |
| v0 | Voltage when the battery was plugged in, before the charger started. 0.00 if not caught |
| ir_mohm | Rough resistance in milliohms, from the start of charging. 0 if not measured |

Lines starting with `#` are status messages and answers to commands. They record every change to the battery ids and the match order, and a `# order` line each time the light blue moves.

Charging bays log every 30 seconds. Every occupied bay logs every 5 minutes. Every state change logs right away. The line written when a battery is removed carries its final counts.

**Session lines**

When a battery leaves its bay the monitor also writes one summary line.

`X,seq,end,batt,bay,full,ah,charge_min,v0,rest_v,ir_mohm`

| Field | Meaning |
|---|---|
| seq | Session number, counts up forever |
| end | Clock time it left, in seconds since 2000-01-01. 0 if the clock was not set |
| batt, bay | Battery id and bay |
| full | 1 if it reached full |
| ah, charge_min | Charge returned and minutes spent charging |
| v0 | Voltage when it was plugged in |
| rest_v | Voltage after sitting at full for an hour. 0.00 if it left sooner |
| ir_mohm | Rough resistance in milliohms, 0 if not measured |

A stay only counts as a session if the battery charged for at least a minute or reached full.

The newest 20 sessions are also kept in the monitor's EEPROM. The desktop app collects them each time it connects, so nothing is lost when the PC was not there. The SD card holds every session ever logged, and the app can import the card's files.

The most useful long-term signals per battery are amp-hours returned per charge, the voltage it comes back at, and resting voltage an hour after full. A battery that takes fewer amp-hours over the season after similar use is fading.

## 10. Desktop app

The app is in `desktop/`. It runs as a desktop program on Windows, macOS, and Linux. The same page also runs in Chrome or Edge.

**Run it**

Install Node.js 22.12 or newer, then:

```
cd desktop
npm install
npm run app
```

**Desktop shortcut on Windows**

Once, from the `desktop` folder:

```
npm run shortcut
```

This puts "Gompei Power" on the desktop and in the Start menu, and removes the old "Pit Batteries" shortcut if there is one. It opens the app with no terminal. Opening it again while it is running brings the window forward instead of starting a second copy. After pulling new code, run `npm install` and then `npm run build` once, so new packages are installed and the shortcut opens the new version. If you forget `npm install`, the build stops and says so.

The app was called Pit Batteries before it became Gompei Power. Its saved data (catalog, history, settings, API keys) stays in the same "Pit Batteries" folder in the user's app data, on purpose, so nothing is lost by the rename. Backups made under either name restore in both.

`npm run dist` builds a standalone installer into `desktop/release` instead, which also makes a desktop shortcut and does not need Node.js on the PC it is installed on. Build it on Windows. `npm run dev` serves the page at http://localhost:5190 for Chrome or Edge.

Plug the monitor into the PC and press Connect. The app finds the monitor again by itself the next time. It sets the monitor's clock on every connect.

To try it with nothing plugged in, press "Try the demo rack". The demo runs sixty times faster than real life and keeps its own catalog and history.

**Screens**

| Screen | Use |
|---|---|
| Rack | The 15 bays as they sit on the rack, with the same lights. Hover a bay for the battery's details: live readings, health and strength, history, and the match it is down for. Warns when a bay's resistance does not fit the battery set to it. Click a bay to choose its battery, see live voltage and current, blink its bar, or set a mark light. |
| Match Order | Two modes, plus the cart backups. **List**, the default: build the order for the day by hand, drag to reorder, mark batteries used, or let the app suggest an order, and switch the order lights, skipping, and reuse on and off. **Match plan**: pull the event's matches from Match13 and plan which battery runs each of our matches, strongest batteries in the hardest matches. |
| Batteries | The catalog. One entry per battery with name, year, notes, load tests, and where it is. Shows charge history, trends, resistance, the matches it ran, and warning signals for each. Prints battery stickers. The season report starts here. |
| Cards | Every battery as a trading card, with an overall rating, tier, role and eight stats, and the season recap. See Battery cards below. |
| History | Every finished charge, and every match with the battery that ran it and the charge it used. Import SD card logs, export CSV, back up and restore. |
| Monitor | Connection, brightness, clock, the event and its data keys, the rack effects (match alert, win celebration, quiet hours), a key to every light the rack can show (charging, top lights, whole-bar and whole-rack effects), and a serial log. |
| TV Mode | A pit display for a TV or the laptop, as its own tab, modeled on PitFUSION. "Full screen" in its footer fills the screen with it. |

**Who keeps what**

| Kept in the monitor | Kept on the PC |
|---|---|
| Battery id in each bay | Battery names, years, notes |
| Match order and used marks | Session history, and which battery ran which match |
| Mark lights, brightness, quiet hours | The event, the last data loaded for it, plan settings |
| The cart backups, sent from the app | The cart backup picks, sent to the monitor on every connect |
| The newest 20 sessions | Match13, Blue Alliance and Nexus keys, encrypted |

Use History, Back up, to move the catalog and history to another PC.

**Event data**

The event comes from three services. Any one works alone; all three is best. Set them up on the Monitor screen, or in Match plan mode.

| Service | Gives | Key |
|---|---|---|
| [Match13](https://www.match13.com) | A forecast and xP rating for every match, which the match plan needs | Your match13.com account page |
| [The Blue Alliance](https://www.thebluealliance.com) | Real match times, results, rankings, and the event's livestreams. The win celebration needs it. | A read key from your thebluealliance.com account page |
| [Nexus](https://frc.nexus) | The live queue: what is on the field, on deck and queuing, when our match queues, announcements and parts requests. The same feed PitFUSION uses. | A key from frc.nexus |

Keys are stored in the desktop app's own folder, encrypted with Windows' account protection (Keychain on macOS), and only ever sent to their own service. The app asks each service only for the few things it needs.

Type the event key, the one The Blue Alliance uses, such as `2026mabos`, and press Load event. It refreshes once a minute after that, in either Match Order mode, and the Nexus queue every 15 seconds. If Nexus files the event under another key, the app finds it from FIRST's event code, as PitFUSION does.

**Reading the Nexus queue.** The app follows the rules PitFUSION learned at real events. A played match stays "On field" in Nexus forever, so the last one at "On field" is the match really on the field, and everything before it has been played. With nothing queuing, nothing is live: a break (named when Nexus says which), the event not started, or a playoff bracket gap. When a queue time comes due without a queue call, Nexus replaces it with its own clock; the app shows that as "expected soon" instead of a time. Practice matches are left out.

**If the PC loses power or internet.** The app saves the event and the last data it loaded. When it starts again it picks the event straight back up from that copy, reconnects to the monitor by itself, and reopens the tab it was on. Alerts already sent and wins already celebrated are remembered, so nothing repeats. With no internet it keeps working from the saved data and says how old it is. While the data is stale, any match more than eight minutes past its time is taken as played, so the next match and its alert still move on. It catches up as soon as the internet is back.

The app only reconnects by itself to the USB adapter the monitor was last on, or to the only USB serial port there is. With several, press Connect and pick.

**Match alert**

Ahead of our next match, the app tells the monitor which battery is going: a white light climbs that battery's bar until it is pulled. It starts 15 minutes ahead by default; change that on the Monitor screen. With Nexus it counts from our queue call, and starts straight away when our match is queuing or on deck. Without Nexus it counts from the match time from The Blue Alliance, or an estimate from Match13. The battery is the plan's choice in Match plan mode, or the rack's next battery (the light blue one) in List mode. Each match is alerted once.

**Win celebration**

When The Blue Alliance posts a win for us, the rack plays the celebration. Only wins from the last 20 minutes count, so starting the app later in the day does not replay old ones. "Play it" on the Monitor screen shows it on demand.

**Quiet hours**

Set on the Monitor screen, stored in the monitor. A fresh monitor starts with quiet hours from 22:00 to 06:00, set by `QUIET_FROM_DEFAULT` and `QUIET_TO_DEFAULT` in `config.h`. Quiet hours need the clock. Inside the hours the rack runs at a sixth of its brightness. It also dims after three hours with nothing charging and no changes. Anything that needs eyes wakes it: a battery going in or out, a command from the app, an identify or a match alert.

**Cart backups**

Pick up to two backup batteries on the Match Order screen. They are meant to stay on the cart, fully charged, for the whole event. The match plan, "Suggest an order" and the rack's next light never use them. The app sends them to the monitor, which keeps them through power cuts: while a backup charges in the rack its bar shows a steady white top light, in whichever bay it is in. TV mode marks them too. If one does get used, charge it in the rack and put it back on the cart.

**Match order**

1. Put batteries in the order on the Match Order screen. Position 1 is used first.
2. Switch on "Show the order on the rack". Each bar in the order now uses its lower seven pixels for charge status and its top pixel as the order light. Bars not in the order keep all eight pixels for charging.
3. The first battery in the order that is in its bay gets a pulsing light blue pixel.
4. Pulling that battery moves the light blue on straight away.
5. A battery in the order counts as used once it has been out of its bay for one minute. Pulling one and putting it back within the minute does not use it. This all happens in the monitor, so it works with the PC unplugged.
6. When a used battery comes back to its bay it shows a purple pixel above its charge meter.
7. "Reset used" on the Match Order screen clears the purple marks. With "Reuse batteries once they are full again" switched on, a used battery clears itself and joins the back of the line when it finishes charging.

**Strict or skip.** By default the light blue follows the order strictly. If the next battery is still charging, the bar under the blue pixel shows that, and the app shows a "not full yet" warning. With "Skip batteries that are not full yet" switched on, the light goes to the first full battery in the order instead. If none are full, it falls back to the first one in the rack.

Batteries whose sensor is not answering are never picked.

A manual mark light set from the Rack screen takes over the top pixel of that bar until it is turned off. A purple mark looks the same as a used battery, so avoid it while the order lights are on.

**Match plan mode**

The Match Order screen opens in List mode, the plain hand-built order. Switch it to Match plan at the top right to plan from [Match13](https://www.match13.com): the app pulls the event's matches and forecasts and decides which battery goes in the robot for each of our matches.

The planner only drives the rack in Match plan mode. In List mode it never changes the rack's order, even with "Keep the rack in step" switched on. Switching back to List leaves the rack with whatever order it had, ready to edit by hand. The app remembers which mode was in use. The event data itself refreshes in both modes, since the match alert, TV mode and the win celebration use it.

The plan needs a Match13 key (see Event data). Match13 does not answer web pages, so this mode needs the desktop app. "Try a sample event" works anywhere and needs no key.

At an event:

1. Type the event key, the one The Blue Alliance uses, such as `2026mabos`. "Find 190's events" lists the team's events for the season.
2. Press Load event. The plan refreshes every minute after that, so played matches drop off and new playoff matches appear.
3. Check the plan. Pick a battery by hand on any row to override it; the rest of the plan works around that choice. Switch a battery off in the strength list to leave it out.
4. Press "Put the plan on the rack" with the monitor connected. The rack's match order becomes the planned batteries in the order they are next needed, with the order lights on. "Keep the rack in step" does this again whenever the plan changes, such as after each match.

How it decides:

| Part | Rule |
|---|---|
| How hard a match is | Our alliance's chance to win from Match13's forecast. "Hardest first" ranks the lowest chance first. "Closest first" ranks matches nearest 50 percent first, where a battery is most likely to change the result. |
| Playoffs | With "Playoffs come first" on, every playoff match outranks every qual. |
| Battery strength | 0 to 100, from the charge logs: health signals count half, average resting voltage of the last three charges counts 30 percent, and age counts 20 percent. With a load test from the last year, the test counts 30 percent and the others shrink to 35, 20 and 15. Batteries with no history score in the middle. Matches run play no part, so a battery that sat out an event loses nothing. |
| Assignment | The most important match gets the strongest battery that can be charged in time, then the next, and so on. Each battery gets a fair share of the matches, so the strongest are saved for the hard ones. |
| Charged in time | A battery is never planned for two matches closer together than the recharge time, 75 minutes by default. With the monitor connected, a battery still charging is planned as ready in proportion to how far along it is, and a battery out of the rack is planned as needing a full charge. |
| Times | Real times from The Blue Alliance when its key is saved. Otherwise estimated at 7 minutes a match, plus 60 minutes before playoffs; both numbers can be changed on the screen. |
| Cart backups | Never planned. |

A row warns when no battery can be fully charged in time, or when the battery's logs say to load test it.

Match13 allows 60 requests a minute and 1000 an hour per account. The app uses one per refresh, about 60 an hour.

**Charge used per match**

With an event loaded and the monitor connected, the app ties each of our played matches to the battery that left the rack for it: the plan's battery if it was pulled, otherwise the last one out before the match. The charge put back when that battery returns is what the match took out of it, plus anything else it did while out. History, Matches lists them; each battery's page lists the matches it ran. The app has to be running at the event for this, since it watches the pulls.

**TV mode**

A pit display in its own tab. It never goes full screen by itself: press "Full screen" in its footer to fill the screen with just the display, and Esc or "Exit full screen" to leave. In full screen the footer hides until the pointer is on it. The app reopens on whichever tab was open, so after a restart at the event it comes back to TV Mode. It uses the same crimson and gray as the rest of the app, with solid panels.

The header has the logo, four tabs beside it, the event, a light for each connection and the clock. The lights are Rack, Match13, TBA and Nexus. Green means it answered recently, yellow means it is late, red means it has not answered, and an open circle means it has no key or no event is loaded. Hover a light for when it last answered.

| Tab | Shows |
|---|---|
| Current | The livestream, as large as the screen allows. Under it, the field from the match on it to ours (on field, on deck, queuing) and the latest Nexus announcements and parts requests, each dismissible. On the right, our next match in our bumper color: bumper color, the countdown, who we play with and against, and optionally win chance, forecast and xP. With Nexus the countdown is to our queue call, then "Go to queuing, Now" or "On deck". It pulses under five minutes. Under it, the battery to use with its live bar, its bay and state, and the match after it. |
| Rack | All 15 bays with their bars, batteries and states. The battery to use next is outlined in blue. |
| Schedule | The whole event, kept scrolled to the match on the field, with our matches tinted in our bumper color and their battery and win chance |
| Rankings | The event rankings with our row highlighted |

The footer has the stream picker, "Add a stream" and "Pop out", the PitFUSION color theme, "Show…" for win chance, forecasts and xP, "Bigger text" and "Full screen".

Hover a battery in TV mode's rack for the same details card as on the Rack screen.

A battery shows against a match only when it is known: the plan's choice in Match plan mode, or, in List mode, the rack's next battery for our next match.

Drag the dividers between the columns to resize them; each layout remembers its widths, and double-clicking a divider resets them. "Show…" in the footer switches win chance, forecast scores and xP ratings on and off. The other footer buttons switch between two layouts, two color themes, normal or bigger text, and full screen. Text is sized to the tab, so it fits a laptop or a TV:

- **Stream view**, the default: the livestream front and center with the schedule under it, as PitFUSION does it. The rack moves to the right column. Streams listed for the event on The Blue Alliance appear by themselves; "Add a stream" takes any YouTube or Twitch link, saved per event. YouTube plays in place. Twitch does not allow playing inside other apps, so it opens in a window of its own, as does "Pop out" for either.
- **Rack view**: the full rack front and center instead of the stream.
- **190 colors**, the default, in crimson and gray, or **PitFUSION colors** in its cyan and gold.

**Season report**

Batteries, Season report. A summary page with every battery's charges, charge put in, charge used per match, resting voltage and resistance trends, health and a verdict (Keep, Watch, Load test, Retire?), then a page per battery with its signals and trend charts. Save as PDF or print it. The verdicts come from the charge logs only; confirm with a load tester before retiring anything.

**Battery cards**

The Cards screen shows every battery as a trading card, for fun and for a quick read on who is strong. Each card has:

- an overall rating, the same strength score the match planner uses;
- a tier from it: Diamond 85 and up, Gold 72, Silver 55, Bronze below;
- a role: ACE for our three strongest (not counting backups), BKP for a cart backup, VET for three seasons or more, RKE for no history yet, STR otherwise, RET for retired;
- lifetime charge put in, matches run and wins.

Click a card for its stat sheet: where it is in the rack, its health, its milestones, and eight stats, each a bar of eight like a lightbar. A stat stays empty until there is data for it. "Blink its bay" finds it in the rack.

Nothing on a card needs a battery to have run a match. Matches, wins and Clutch only fill in for batteries that did, and an empty Clutch never lowers the rating. Matches and wins come from the event loaded in the app.

| Stat | From | Empty bar to full bar |
|---|---|---|
| Power | Tested capacity from the latest CBA test in the last year, else resting voltage, last three | 12 to 17 Ah, or 12.6 V to 13.3 V |
| Punch | Resistance at charge start, last three | 30 to 8 mΩ |
| Stamina | Voltage when it comes back, last three | 11.4 V to 12.6 V |
| Recharge | Time to full, last five | 240 to 60 minutes |
| Reliability | Charges that reached full | share of all charges, two or more |
| Experience | Charges logged | 0 to 60 |
| Clutch | Wins in the matches it ran | win rate |
| Youth | Seasons in service | 4 to 0 |

**Season recap**

Cards, Season recap. The season's totals (charges, amp hours, hours on charge, batteries used, the busiest bay, and matches and wins when there are any) and awards, each shown with the winner's card. Pick an earlier season from the menu. Each battery wins one award at most, picked in this order, and an award with no qualifying battery is left out:

| Award | Goes to |
|---|---|
| MVP | The highest overall rating |
| Clutch | The best win rate, three matches or more. Only with matches tied to batteries. |
| Workhorse | The most charge put in |
| Quick Charger | The fastest average time to full, three full charges or more |
| Rock Solid | The best Power stat |
| Rookie of the Year | The best battery new this season |

**Milestones**

A card pops up in the corner when a battery reaches one: 10, 25, 50, 100 or 200 charges; 100, 250, 500 or 1000 amp hours; its first match; its first win; or a new tier. Click it to open the cards. Each is shown once, ever. The first time the app sees a battery's history it records what is already earned without popping anything up, and four or more at once show as one summary. The demo keeps its own list. A battery's milestones are listed on its stat sheet.

**Battery stickers**

Each battery's page on the Batteries screen shows a small copy of its sticker beside the battery's name and other fields. The sticker has the battery's name beside a drawing of its lightbar with the battery's red and white pattern. The top light is drawn as an empty outline, since the pattern leaves it free. "Print sticker" under it opens a print sheet for that one. "Print new stickers" at the top prints every battery in service whose sticker has not been printed yet, so after adding batteries one click prints just the new ones. Once every sticker has been printed, the same button reads "Print all stickers".

Stickers are 1 7/8 inches square, fifteen to a letter page, with dashed lines to cut along. Print at actual size on full-sheet sticker paper, or save a PDF. Printing or saving marks those batteries as printed, with the date, on their page.

**Load tests**

Batteries, pick a battery, Load tests. Type in the results from the CBA (West Mountain Radio Computerized Battery Analyzer): the date, the tested capacity in Ah, and the start and end voltage. Put the load and cutoff in the note, such as "7.5 A to 10.8 V", and use the same ones every time so tests compare.

- **Capacity** is the real measure. It counts three quarters of the test's score, from 12 Ah (poor) to 17 Ah (strong), and becomes the card's Power stat.
- **Start voltage** is the voltage as the load comes on. A battery that sags straight away is weak or was not fully charged. It counts the other quarter, from 12.2 V to 12.8 V.
- **End voltage** is where the test stopped, which is normally the cutoff it was set to, so it says nothing about the battery. It is kept for the record and shown with the capacity.

The latest test from the last year counts toward strength, so it moves the match planner and the card rating. A weak test raises a signal. Any test from the last six months replaces the age warning, which only asks for a test. The limits are a starting point; adjust them in `desktop/src/lib/health.ts` once you have a season of your own tests.

| Reading | Watch | Load test it |
|---|---|---|
| Capacity | under 14.5 Ah | under 13 Ah |
| Start voltage | under 12.4 V | under 12.2 V |

**Wrong battery check**

Each battery reads a fairly steady resistance at the start of a charge. Once a battery has three readings, its usual value is the middle of its last six. When a bay reads 8 mΩ and 40 percent or more away from the usual value of the battery set to that bay, the Rack screen asks "Is that really 26-B in bay 10?". If a battery out of the rack fits the reading, within 4 mΩ or 20 percent, it is offered as the likely one; "It's that one" changes the bay to it. "It's 26-B" keeps the bay as it is and quiets the warning for that reading. The hover card says the same. A big change can also be a loose lead or a battery wearing out, so check before swapping.

**Health signals**

The Batteries screen flags a battery when its logs show one of these. They are hints. The monitor never loads a battery, so the load tester still decides.

| Signal | Rule |
|---|---|
| Coming back low | Last three returns average under 11.9 V |
| Resting voltage is falling | Latest resting voltage is 0.15 V or more under its early sessions |
| Not reaching full | Charged two hours or more without finishing |
| Resistance is rising | Latest readings are 25 percent and 4 milliohms or more above its early ones |
| Getting old | Three or more years in service, with no CBA test in the last six months |
| Load test came in low | The latest load test, from the last year, is under the limits in Load tests above |

**Command-line tool**

`tools/pit_monitor.py` still works for a quick look. It needs Python 3 and `pip install -r tools/requirements.txt`.

| Command | Use |
|---|---|
| `python pit_monitor.py live` | Live table of all bays, and a CSV saved on the PC |
| `python pit_monitor.py settime` | Set the monitor clock from the PC clock |
| `python pit_monitor.py identify 7` | Blink bay 7 |
| `python pit_monitor.py summary LOG*.TXT --out season.csv` | Per-bay charge history from SD card files |

## 11. Power loss behavior

| Event | What happens |
|---|---|
| Monitor loses power | Batteries keep charging. Bars go dark. |
| Power returns | Startup animation, then bars are correct within a few seconds. |
| Outage under 15 minutes | Amp-hour counts, charge minutes, time at full, and plug-in voltage resume for bays still occupied. |
| Outage over 15 minutes | Counts start fresh. |
| Any outage | Battery ids, match order, used marks, mark lights, brightness, and stored sessions are all kept. |
| Power dies in the middle of a save | The previous save is used. Nothing is corrupted. |
| Battery pulled | Bay shows empty after 2 seconds. Final counts and a session line are logged. |
| Sensor cable pulled | Those three bars blink magenta within a second. They recover within 5 seconds of reconnecting, or about 20 if the pod held the bus. |
| PC plugged in | No reset, as long as the RESET capacitor is fitted. Without it the monitor restarts, skips the animation, and resumes its counts. |
| PC unplugged | Nothing changes on the rack. |
| PC loses power | The rack carries on. When the PC starts again, the app reconnects, reloads the event from its saved copy, reopens the tab it was on, and does not repeat alerts or celebrations. |
| PC loses internet | The app keeps working from the saved event data, marks it as offline, and catches up when the internet is back. |

Counts are saved to EEPROM every 5 minutes while charging and shortly after any state change. Settings are saved within a quarter second of a change. Plug the monitor into the same power strip as the chargers so they always go down together.

The SD logger writes when the serial line goes quiet, so a power cut can lose the last line or two of the log. The session records in EEPROM do not have that gap.

Known gaps.

- If someone swaps a battery during a short outage, the new battery inherits the old count.
- If a battery in the match order is pulled while the monitor has no power, or the power goes out within a minute of pulling it, it is not marked used. Mark it in the app.
- Outage length needs the DS3231. Without a working clock, counts always start fresh.

## 12. Commissioning

### Hardware check

`firmware/hw_check` is a small sketch that checks the hub without the main firmware. Use it when wiring the hub for the first time, or whenever something seems off. Upload it in place of `batt_monitor` (same board settings), check, then upload `batt_monitor` again. It never writes the monitor's saved settings, history or clock. It does restart the SD logger, which starts a new LOG file on the card.

At start it lights each bar in bay order, then the whole chain red, green and blue. A bar lighting out of order means `BAY_CHAIN_POS` is off; a dark or wrong-colored pixel means that bar or its wiring. Then it shows:

| Light | Meaning |
|---|---|
| Top of every bar, blinking green | Running on the external 5 V supply |
| Top, blinking yellow | Looks like USB power only: the supply is off or not reaching the 5V pin |
| Top, blinking red | Supply below 4.5 V |
| Second from top, green | Clock answers and ticks |
| Second from top, yellow | Clock answers but lost its time or stands still. Check the coin cell, then set the clock from the app. |
| Second from top, red | Clock does not answer at 0x68 |
| Third from top, green | SD logger restarted and opened its card |
| Third from top, red | SD logger runs but cannot open the card. Reseat it or reformat it FAT32. |
| Third from top, yellow | No reply from the SD logger. Usually TXO is not wired to D4. |
| Bottom, green | That bay's sensor answers and sees a battery |
| Bottom, dim green | That bay's sensor answers, no battery |
| Bottom, red | That bay's sensor does not answer |
| Bottom, magenta on every bar | The mux does not answer |

The Serial Monitor at 9600 baud gets the full report every 5 seconds: the supply voltage with its lowest and highest since start, the clock time and whether it ticks, the mux, and every bay's voltage and current, ending in ALL GOOD or SEE ABOVE. Send `s` to check the SD logger again, or any other character to run the light test again. Every line starts with `# check`, so if the SD logger records it, the app's log import skips it.

**SD logger check.** At start the sketch sends OpenLog its escape (three ctrl-Z), then `reset`. OpenLog restarts and prints `12<`. The 1 means it is running and the 2 means the card opened. Hearing that needs the optional TXO to D4 wire. Without the wire the check still restarts the logger but reports no reply, and a no reply never fails the check. Either way, the surest proof is on the card. Put it in a PC and open the newest LOG file. It should hold the `# check` lines. The logger's own LEDs help too. Blue STAT1 flickers as characters arrive and blinks 3 times when the card fails. Green STAT2 blinks each time 512 bytes get written to the card.

With `USE_MUX` false the check skips the mux and reads only charger 1's sensors off the main bus. The other bays' bottom lights stay dark.

**The surest power test: unplug the USB cable.** If the top lights keep blinking, the external supply is running the Nano. With USB plugged in too, the check can only judge by voltage: USB reaches the 5V pin through a diode on the Nano and reads a few tenths under 5 V, while the supply feeds it directly. The Nano's internal reference can be off by up to 10 percent, so for an exact voltage, measure the 5V pin with a multimeter and set `BANDGAP_MV` in the sketch to 1100 × (meter volts) ÷ (printed volts).

`hw_check/config.h` is a copy of `batt_monitor/config.h`. After changing the bay layout, copy it over; `firmware/test/run.sh` fails if the two differ, and also runs the check sketch against the simulated rack.

### Steps

Do these in order. Do not connect chargers until step 5.

1. **Hub on the bench.** Wire the Nano, mux, clock, and logger. Power from the 5 V supply. Run the hardware check above: it should say external supply, mux ok and a ticking clock. Then upload `batt_monitor`. The crimson startup wave has nothing to show on yet. Connect with the desktop app, which sets the clock. The Monitor screen should show the firmware version and the clock.
2. **One lightbar.** Connect a single bar. It should show one blinking magenta pixel, since no sensor is attached yet.
3. **One sensor module.** Plug a module into mux channel 0. The matching bars should change to one dim white pixel.
4. **All lightbars.** Wire the full chain. Power-cycle and watch the startup wave. It should sweep left to right and climb each bar from the bottom. In the app, click each bay and press "Blink this bay". The bar at that bay should blink. If the wrong bar blinks, fix `BAY_CHAIN_POS`. If a bar fills from the top, flip its entry in `BAY_DIN_TOP`.
5. **One charger lead.** Wire one bank through its sensor. Check the ground reference voltage as described in 6.1 before fitting the 100 ohm link. Plug in a battery and watch the Rack screen. Voltage should read within about 0.1 V of a multimeter.
6. **Trace the leads.** Plug a battery into one bay at a time. Note which bay the app reports. Fix any mismatch on the Sensor map card. Run the I2C scan after each pod goes in. Every sensor should show with no failed reads.
7. **Full cycle.** Charge one partly used battery from start to finish with the app connected. Use the result to tune thresholds.
8. **Batteries.** Add each battery on the Batteries screen and set which bay it lives in. Label the batteries and bays to match.
9. **Power cut.** With a battery charging and a match order set, pull the monitor's power for a few seconds. The counts, the order, and the battery ids should all come back.
10. **Soak test.** First, a few hours nearby with every bay charging. Every 30 minutes feel the INA260 boards, fuses, SB120s and 100 ohm resistors. Anything more than barely warm needs a look. Then an overnight run of 8 to 12 hours with someone in the building. Next morning the log should have no `# i2c,cleared` lines and no sensor faults, and the boot count should not have changed. Repeat after any wiring change. Unattended means nobody watching the screen, not an empty building. Charge on a non-flammable surface with a smoke detector nearby.

## 13. Tuning

All values are in `config.h`.

| Value | Tune it if |
|---|---|
| `V_FULL` | Healthy batteries turn red after charging. Lower it slightly. |
| `I_BULK` | The bar jumps to 75 percent too early or too late |
| `V_BULK_LO`, `V_BULK_HI` | The bar starts too high or stalls before absorption |
| `V_TAPER` | The bar turns orange too early, while the charger is still ramping up. Raise it. |
| `V_MAX` | A bay flashes orange or logs TAPER as its battery is pulled. Lower it, but keep it above 16.5 V, the charger's repair mode. |
| `SD_CHECK` | The logger's TXO is not wired to D4. Set it to false to skip the SD part of the check. |
| `HW_SHOW_MS` | The clock and SD lights after a check go by too fast or too slow |
| `FAULT_AFTER` | Bays flash a sensor fault on brief glitches. Raise it, up to 3. Lower it to see faults sooner. |
| `I2C_HZ` | Readings drop out on long pod cables. 50 kHz is the default. Try 25000 on very long runs. |
| `I_CHARGING` | Bays turn green while the charger is still finishing |
| `HOLD_DETECT_MS` | A freshly plugged-in battery flashes red before its charger starts. Raise it. |
| `CHECK_S` | A working charger takes longer than a minute to start on a new battery, so good batteries turn red. Raise it. |
| `COL_...` | A color reads wrong through the diffuser. `COL_USED` is purple and `COL_NEXT` is light blue. `COL_PAT_RED` and `COL_PAT_WHITE` are a battery's pattern on its empty bay. |
| `USED_GRACE_S` | One minute is too long or too short before a pulled battery counts as used |
| `ESCALATE_S` | Red should start blinking sooner or later than five minutes |
| `QUIET_IDLE_S`, `QUIET_DIV` | The idle dim comes too soon, or quiet is too dark or too bright. `QUIET_IDLE_S` of 0 turns the idle dim off. |
| `ALERT_STEP_MS` | The match alert climbs too fast or too slow |

Brightness is set from the app, on the Monitor screen. The supply has headroom.

If the chargers run in AGM mode, they charge to a higher voltage. Raise `V_BULK_HI` to match what you observe.

## 14. Troubleshooting

| Symptom | Likely cause |
|---|---|
| All bars dark | No 5 V, or the data line is open before the first bar |
| Bars dark from one point onward | Broken data joint between the last lit bar and the first dark one |
| Three bars blink magenta | That charger's module cable is unplugged or its mux channel is wrong |
| One bar blinks magenta | That INA260 has the wrong address jumper or a bad joint |
| A pod's bays stay magenta, but the scan lists all three of its sensors | Measure 5 V between VCC and GND on that pod's boards. If it reads well under 5 V, its 5 V feed is open. The chips then run on what leaks in through the I2C pull-ups, enough to answer a scan but not to keep reading. |
| Bars of one pod go magenta together after running a while | That pod's 5 V or ground feed is loose or sagging. Measure 5 V at the pod with the chargers running. The scan may still find all three sensors, with a share of their reads failing. |
| Many `# i2c,cleared,ch,N` lines in the log | The pod on channel N keeps holding the bus. Usually a loose contact on its cable or headers. Reseat them and wiggle-test. Keep pod cables away from charger leads and the LED data line. |
| Many plain `# i2c,cleared` lines | Something on the main bus, the clock or the mux, keeps holding it. Check their wiring and the Nano's ground. |
| All 15 blink magenta | Mux not answering. Check SDA, SCL, and mux power. |
| Bar is solid red | Battery connected but charger is not charging. Check the charger for an error or standby. A deeply drained or failed battery also does this. |
| Light blue pixel on the wrong battery | The match order is by bay. Check that the right battery is assigned to that bay in the app. |
| Top pixel of some bars is dark | Those batteries are in the match order and waiting their turn. That is normal. |
| Battery not marked used after pulling it | It has to be out for a full minute. Or the order lights were off, or the monitor had no power when it was pulled. |
| App cannot connect | Another program has the serial port open, or the wrong port was picked. Close the Arduino IDE serial monitor. |
| App connects, then commands fail | Noise on the line or a wrong baud rate. Check the Monitor screen's serial log. |
| Bar on the wrong bay responds | `SENSOR_BAY` is wrong for that lead |
| Bar fills downward | `BAY_DIN_TOP` is wrong for that bay |
| Flicker or wrong colors far from the supply | Voltage drop. Check trunk connections and the capacitor. |
| Log has no timestamps | Clock not set, or the coin cell is dead |
| SD card empty or garbled | Baud mismatch. Check `config.txt` and the RX divider. |
| Both OpenLog LEDs blink together every half second | OpenLog did an emergency reset because RXI was held low at power-up, and rewrote `config.txt`. The `config.txt` in `sdcard/` turns that reset off. Copy it back to the card and power the logger off and on. |
| SD check says NO REPLY | The OpenLog's TXO is not reaching D4 |
| Only the startup animation plays, or the app cannot connect after an upload | The upload was cut short. Upload again and wait for "Done uploading". |
| Third light from the top red after a check | The SD logger cannot open its card. Reseat it, or reformat it FAT32. |
| Second light from the top yellow or red after a check | Clock trouble. Yellow, check the coin cell. Red, check the clock's wires. |
| Upload fails | RESET capacitor still fitted, or wrong bootloader option |
| Nano reboots when the PC connects | RESET capacitor missing |
| Whole rack is dim | Quiet hours, or three hours with nothing charging. Anything happening wakes it. |
| A bar blinks red | It has been red, not charging, for over five minutes. Check that charger. |
| A white light climbs one bar | The match alert: that battery is for our next match. It stops when the battery is pulled. |
| Countdown or alert is off by minutes | No Blue Alliance or Nexus key, so match times are estimates. Add a key, or adjust minutes per match. |
| Steady white top light on a bar | That battery is a cart backup. It is charging in the rack and will not be picked as next. |
| Dim red and white pattern on an empty bay | That bay's battery is out. Its sticker shows the same pattern. |
| Dim white dot sweeping up and down | A battery just went in. The monitor is waiting for its charger to push current. |
| A full battery turns red after a minute of the sweeping dot | Its charger bank never pushed any current. Check the bank's lights. If the charger says no battery is connected, the bank or its lead is bad. Try the battery in another bay to confirm. |
| TV Mode says "Queuing, Soon", "Paused" or a break name | Nexus has nothing firm: a break, a playoff bracket gap, or the queue running late. It updates within 15 seconds of the next queue call. |
| No Nexus announcements in TV Mode | Announcements and parts requests come from Nexus. Add its key. |
| App says "No connection" | No internet. It is working from saved data; nothing to do. |
| TV Mode stream is black | No internet, or the stream has not started. Try "Pop out". |
| Twitch stream does not play in TV Mode | Expected. Twitch opens in its own window. |

## 15. Known limits

- The percentage is an estimate.
- Battery health is not measured. The app's health signals are trends from the charge logs.
- A battery is known by its bay. Moving one without telling the app mixes up two histories.
- There are 112 battery patterns. Batteries past No. 112 repeat one.
- The Nano has about 3 KB of flash and about 350 bytes of RAM left, most of which the stack needs. Large new features need a bigger controller.
- Resistance readings are rough and include the leads. They are for comparing a battery with itself over time.
- Without a Blue Alliance key, match times are estimates and the win celebration cannot run.
- Nexus practice matches are not shown; the app plans quals and playoffs.
- The Nexus handling follows PitFUSION's notes and a sample built from them. It has not been checked against a live Nexus feed.
- Charge used per match needs the app running at the event, since it ties matches to pulls as they happen.
- The app cannot read the SD card through the monitor. Pull the card and import its files.
- EEPROM is rated for about 100,000 writes. Saves alternate between two copies, so at one save per 5 minutes of charging that is roughly two years of continuous charging time.
- Only bench runs so far. No full season, overnight soak or live event yet.

## 16. Future work

- **Lightbar mounts.** One printed part per bay, mounted vertically on the rack's vertical rails. Target about 16 mm wide, 60 mm tall, 8 mm thick, with a thin white front wall as a diffuser. Measure the rail face and a real stick before modeling.
- **Custom PCBs.** A pod board with three INA260 chips and a keyed connector, and a hub board for the Nano, mux, clock and OpenLog. They would replace the loose boards and jumper wires behind the bench dropouts. A KiCad project is started in `pcbs/battmonitr`.
- **NFC battery ID.** A reader in each bay would remove the fixed-bay assumption. The steel rack and the lead in the batteries cut NFC range, so prototype one bay with a PN532 reader and on-metal tags before committing.
- **ESP32 upgrade.** No ESP32 code exists yet. If NFC goes ahead, move to an ESP32 for memory, storage, and Wi-Fi. It needs a level shifter on the LED data line. The sketch should port with small changes: `EEPROM.begin()` and `commit()`, a second serial port for the logger, and a different reset-cause check. The serial protocol can stay the same, so the desktop app would not change.

## 17. Repository map

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | This guide |
| `firmware/batt_monitor/batt_monitor.ino` | Firmware |
| `firmware/batt_monitor/config.h` | All site settings and bay mapping |
| `firmware/hw_check/` | Hardware check sketch: power, sensors, clock, SD logger and lightbars |
| `firmware/bench_lights/` | Bench demo for a Nano with 5 lightbars: every rack light pattern, with setup steps |
| `firmware/test/` | PC-side firmware tests and the simulated rack |
| `desktop/` | Desktop app |
| `desktop/src/lib/` | Serial protocol, link, app state, health signals, demo rack, event data (Match13, The Blue Alliance, Nexus), battery planning, match log, streams |
| `desktop/src/views/` | The screens, the match plan mode, TV mode, battery cards, and the season report |
| `desktop/src/components/` | Shared pieces: lightbars, charts, event setup, the hover details card, tables |
| `desktop/electron/` | Desktop window, serial port picker, the Windows shortcut script, and the Match13, Blue Alliance and Nexus calls |
| `desktop/assets/` | App icon |
| `desktop/tests/` | App tests, run with `npm test` |
| `tools/pit_monitor.py` | Command-line tool |
| `branding/` | The logo. `gompei-power-logo.dxf` is the drawing in AutoCAD 2010 format, in millimeters, about 98 mm across; `gompei-power-logo-r12.dxf` is the same in R12 for older software and laser cutters. Layers: OUTER_RING, GOAT, BOLT, CHARGE_BARS_RED, CHARGE_BARS_GRAY, so each color cuts or prints on its own. The SVG and PNG are made from it. The app's copy is `desktop/src/components/logoPaths.ts`, and the icons are in `desktop/assets/`. |
| `sdcard/config.txt` | OpenLog settings, copy to the card |
| `pcbs/` | KiCad projects for the custom boards, just started |
