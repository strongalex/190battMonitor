# Battery Charge Monitor System Guide and Handoff

This is the single source of truth for the pit battery charge monitor. Read it top to bottom once. After that, the Troubleshooting and Commissioning sections are the ones you will come back to.

## 1. Status

| Item | State |
|---|---|
| Electrical design | Complete on paper. Not yet built. |
| Firmware 2.0 | Written. Compiles for the ATmega328P with no warnings. Passes its simulated-rack tests. Never run on hardware. |
| Desktop app | Written. Tested against the demo rack and against output captured from the firmware tests. Never used with a real serial port. |
| Command-line tool | Updated for the new log columns. Serial features untested. |
| Lightbar mounts | Concept only. No CAD yet. |
| NFC battery ID | Not started. See Future Work. |

Treat every threshold and timing value as a starting guess until someone watches a full charge cycle on real hardware.

## 2. What it does

The chargers sit at the back of the battery rack, so nobody can see their status lights. This system puts a lightbar beside each of the 15 battery bays. Each bar shows whether that battery is charging, how far along it is, and when it is ready.

During a competition the top light of each bar can also show the match order: light blue on the battery to use next, purple on batteries already used.

It keeps a log on a microSD card. A desktop app on the pit PC can plug in over USB to watch the rack, say which battery is in which bay, set the match order, and keep a history for each battery.

The PC is optional. Everything the app sets is stored in the monitor, so the lights, the match order, and the log carry on with the PC unplugged.

It does not control charging. The NOCO chargers do all of that on their own. If the monitor loses power or breaks, every battery keeps charging normally.

## 3. How it works

The NOCO GEN5X3 has no data output. So the monitor measures each charger lead directly.

An INA260 sensor sits in the positive wire between each charger bank and its battery. It reports the charge current and the battery voltage. The Arduino reads all 15 sensors four times a second and works out the charge phase from those two numbers.

| Phase | Current | Voltage | Lightbar | Log state |
|---|---|---|---|---|
| No battery | Zero | Near zero | One dim white pixel | EMPTY |
| Not charging | Under 0.3 A | Battery present but under 12.7 V | All red | IDLE |
| Bulk charge | Near 5 A | Rising from 12 V toward 14.4 V | Yellow meter filling up, top pixel blinking | CHARGING |
| Absorption | Tapering toward zero | Held near 14.4 V | Whole bar slow-blinking orange | TAPER |
| Full | Under 0.3 A | Above 12.7 V | Solid green | FULL |
| Sensor fault | No answer on I2C | | One blinking magenta pixel | FAULT |

A battery that was just plugged in shows red for a few seconds until its charger starts. Red that stays means the charger is not charging it.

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

The monitor cannot tell batteries apart. It knows a battery by the bay it sits in. The desktop app tells it which battery that is, and from then on the monitor assumes whatever comes back to that bay is the same battery. Return each battery to its own bay, or update the bay in the app when you move one.

## 8. Firmware

Source is in `firmware/batt_monitor`. All site settings are in `config.h`. The sketch itself should rarely need editing.

**Build and upload**

1. Install the Arduino IDE and the Adafruit NeoPixel library.
2. Open `batt_monitor.ino`. Select board Arduino Nano and processor ATmega328P. Clones often need the Old Bootloader option.
3. Pull the 10 uF capacitor off RESET. Upload fails with it fitted.
4. Upload, then refit the capacitor.

The build uses about 21.2 KB of 30.7 KB flash and about 1.5 KB of 2 KB RAM, counting the LED buffer. RAM is the tight resource. Avoid adding libraries that allocate buffers.

The first boot of version 2 clears the EEPROM contents left by version 1.

**Design notes worth knowing**

