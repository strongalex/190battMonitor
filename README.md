<p align="center"><img src="branding/gompei-power-logo.svg" width="160" alt="Gompei Power logo"></p>

# Gompei Power

Charge status lightbars, match-day battery lights, and logging for Team 190's pit battery rack: five NOCO GEN5X3 chargers, 15 bays, one lightbar per bay, run by an Arduino Nano. A desktop app for the pit PC plugs in over USB to manage batteries, plan them against the match schedule, and run a pit TV display.

The rack works on its own. The PC is optional, and the chargers keep charging even if the monitor is off.

Start with [docs/HANDOFF.md](docs/HANDOFF.md). It covers how the system works, wiring, setup, every feature in detail, and troubleshooting.

## Features

### On the rack

- **Charge state on every bar.** Yellow meter that fills while charging, slow orange blink when nearly done, solid green when full, all red when a battery is in but not charging. Red that lasts five minutes starts blinking.
- **Match order lights.** The top light of each bar shows light blue on the battery to use next and purple on batteries already used. Pulling a battery moves the light on; it counts as used after a minute out, so reseating one does not. Strict order, or skip batteries that are not full yet.
- **Cart backups.** Two batteries kept for emergencies get a steady white top light while they charge in the rack, and are never picked as next.
- **Match alert.** A white light climbs the bar of the battery for our next match until someone pulls it.
- **Win celebration** across the whole rack, and a startup animation on power-up.
- **Quiet hours.** The rack dims overnight, and after three hours with nothing happening.
- **Battery patterns.** Each battery has its own red and white pattern. While it is out, its bay shows that pattern, and the battery's sticker shows the same, so it finds its way back.
- **Battery resistance**, read roughly at the start of every charge, to spot batteries wearing out.
- **Logging** to a microSD card, plus the last 20 charge sessions kept in the monitor for the app to collect.
- **Safe through power cuts.** Settings and counts are stored twice with checksums; charge counts resume after a short outage.

### In the desktop app

- **Rack screen.** The rack as it looks, live. Hover a battery for its details: readings, health, strength, history, and the match it is down for.
- **Battery catalog.** Name, year, notes, charge history, trends, warning signals, and the matches each battery ran.
- **Match Order.** A plain hand-built list by default. Or **Match plan** mode, which pulls forecasts from Match13 and puts the strongest batteries in the hardest matches, keeping time to recharge between uses.
- **Live event data** from Match13 (forecasts, xP ratings), The Blue Alliance (times, results, rankings, streams) and Nexus (the live queue, announcements, parts requests). Any one works; all three is best.
- **TV Mode.** A pit display with tabs for the current match, the rack, the schedule and the rankings. The current tab has the livestream, the field, Nexus alerts, our match in our bumper color with the queue countdown, and the battery to grab. Lights in the header show whether the rack, Match13, The Blue Alliance and Nexus are answering. Win chance, forecasts and xP can be switched off.
- **Battery cards.** Every battery as a trading card: overall rating, tier, role, and eight stats from its logs, from Power to Clutch. A **season recap** with totals and awards, and **milestone** pop-ups for charge counts, firsts and new tiers. Nothing needs a battery to have run a match.
- **Load tests.** Type in CBA results (tested capacity, start and end voltage); they count toward strength, the planner and the cards, and flag weak batteries.
- **Wrong battery check.** Each battery has a usual resistance. When a bay reads far from it, the app asks whether that is really the right battery, and suggests which one it might be.
- **Charge used per match**, tied to the battery that ran each match.
- **Battery stickers** to print, 1 7/8 inches square, fifteen to a page, with the battery's name and its pattern. One click prints the stickers for every new battery.
- **Season report** as a PDF, with a Keep / Watch / Load test verdict for every battery.
- **Keeps going.** After a PC restart or with no internet, it picks the event back up from saved data, reconnects to the rack, and reopens where it was.
- **Demo rack and sample event** for trying everything with nothing plugged in.

## Repository

| Path | Contents |
|---|---|
| `docs/HANDOFF.md` | System guide and handoff notes |
| `firmware/batt_monitor/` | Arduino Nano firmware. Site settings are in `config.h`. |
| `firmware/bench_lights/` | A light demo for a Nano with just 5 lightbars, with step-by-step setup in its README |
| `firmware/hw_check/` | A check sketch for the Nano: is it on the external supply, and do the sensors, clock and lightbars all answer |
| `firmware/test/` | Firmware tests that run on a PC against a simulated rack |
| `desktop/` | The desktop app (Electron and React) |
| `tools/pit_monitor.py` | Command-line fallback for live view, clock setting, and log summaries |
| `branding/` | The Gompei Power logo: DXF (AutoCAD 2010, and R12 for older software and laser cutters), SVG, and a 1024 px PNG |
| `sdcard/config.txt` | OpenLog settings. Copy to the microSD card. |

## Quick start

Flash the firmware with the Arduino IDE. Board is Arduino Nano, processor ATmega328P, and the only library is Adafruit NeoPixel.

Run the desktop app. It needs Node.js 22.12 or newer.

```
cd desktop
npm install
npm run app
```

Press "Try the demo rack" to explore it with nothing plugged in, then "Try a sample event" on the Monitor screen.

On Windows, `npm run shortcut` puts a Gompei Power shortcut on the desktop and in the Start menu. After pulling new code, run `npm install` and then `npm run build`.

API keys for Match13, The Blue Alliance and Nexus are entered in the app. They are stored encrypted on the PC and only sent to their own service.

## Tests

```
firmware/test/run.sh
```

```
cd desktop && npm test
```

## Status

Designed and coded. The firmware compiles cleanly for the Nano and passes its simulated-rack tests. The app passes its tests against the demo rack and sample data. Nothing has run on real hardware, and the app has not yet been used with live API keys.
