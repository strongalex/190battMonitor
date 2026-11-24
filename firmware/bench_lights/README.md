# Bench light demo

A simple program for an Arduino Nano with just 5 lightbars attached. It shows every light pattern the real Gompei Power monitor uses: the startup wave, charging, full, the match order lights, the match alert, and the win celebration. Use it to test the Nano and the lightbars on a bench, or to show people what the rack lights mean, before any sensors or chargers are wired.

## What you need

| Part | Notes |
|---|---|
| Arduino Nano (ATmega328P) | The LUIRSAY clone works |
| USB cable for the Nano | Must be a data cable, not a charge-only one. Most Nano clones take Mini-USB. |
| 5 Adafruit NeoPixel Stick 8 (PID 1426) | Or 5 single NeoPixels: see Settings |
| 330 ohm resistor | Protects the first light's data input |
| 1000 µF capacitor, 6.3 V or higher | Smooths the lights' power. Recommended. |
| Hookup wire, 22 or 24 AWG | Red for 5 V, black for ground, another color for data |
| Soldering iron, or a breadboard with header pins soldered to the sticks | |
| Optional: 5 V supply, 2 A or more | Only if you raise the brightness. USB is enough as set. |

## Wiring

Each NeoPixel Stick has pads at both ends. One end is the input, marked **DIN**, with **4-7VDC** (5 V) and **GND** beside it. The other end is the output, marked **DOUT**, with its own 5 V and GND. The small arrows on the stick point from DIN toward DOUT. Data must go in at DIN.

1. **Power to bar 1.** Nano **5V** pin to bar 1's **4-7VDC** pad. Nano **GND** pin to bar 1's **GND** pad.
2. **Data to bar 1.** Nano pin **D6** to one leg of the **330 ohm resistor**. The other leg goes to bar 1's **DIN** pad. Keep this wire short, under about 30 cm.
3. **Chain the bars.** From bar 1's output end to bar 2's input end: **DOUT to DIN**, **5 V to 4-7VDC**, **GND to GND**. Then bar 2 to bar 3, bar 3 to bar 4, and bar 4 to bar 5 the same way.
4. **Capacitor.** Across 5 V and GND at bar 1's input end. The long leg, or the leg not marked with a stripe, goes to 5 V. The striped leg goes to GND. Backwards, it can be damaged.
5. **Mount the bars** side by side, all the same way up, with the DIN end at the bottom. The program fills each bar from the bottom, like the rack. If your bars are mounted DIN end up, see Settings.
6. **Check before power.** Look for any 5 V wire touching a GND wire or pad, and for solder bridges between the pads.

**Power.** USB alone is enough at the brightness this program uses: 40 lights stay under the 0.5 A a USB port gives. To use an external 5 V supply instead, connect its + to the Nano's **5V** pin and its − to **GND**. Never connect a 5 V supply to **VIN**, which needs 7 to 12 V. If the lights have their own supply, its GND must still connect to the Nano's GND.

If this Nano came off the rack's hub, take off the **10 µF reset jumper** first, or uploads fail.

## Setting up the software

1. **Install the Arduino IDE.** Download Arduino IDE 2 from arduino.cc/en/software and install it.
2. **USB driver, Windows only.** Most Nano clones use a CH340 USB chip; the chip's name is printed on the small chip near the USB socket. Plug the Nano in. If no new COM port appears under Tools → Port in step 6, install the CH340 driver (search "CH340 driver" on the WCH website, wch-ic.com), then unplug and replug the Nano.
3. **Install the library.** In the IDE: Tools → Manage Libraries. Search for **Adafruit NeoPixel**, then press Install on the one by Adafruit.
4. **Open the program.** File → Open, then pick `firmware/bench_lights/bench_lights.ino` from this repository. Keep the file in its `bench_lights` folder; the IDE needs the folder and the file to share a name.
5. **Pick the board.** Tools → Board → Arduino AVR Boards → **Arduino Nano**. Then Tools → Processor → **ATmega328P (Old Bootloader)**, which is what most clones need. If the upload fails in step 7, try **ATmega328P** instead.
6. **Pick the port.** Tools → Port → the Nano's port. On Windows it is a COM port, such as COM3. On a Mac it looks like `/dev/cu.usbserial-…` or `/dev/cu.wchusbserial…`. If unsure, unplug the Nano and see which one disappears.
7. **Upload.** Press the Upload button, the right-pointing arrow. Wait for "Done uploading" at the bottom.
8. **Open the Serial Monitor.** The magnifying glass at the top right. Set the speed to **57600 baud**. It lists what each bar is showing on each page.