- The INA260 and DS3231 are read with raw `Wire` calls. Library objects for 15 sensors would not fit in RAM.
- `strip.show()` blocks interrupts for a few milliseconds. That makes `millis()` run a few percent slow. The amp-hour count uses the DS3231 for timing so it stays accurate. Without a working clock, amp-hours read a few percent low.
- For the same reason the firmware holds the LED frame while a serial command is arriving, and for 80 ms after any serial byte. The app sends one wake-up byte, waits, then sends the command.
- State changes are debounced. A bay needs 2 seconds to change state, 4 seconds to go from empty to red, 10 seconds to be called full, and 30 seconds to drop from charging or full to red.
- The percentage never counts down during a charge. Low current only counts as taper once the voltage is above `V_TAPER`, so a charger easing in does not jump the bar ahead.
- Everything the app can change lives in one small block of EEPROM: battery id per bay, match order, manual marks, brightness.
- That block and the counter checkpoint are each stored twice with a checksum. A save overwrites the older copy. If power dies mid-save, the other copy is used.
- The time is parked in the DS3231 alarm registers every 10 seconds. Those four bytes are kept alive by the coin cell and never wear out. After a restart they tell the firmware how long the power was out.

**Serial commands at 57600 baud**

Every command that changes something answers with a line showing the new state. The app checks that answer and sends the command again if it does not match.

| Command | Action | Answer |
|---|---|---|
| `?` | Print firmware version, boot count, clock, and newest session number | `# fw,...` |
| `T 2026-11-12 14:30:00` | Set the clock | `# time set,...` |
| `L` | Start or extend live output for 60 seconds | `# live on`, then `L` lines every 2 seconds |
| `I 7` | Blink bay 7 white for 15 seconds. `I 0` stops. | `# identify,7` |
| `G` | Print all stored settings | The four lines below |
| `A 7 12` | Battery 12 is now in bay 7. Id 0 clears the bay. A battery can only be in one bay. | `# bays,` then 15 ids |
| `O 3,7u,1` | Set the match order by bay. `u` marks a bay as used. `O` alone clears it. | `# order,flags,next bay,` then the list |
| `F 1` | Flags, added together. 1 = order lights on. 2 = a used battery rejoins the order when full. 4 = the next light skips batteries that are not full. | `# order,...` |
| `C 7 6` | Manual mark on bay 7 in color 6. Color 0 turns it off. Bay 0 means every bay. | `# marks,` then 15 colors |
| `B 60` | Brightness, 5 to 255 | `# set,60` |
| `H 12` | Replay stored sessions newer than number 12 | `X` lines, then `# sessions,` and the newest number |
| `Z` | Play the startup animation | None |

Mark colors are 1 white, 2 red, 3 orange, 4 yellow, 5 green, 6 light blue, 7 blue, 8 purple, 9 pink. Battery ids run from 1 to 250.

**Testing without hardware**

`firmware/test/run.sh` compiles the sketch for the PC and runs it against a simulated rack: 15 sensors behind the mux, the clock, the EEPROM, the LED chain, and batteries that charge. It needs only `g++`. The tests check the lightbar colors and the serial log through charge cycles, faults, the match order, every command, and power cuts, including a cut after every single EEPROM byte of a save. Run it after any firmware change.

`firmware/test/run.sh transcript` refreshes the sample output that the desktop app's tests read.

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
| state | EMPTY, CHARGING, TAPER, FULL, IDLE, FAULT |
| volts, amps | Filtered readings |
| pct | Estimated percent |
| ah | Amp-hours returned since this battery was inserted |
| charge_min | Minutes spent charging since insertion |
| full_min | Minutes since the bay turned full |
| batt | Battery id assigned to the bay, 0 if none |
| q | Place in the match order. `-` not in it, `Q` waiting, `N` next, `U` used |
| v0 | Voltage when the battery was plugged in, before the charger started. 0.00 if not caught |

Lines starting with `#` are status messages and answers to commands. They record every change to the battery ids and the match order, and a `# order` line each time the light blue moves.

Charging bays log every 30 seconds. Every occupied bay logs every 5 minutes. Every state change logs right away. The line written when a battery is removed carries its final counts.

**Session lines**

