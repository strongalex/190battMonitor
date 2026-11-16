#!/usr/bin/env python3
"""Command-line companion for the battery charge monitor.

The desktop app in desktop/ does all of this and more. This script is the
no-install fallback for a quick look or for setting the clock.

  python pit_monitor.py live              live table, also saves a CSV
  python pit_monitor.py settime           set the monitor clock from this PC
  python pit_monitor.py identify 7        blink the lightbar on bay 7
  python pit_monitor.py summary LOG*.TXT  per-battery history from SD card logs
"""

import argparse
import csv
import datetime as dt
import glob
import os
import sys
import time

BAUD = 57600
FIELDS = ["tag", "time", "boot", "up_s", "bay", "charger", "bank", "state",
          "volts", "amps", "pct", "ah", "charge_min", "full_min", "batt", "q", "v0", "ir_mohm"]
FIELDS_V1 = 14  # firmware 1.x stopped at full_min
FIELDS_V20 = 17  # firmware 2.0 stopped at v0
NUM_BAYS = 15


def parse_line(line):
    """Return a dict for a data line, or None for comments and junk."""
    line = line.strip()
    if not line or line.startswith("#") or line.startswith("tag,"):
        return None
    parts = line.split(",")
    if len(parts) not in (len(FIELDS), FIELDS_V20, FIELDS_V1) or parts[0] not in ("E", "S", "L"):
        return None
    if len(parts) == FIELDS_V1:
        parts += ["0", "-", "0"]
    if len(parts) == FIELDS_V20:
        parts += ["0"]
    row = dict(zip(FIELDS, parts))
    try:
        for key in ("boot", "up_s", "bay", "charger", "bank", "pct", "charge_min", "full_min", "batt", "ir_mohm"):
            row[key] = int(row[key])
        for key in ("volts", "amps", "ah", "v0"):
            row[key] = float(row[key])
    except ValueError:
        return None
    if row["state"] == "TAPER":  # the last stretch of charging
        row["state"] = "CHARGING"
    return row


# ---------- serial ----------
def find_port():
    from serial.tools import list_ports
    ports = list(list_ports.comports())
    likely = [p for p in ports if any(k in (p.description or "").lower() + (p.manufacturer or "").lower()
                                      for k in ("arduino", "ch340", "ftdi", "usb serial", "usb-serial"))]
    pick = likely or ports
    if not pick:
        sys.exit("No serial ports found. Plug in the monitor or pass --port.")
    if len(pick) > 1:
        names = ", ".join(p.device for p in pick)
        print(f"Several ports found ({names}). Using {pick[0].device}. Pass --port to choose.")
    return pick[0].device


def open_port(port):
    import serial
    ser = serial.Serial()
    ser.port = port or find_port()
    ser.baudrate = BAUD
    ser.timeout = 0.5
    # keep DTR low so opening the port does not reboot the Nano
    ser.dtr = False
    ser.rts = False
    ser.open()
    return ser


def read_line(ser):
    return ser.readline().decode("ascii", errors="replace").strip()


def send_command(ser, cmd, expect, tries=6, wait=1.5):
    """Send until the monitor answers with a line starting with `expect`.

    The monitor can miss bytes while it updates the LEDs, so retry.
    Returns the answer line, or None.
    """
    for _ in range(tries):
        ser.write(("\n" + cmd + "\n").encode("ascii"))
        ser.flush()
        deadline = time.time() + wait
        while time.time() < deadline:
            line = read_line(ser)
            if line.startswith(expect):
                return line
    return None


def set_time(ser):
    for _ in range(4):
        now = dt.datetime.now().replace(microsecond=0)
        stamp = now.strftime("%Y-%m-%d %H:%M:%S")
        answer = send_command(ser, "T " + stamp, "# time set", tries=3)
        if answer is None:
            continue
        # confirm the monitor heard the digits correctly
        echoed = answer.split(",", 1)[-1]
        try:
            got = dt.datetime.strptime(echoed, "%Y-%m-%dT%H:%M:%S")
        except ValueError:
            continue
        if abs((got - now).total_seconds()) <= 5:
            print(f"Clock set to {echoed}")
            return True
    print("Could not set the clock. Check the DS3231 wiring and coin cell.")
    return False


# ---------- live view ----------
def render(latest, status, logfile):
    out = ["\x1b[2J\x1b[H", "Battery charge monitor   " + dt.datetime.now().strftime("%H:%M:%S")]
    if status:
        out.append(status)
    out.append("")
    out.append(f"{'Bay':>3}  {'State':<9} {'Volts':>6} {'Amps':>5} {'Pct':>4} {'Ah in':>6} {'Chg min':>7} {'Full min':>8}")
    out.append("-" * 58)
    for bay in range(1, NUM_BAYS + 1):
        r = latest.get(bay)
        if r is None:
            out.append(f"{bay:>3}  waiting")
            continue
        if r["state"] == "EMPTY":
            out.append(f"{bay:>3}  {'EMPTY':<9}")
            continue
        out.append(f"{bay:>3}  {r['state']:<9} {r['volts']:>6.2f} {r['amps']:>5.2f} {r['pct']:>3}% "
                   f"{r['ah']:>6.2f} {r['charge_min']:>7} {r['full_min']:>8}")
    out.append("")
    full = [r for r in latest.values() if r["state"] == "FULL"]
    if full:
        best = max(full, key=lambda r: r["full_min"])
        out.append(f"Grab next: bay {best['bay']} (full for {best['full_min']} min)")
    else:
        out.append("Grab next: nothing is full yet")
    faults = sorted(r["bay"] for r in latest.values() if r["state"] in ("FAULT", "IDLE"))
    if faults:
        out.append("Check bays: " + ", ".join(str(b) for b in faults))
    out.append(f"Saving to {logfile}   Ctrl+C to quit")
    sys.stdout.write("\n".join(out) + "\n")
    sys.stdout.flush()


