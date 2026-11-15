# 190battMonitor

Charge status lightbars and logging for the pit battery rack. Five NOCO GEN5X3 chargers, 15 bays, one lightbar per bay.

Start with [docs/HANDOFF.md](docs/HANDOFF.md). It covers how the system works, wiring, setup, and troubleshooting.

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | System guide and handoff notes |
| `firmware/batt_monitor/` | Arduino Nano firmware. Site settings are in `config.h`. |
| `tools/pit_monitor.py` | Pit PC tool for live view, clock setting, and log summaries |
| `sdcard/config.txt` | OpenLog settings. Copy to the microSD card. |

## Quick start

Flash the firmware with the Arduino IDE. Board is Arduino Nano, processor ATmega328P, and the only library is Adafruit NeoPixel.

```
pip install -r tools/requirements.txt
python tools/pit_monitor.py settime
python tools/pit_monitor.py live
```

## Status

Designed and coded. The firmware compiles cleanly. Nothing has been tested on hardware yet.