When a battery leaves its bay the monitor also writes one summary line.

`X,seq,end,batt,bay,full,ah,charge_min,v0,rest_v`

| Field | Meaning |
|---|---|
| seq | Session number, counts up forever |
| end | Clock time it left, in seconds since 2000-01-01. 0 if the clock was not set |
| batt, bay | Battery id and bay |
| full | 1 if it reached full |
| ah, charge_min | Charge returned and minutes spent charging |
| v0 | Voltage when it was plugged in |
| rest_v | Voltage after sitting at full for an hour. 0.00 if it left sooner |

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

This puts "Pit Batteries" on the desktop and in the Start menu. It opens the app with no terminal. Opening it again while it is running brings the window forward instead of starting a second copy. After pulling new code, run `npm run build` once so the shortcut opens the new version.

`npm run dist` builds a standalone installer into `desktop/release` instead, which also makes a desktop shortcut and does not need Node.js on the PC it is installed on. Build it on Windows. `npm run dev` serves the page at http://localhost:5190 for Chrome or Edge.

Plug the monitor into the PC and press Connect. The app finds the monitor again by itself the next time. It sets the monitor's clock on every connect.

To try it with nothing plugged in, press "Try the demo rack". The demo runs sixty times faster than real life and keeps its own catalog and history.

**Screens**

| Screen | Use |
|---|---|
| Rack | The 15 bays as they sit on the rack, with the same lights. Click a bay to choose its battery, see live voltage and current, blink its bar, or set a mark light. |
| Match Order | Two modes. **List**, the default: build the order for the day by hand, drag to reorder, mark batteries used, or let the app suggest an order, and switch the order lights, skipping, and reuse on and off. **Match plan**: pull the event's matches from Match13 and plan which battery runs each of our matches, strongest batteries in the hardest matches. |
| Batteries | The catalog. One entry per battery with name, year, notes, and where it is. Shows charge history, trends, and warning signals for each. |
| History | Every finished session. Import SD card logs, export CSV, back up and restore. |
| Monitor | Connection details, brightness, clock, a key to the lights, and a serial log with a command box. |

**Who keeps what**

| Kept in the monitor | Kept on the PC |
|---|---|
| Battery id in each bay | Battery names, years, notes |
| Match order and used marks | Session history |
| Mark lights and brightness | |
| The newest 20 sessions | |

Use History, Back up, to move the catalog and history to another PC.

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

The planner only acts in Match plan mode. In List mode it does not refresh, and it never changes the rack's order, even with "Keep the rack in step" switched on. Switching back to List leaves the rack with whatever order it had, ready to edit by hand. The app remembers which mode was in use.

Setting it up, once per computer:

1. Make an API key on your match13.com account page. You see it once, so paste it straight into Match plan mode and press Save key.
2. The key is stored in the desktop app's own folder, encrypted with Windows' account protection (Keychain on macOS). It is only ever sent to Match13. The page never sees it again; Remove deletes it.

Match13 does not answer web pages, so this mode needs the desktop app. "Try a sample event" works anywhere and needs no key.

At an event:

1. Type the event key, the one The Blue Alliance uses, such as `2026mabos`. "Find 190's events" lists the team's events for the season.
2. Press Load matches. The plan refreshes every 2 minutes after that, so played matches drop off and new playoff matches appear.
3. Check the plan. Pick a battery by hand on any row to override it; the rest of the plan works around that choice. Switch a battery off in the strength list to leave it out.
4. Press "Put the plan on the rack" with the monitor connected. The rack's match order becomes the planned batteries in the order they are next needed, with the order lights on. "Keep the rack in step" does this again whenever the plan changes, such as after each match.

How it decides:

| Part | Rule |
|---|---|
| How hard a match is | Our alliance's chance to win from Match13's forecast. "Hardest first" ranks the lowest chance first. "Closest first" ranks matches nearest 50 percent first, where a battery is most likely to change the result. |
| Playoffs | With "Playoffs come first" on, every playoff match outranks every qual. |
| Battery strength | 0 to 100, from the charge logs: health signals count half, average resting voltage of the last three charges counts 30 percent, and age counts 20 percent. Batteries with no history score in the middle. |
| Assignment | The most important match gets the strongest battery that can be charged in time, then the next, and so on. Each battery gets a fair share of the matches, so the strongest are saved for the hard ones. |
| Charged in time | A battery is never planned for two matches closer together than the recharge time, 75 minutes by default. With the monitor connected, a battery still charging is planned as ready in proportion to how far along it is, and a battery out of the rack is planned as needing a full charge. |
| Times | Match13 gives no schedule times, so times are estimated at 7 minutes a match, plus 60 minutes before playoffs. Both numbers can be changed on the screen. |

A row warns when no battery can be fully charged in time, or when the battery's logs say to load test it.

Match13 allows 60 requests a minute and 1000 an hour per account. The plan uses one request per refresh, so about 30 an hour.

**Health signals**

The Batteries screen flags a battery when its logs show one of these. They are hints. The monitor never loads a battery, so the load tester still decides.

| Signal | Rule |
|---|---|
| Coming back low | Last three returns average under 11.9 V |
| Resting voltage is falling | Latest resting voltage is 0.15 V or more under its early sessions |
| Not reaching full | Charged two hours or more without finishing |
| Getting old | Three or more years in service |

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
| Sensor cable pulled | Those three bars blink magenta. They recover within 5 seconds of reconnecting. |
| PC plugged in | No reset, as long as the RESET capacitor is fitted. Without it the monitor restarts, skips the animation, and resumes its counts. |
| PC unplugged | Nothing changes on the rack. |

Counts are saved to EEPROM every 5 minutes while charging and shortly after any state change. Settings are saved within a quarter second of a change. Plug the monitor into the same power strip as the chargers so they always go down together.

The SD logger writes when the serial line goes quiet, so a power cut can lose the last line or two of the log. The session records in EEPROM do not have that gap.

Known gaps.

- If someone swaps a battery during a short outage, the new battery inherits the old count.
- If a battery in the match order is pulled while the monitor has no power, or the power goes out within a minute of pulling it, it is not marked used. Mark it in the app.
- Outage length needs the DS3231. Without a working clock, counts always start fresh.

## 12. Commissioning

Do these in order. Do not connect chargers until step 5.

1. **Hub on the bench.** Wire the Nano, mux, clock, and logger. Power from the 5 V supply. The crimson startup wave has nothing to show on yet. Connect with the desktop app, which sets the clock. The Monitor screen should show the firmware version and the clock.
2. **One lightbar.** Connect a single bar. It should show one blinking magenta pixel, since no sensor is attached yet.
3. **One sensor module.** Plug a module into mux channel 0. The matching bars should change to one dim white pixel.
4. **All lightbars.** Wire the full chain. Power-cycle and watch the startup wave. It should sweep left to right and climb each bar from the bottom. In the app, click each bay and press "Blink this bay". The bar at that bay should blink. If the wrong bar blinks, fix `BAY_CHAIN_POS`. If a bar fills from the top, flip its entry in `BAY_DIN_TOP`.
5. **One charger lead.** Wire one bank through its sensor. Check the ground reference voltage as described in 6.1 before fitting the 100 ohm link. Plug in a battery and watch the Rack screen. Voltage should read within about 0.1 V of a multimeter.
6. **Trace the leads.** Plug a battery into one bay at a time. Note which bay the app reports. Edit `SENSOR_BAY` until the reported bay matches the real one for all 15.
7. **Full cycle.** Charge one partly used battery from start to finish with the app connected. Use the result to tune thresholds.
8. **Batteries.** Add each battery on the Batteries screen and set which bay it lives in. Label the batteries and bays to match.
9. **Power cut.** With a battery charging and a match order set, pull the monitor's power for a few seconds. The counts, the order, and the battery ids should all come back.

## 13. Tuning

All values are in `config.h`.