def cmd_live(args):
    ser = open_port(args.port)
    os.makedirs(args.logdir, exist_ok=True)
    logfile = os.path.join(args.logdir, dt.datetime.now().strftime("pit_%Y%m%d_%H%M%S.csv"))
    status = send_command(ser, "?", "# fw", tries=4) or ""
    if "NOT SET" in status or args.set_time:
        set_time(ser)
        status = send_command(ser, "?", "# fw", tries=4) or status

    latest = {}
    last_keepalive = 0.0
    last_draw = 0.0
    with open(logfile, "w", newline="") as f:
        f.write(",".join(FIELDS) + "\n")
        try:
            while True:
                if time.time() - last_keepalive > 20:
                    ser.write(b"\nL\n")
                    last_keepalive = time.time()
                line = read_line(ser)
                row = parse_line(line)
                if row:
                    latest[row["bay"]] = row
                    f.write(",".join(str(row[k]) for k in FIELDS) + "\n")
                    f.flush()
                if time.time() - last_draw > 1:
                    render(latest, status, logfile)
                    last_draw = time.time()
        except KeyboardInterrupt:
            print("\nStopped.")
        finally:
            ser.close()


def cmd_settime(args):
    ser = open_port(args.port)
    ok = set_time(ser)
    ser.close()
    sys.exit(0 if ok else 1)


def cmd_identify(args):
    ser = open_port(args.port)
    answer = send_command(ser, f"I {args.bay}", "# identify")
    ser.close()
    if answer is None:
        sys.exit("No answer from the monitor.")
    print(f"Bay {args.bay} is blinking white for 15 seconds." if args.bay else "Identify off.")


# ---------- log summary ----------
def cmd_summary(args):
    paths = []
    for pattern in args.logs:
        paths.extend(sorted(glob.glob(pattern)) or [pattern])

    rows = []
    for path in paths:
        try:
            with open(path, errors="replace") as f:
                rows.extend(r for r in (parse_line(line) for line in f) if r)
        except OSError as err:
            print(f"Skipping {path}: {err}")
    if not rows:
        sys.exit("No data lines found.")

    # order by clock when it was set, otherwise by boot and uptime
    rows.sort(key=lambda r: (r["time"] or "", r["boot"], r["up_s"]))

    # one session = one battery sitting in one bay until it is removed
    sessions = []
    current = {}
    for r in rows:
        bay = r["bay"]
        if r["state"] == "EMPTY":
            if bay in current:
                s = current.pop(bay)
                s["end"] = r["time"]
                s["ah"] = max(s["ah"], r["ah"])
                s["charge_min"] = max(s["charge_min"], r["charge_min"])
                sessions.append(s)
            continue
        if r["state"] == "FAULT":
            continue
        s = current.setdefault(bay, {"bay": bay, "start": r["time"], "end": "", "ah": 0.0,
                                     "charge_min": 0, "reached_full": False, "rest_volts": None})
        s["ah"] = max(s["ah"], r["ah"])
        s["charge_min"] = max(s["charge_min"], r["charge_min"])
        if r["state"] == "FULL":
            s["reached_full"] = True
            # resting voltage: the last reading after an hour at full
            if r["full_min"] >= 60:
                s["rest_volts"] = r["volts"]
    sessions.extend(current.values())
    sessions.sort(key=lambda s: (s["bay"], s["start"]))

    writer = csv.writer(open(args.out, "w", newline="")) if args.out else None
    header = ["bay", "start", "end", "ah_returned", "charge_min", "reached_full", "rest_volts"]
    if writer:
        writer.writerow(header)
    print(f"{'Bay':>3}  {'Start':<19} {'End':<19} {'Ah':>6} {'Chg min':>7} {'Full':>4} {'Rest V':>6}")
    print("-" * 72)
    for s in sessions:
        rest = f"{s['rest_volts']:.2f}" if s["rest_volts"] is not None else ""
        end = s["end"] or "(still in)"
        print(f"{s['bay']:>3}  {s['start']:<19} {end:<19} {s['ah']:>6.2f} {s['charge_min']:>7} "
              f"{'yes' if s['reached_full'] else 'no':>4} {rest:>6}")
        if writer:
            writer.writerow([s["bay"], s["start"], s["end"], f"{s['ah']:.3f}", s["charge_min"],
                             int(s["reached_full"]), rest])
    if args.out:
        print(f"\nWrote {args.out}")


def main():
    parser = argparse.ArgumentParser(description="Pit PC tool for the battery charge monitor")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("live", help="live table and PC-side logging")
    p.add_argument("--port", help="serial port, for example COM5 or /dev/ttyUSB0")
    p.add_argument("--logdir", default="logs", help="folder for PC-side CSV files")
    p.add_argument("--set-time", action="store_true", help="set the monitor clock first")
    p.set_defaults(func=cmd_live)

    p = sub.add_parser("settime", help="set the monitor clock from this PC")
    p.add_argument("--port")
    p.set_defaults(func=cmd_settime)

    p = sub.add_parser("identify", help="blink one bay's lightbar")
    p.add_argument("bay", type=int, help="bay number 1 to 15, or 0 to stop")
    p.add_argument("--port")
    p.set_defaults(func=cmd_identify)

    p = sub.add_parser("summary", help="summarize SD card or PC logs per bay")
    p.add_argument("logs", nargs="+", help="log files or patterns")
    p.add_argument("--out", help="also write the summary to this CSV file")
    p.set_defaults(func=cmd_summary)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