## What you should see

1. **Startup wave.** A crimson wave sweeps across the five bars from bar 1 to bar 5, climbing each bar, then fades out.
2. **Page 1, Charging**, for about 8 seconds:
   - bar 1: all red. A battery is in but not charging.
   - bar 2: yellow meter filling up, its top light blinking. Charging.
   - bar 3: slow orange blink. Nearly done.
   - bar 4: solid green. Full.
   - bar 5: one dim light at the bottom. Empty bay.
3. **Page 2, Match order**, the top light of each bar:
   - bar 1: green, light blue pulsing on top. Use this battery next.
   - bar 2: purple on top. Already used.
   - bar 3: green with a dark top. Waiting its turn.
   - bar 4: green, steady white on top. A cart backup.
   - bar 5: red, blinking. Not charging for over five minutes.
4. **Page 3, Alerts:**
   - bar 1: the whole bar flashing white. Someone pressed "Blink this bay".
   - bar 3: a white light climbing a green bar. Match alert: take this battery.
   - bar 5: one blinking magenta light. The sensor is not answering.
   - bars 2 and 4: solid green.
5. **Win celebration.** Crimson fountains climb every bar, then a white flash and a fade. Then the startup wave, and back to page 1.

Send any character in the Serial Monitor (type a letter and press Enter) to skip to the next page.

## Settings

At the top of `bench_lights.ino`:

| Setting | Default | Change it when |
|---|---|---|
| `LED_PIN` | 6 | The data wire is on another pin. 6 matches the real rack. |
| `PIX_PER_BAR` | 8 | You use single NeoPixels instead of sticks: set it to 1, and each light shows the most telling light of its pattern |
| `DIN_AT_TOP` | false | The bars are mounted with the DIN end at the top, so they fill from the top |
| `BRIGHTNESS` | 40 | Brighter for a demo, up to 255. Above about 60, use an external 5 V supply of 2 A or more. |
| `PAGE_MS` | 8000 | Each page should stay up longer or shorter, in milliseconds |

## If something is wrong

| What you see | Check |
|---|---|
| Upload fails: "not in sync" or "programmer is not responding" | Tools → Processor: try the other ATmega328P choice. Take off the reset jumper if fitted. Try another USB cable. |
| No port to choose | A charge-only cable, or the CH340 driver is missing (step 2) |
| Nothing lights | Data goes into **DIN**, not DOUT. The 330 ohm resistor is in the data line, not the power line. Nano GND is connected to the bars' GND. The data wire is on D6. |
| The first bar works, the rest stay dark | Bar 1's **DOUT** to bar 2's **DIN**, and so on. A break in the data chain darkens everything after it. |
| One bar dark, the others fine | That bar's 5 V and GND wires |
| Random colors or flicker | A loose data wire, a missing ground between the Nano and the bars, or the data wire is too long |
| Bars fill from the top | Set `DIN_AT_TOP` to true, or turn the bars over |
| The Nano resets during the white flash | Too much current for USB: lower `BRIGHTNESS`, or use an external 5 V supply |
| The Serial Monitor shows gibberish | Set it to 57600 baud |

## Going back to the real monitor

Open `firmware/batt_monitor/batt_monitor.ino` and upload it the same way. The bench demo saves nothing on the Nano, so nothing needs clearing.