| Value | Tune it if |
|---|---|
| `V_FULL` | Healthy batteries turn red after charging. Lower it slightly. |
| `I_BULK` | The bar jumps to 75 percent too early or too late |
| `V_BULK_LO`, `V_BULK_HI` | The bar starts too high or stalls before absorption |
| `V_TAPER` | The bar turns orange too early, while the charger is still ramping up. Raise it. |
| `I_CHARGING` | Bays turn green while the charger is still finishing |
| `HOLD_DETECT_MS` | A freshly plugged-in battery flashes red before its charger starts. Raise it. |
| `COL_...` | A color reads wrong through the diffuser. `COL_USED` is purple and `COL_NEXT` is light blue. |
| `USED_GRACE_S` | One minute is too long or too short before a pulled battery counts as used |

Brightness is set from the app, on the Monitor screen. The supply has headroom.

If the chargers run in AGM mode, they charge to a higher voltage. Raise `V_BULK_HI` to match what you observe.

## 14. Troubleshooting

| Symptom | Likely cause |
|---|---|
| All bars dark | No 5 V, or the data line is open before the first bar |
| Bars dark from one point onward | Broken data joint between the last lit bar and the first dark one |
| Three bars blink magenta | That charger's module cable is unplugged or its mux channel is wrong |
| One bar blinks magenta | That INA260 has the wrong address jumper or a bad joint |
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
| Upload fails | RESET capacitor still fitted, or wrong bootloader option |
| Nano reboots when the PC connects | RESET capacitor missing |

## 15. Known limits

- The percentage is an estimate.
- Battery health is not measured. The app's health signals are trends from the charge logs.
- A battery is known by its bay. Moving one without telling the app mixes up two histories.
- The Nano has about 9 KB of flash and about 500 bytes of RAM left. Large new features need a bigger controller.
- The app cannot read the SD card through the monitor. Pull the card and import its files.
- EEPROM is rated for about 100,000 writes. Saves alternate between two copies, so at one save per 5 minutes of charging that is roughly two years of continuous charging time.
- Nothing here has run on real hardware yet.

## 16. Future work

- **Lightbar mounts.** One printed part per bay, mounted vertically on the rack's vertical rails. Target about 16 mm wide, 60 mm tall, 8 mm thick, with a thin white front wall as a diffuser. Measure the rail face and a real stick before modeling.
- **Sensor plates.** One printed plate per charger to hold three INA260 boards.
- **NFC battery ID.** A reader in each bay would remove the fixed-bay assumption. The steel rack and the lead in the batteries cut NFC range, so prototype one bay with a PN532 reader and on-metal tags before committing.
- **ESP32 upgrade.** No ESP32 code exists yet. If NFC goes ahead, move to an ESP32 for memory, storage, and Wi-Fi. It needs a level shifter on the LED data line. The sketch should port with small changes: `EEPROM.begin()` and `commit()`, a second serial port for the logger, and a different reset-cause check. The serial protocol can stay the same, so the desktop app would not change.
- **Internal resistance.** The voltage step when the charger switches on gives a rough resistance reading per battery. It would be a better health signal than the ones the app uses now.

## 17. Repository map

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | This guide |
| `firmware/batt_monitor/batt_monitor.ino` | Firmware |
| `firmware/batt_monitor/config.h` | All site settings and bay mapping |
| `firmware/test/` | PC-side firmware tests and the simulated rack |
| `desktop/` | Desktop app |
| `desktop/src/lib/` | Serial protocol, link, app state, health signals, demo rack, battery planning |
| `desktop/src/views/` | The five screens, and the match plan mode of Match Order |
| `desktop/electron/` | Desktop window, serial port picker, the Windows shortcut script, and the Match13 calls |
| `desktop/assets/` | App icon |
| `desktop/tests/` | App tests, run with `npm test` |
| `tools/pit_monitor.py` | Command-line tool |
| `sdcard/config.txt` | OpenLog settings, copy to the card |
