# 190battMonitor

Charge status lightbars, match-order lights, and logging for the pit battery rack. Five NOCO GEN5X3 chargers, 15 bays, one lightbar per bay, and a desktop app for the pit PC.

Start with [docs/HANDOFF.md](docs/HANDOFF.md). It covers how the system works, wiring, setup, the app, and troubleshooting.

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | System guide and handoff notes |
| `firmware/batt_monitor/` | Arduino Nano firmware. Site settings are in `config.h`. |
| `firmware/test/` | Firmware tests that run on a PC against a simulated rack |
| `desktop/` | Desktop app: live rack view, battery catalog, match order (a plain list, or planned from Match13 forecasts), match alerts, TV mode, history, season report |
| `tools/pit_monitor.py` | Command-line fallback for live view, clock setting, and log summaries |
| `sdcard/config.txt` | OpenLog settings. Copy to the microSD card. |

## Quick start

Flash the firmware with the Arduino IDE. Board is Arduino Nano, processor ATmega328P, and the only library is Adafruit NeoPixel.

Run the desktop app. It needs Node.js 22.12 or newer.

```
cd desktop
npm install
npm run app
```

Press "Try the demo rack" to explore it with nothing plugged in.

On Windows, `npm run shortcut` puts a Pit Batteries shortcut on the desktop and in the Start menu, so after that the app opens with a double-click.

## Tests

```
firmware/test/run.sh
```

```
cd desktop && npm test
```

## Status

Designed and coded. The firmware compiles cleanly for the Nano and passes its simulated-rack tests. The app passes its tests against the demo rack. Nothing has been tested on hardware yet.
