// The monitor speaks plain text lines at 9600 baud. Data lines are CSV,
// lines starting with "#" are status and replies. This file turns a line
// into a typed message and builds the commands the app sends.

export const NUM_BAYS = 15;
export const BAUD = 9600;

export type BayState = 'EMPTY' | 'CHARGING' | 'TAPER' | 'FULL' | 'IDLE' | 'FAULT' | 'CHECK';
export type QueueMark = '-' | 'Q' | 'N' | 'U';

export interface Reading {
  tag: 'E' | 'S' | 'L';
  time: string; // "2026-11-15T09:00:00" in rack-local time, "" if the clock is not set
  boot: number;
  upS: number;
  bay: number;
  charger: number;
  bank: number;
  state: BayState;
  volts: number;
  amps: number;
  pct: number;
  ah: number;
  chargeMin: number;
  fullMin: number;
  batt: number; // battery id in this bay, 0 = unassigned
  q: QueueMark; // place in the match order: none, waiting, next, used
  v0: number; // volts when plugged in, 0 = not measured
  ir: number; // milliohms at the start of charging, 0 = not measured
}

export interface SessionRecord {
  seq: number;
  end: string; // rack-local time the battery left, "" if the clock was not set
  batt: number;
  bay: number;
  full: boolean;
  ah: number;
  chargeMin: number;
  v0: number;
  restV: number;
  ir?: number; // milliohms, 0 or missing = not measured (older firmware and saved history)
}

export interface OrderItem {
  bay: number;
  used: boolean;
}

export const FLAG_ORDER = 1;
export const FLAG_RECYCLE = 2;
export const FLAG_SKIP = 4;

export type Message =
  | { kind: 'reading'; r: Reading }
  | { kind: 'session'; s: SessionRecord }
  | { kind: 'status'; fw: string; boot: number; clock: string | null; sess: number }
  | { kind: 'bays'; ids: number[] }
  | { kind: 'order'; flags: number; next: number; items: OrderItem[] }
  | { kind: 'marks'; marks: number[] }
  | { kind: 'set'; brightness: number; quietFrom: number; quietTo: number; quietNow: boolean }
  | { kind: 'alert'; bay: number }
  | { kind: 'backups'; ids: number[] }
  | { kind: 'win' }
  | { kind: 'timeSet'; clock: string }
  | { kind: 'timeError' }
  | { kind: 'identify'; bay: number }
  | { kind: 'liveOn' }
  | { kind: 'sessionsEnd'; last: number }
  | { kind: 'resumed'; outageS: number }
  | { kind: 'hw'; clock: string; sd: string }
  | { kind: 'sdRestart' }
  | { kind: 'map'; bays: number[] }
  | { kind: 'i2c'; part: 'mux' | 'main' | 'ch' | 'end' | 'cleared'; ch?: number; addrs?: number[]; fails?: Record<number, number>; ok?: boolean }
  | { kind: 'note'; text: string };

const STATES: BayState[] = ['EMPTY', 'CHARGING', 'TAPER', 'FULL', 'IDLE', 'FAULT', 'CHECK'];

function int(s: string): number {
  return /^-?\d+$/.test(s) ? parseInt(s, 10) : NaN;
}

function num(s: string): number {
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}

function intList(parts: string[]): number[] | null {
  const out = parts.map(int);
  return out.length === NUM_BAYS && out.every((v) => v >= 0 && v <= 255) ? out : null;
}

/** Seconds since 2000-01-01 in rack-local time, as the firmware counts them. */
export function epoch2000ToLocalIso(seconds: number): string {
  if (!seconds) return '';
  return new Date(Date.UTC(2000, 0, 1) + seconds * 1000).toISOString().slice(0, 19);
}

function parseReading(f: string[]): Reading | null {
  // 14 fields from firmware 1.x, 17 from 2.0, 18 from 2.1
  if (f.length !== 14 && f.length !== 17 && f.length !== 18) return null;
  if (!STATES.includes(f[7] as BayState)) return null;
  const r: Reading = {
    tag: f[0] as Reading['tag'],
    time: f[1],
    boot: int(f[2]),
    upS: int(f[3]),
    bay: int(f[4]),
    charger: int(f[5]),
    bank: int(f[6]),
    state: f[7] as BayState,
    volts: num(f[8]),
    amps: num(f[9]),
    pct: int(f[10]),
    ah: num(f[11]),
    chargeMin: int(f[12]),
    fullMin: int(f[13]),
    batt: f.length >= 17 ? int(f[14]) : 0,
    q: f.length >= 17 ? (f[15] as QueueMark) : '-',
    v0: f.length >= 17 ? num(f[16]) : 0,
    ir: f.length >= 18 ? int(f[17]) : 0,
  };
  const numbers = [r.boot, r.upS, r.bay, r.charger, r.bank, r.volts, r.amps, r.pct, r.ah, r.chargeMin, r.fullMin, r.batt, r.v0, r.ir];
  if (numbers.some(Number.isNaN)) return null;
  if (r.bay < 1 || r.bay > NUM_BAYS || !'-QNU'.includes(r.q) || r.q.length !== 1) return null;
  if (r.time && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(r.time)) return null;
  return r;
}

function parseSession(f: string[]): SessionRecord | null {
  if (f.length !== 10 && f.length !== 11) return null; // 11 from firmware 2.1
  const s: SessionRecord = {
    seq: int(f[1]),
    end: '',
    batt: int(f[3]),
    bay: int(f[4]),
    full: f[5] === '1',
    ah: num(f[6]),
    chargeMin: int(f[7]),
    v0: num(f[8]),
    restV: num(f[9]),
    ir: f.length === 11 ? int(f[10]) : 0,
  };
  const endSeconds = int(f[2]);
  if ([s.seq, endSeconds, s.batt, s.bay, s.ah, s.chargeMin, s.v0, s.restV, s.ir].some(Number.isNaN)) return null;
  if (s.bay < 1 || s.bay > NUM_BAYS || s.seq < 1) return null;
  s.end = epoch2000ToLocalIso(endSeconds);
  return s;
}

function parseStatus(f: string[]): Message | null {
  // # fw,2.0.0,boot,12,clock,2026-11-15T09:00:00,sess,3
  if (f.length < 6 || f[2] !== 'boot' || f[4] !== 'clock') return null;
  const boot = int(f[3]);
  if (Number.isNaN(boot)) return null;
  const sess = f[6] === 'sess' ? int(f[7] ?? '') : 0;
  return { kind: 'status', fw: f[1], boot, clock: f[5] === 'NOT SET' ? null : f[5], sess: Number.isNaN(sess) ? 0 : sess };
}

function parseI2c(f: string[]): Message | null {
  // 44 answers. 44/35 answers but 35 percent of its test reads failed, 44? all of them
  const hex = (xs: string[]) => {
    const addrs: number[] = [];
    const fails: Record<number, number> = {};
    for (const x of xs) {
      const m = /^([0-9A-Fa-f]{1,2})(\?|\/(\d{1,3}))?$/.exec(x);
      if (!m) return null;
      const a = parseInt(m[1], 16);
      addrs.push(a);
      if (m[2] === '?') fails[a] = 100;
      else if (m[3]) fails[a] = Math.min(100, parseInt(m[3], 10));
    }
    return { addrs, fails };
  };
  const part = f[1];
  if (part === 'mux') return { kind: 'i2c', part, ok: f[2] === '1' };
  if (part === 'end') return { kind: 'i2c', part };
  // # i2c,cleared on the main bus, # i2c,cleared,ch,1 when a pod held it
  if (part === 'cleared') {
    const ch = f[2] === 'ch' ? int(f[3] ?? '') : NaN;
    return Number.isNaN(ch) ? { kind: 'i2c', part } : { kind: 'i2c', part, ch };
  }
  if (part === 'main') {
    const got = hex(f.slice(2));
    return got ? { kind: 'i2c', part, ...got } : null;
  }
  if (part === 'ch') {
    const ch = int(f[2] ?? '');
    const got = hex(f.slice(3));
    return !Number.isNaN(ch) && got ? { kind: 'i2c', part, ch, ...got } : null;
  }
  return null;
}

function parseOrder(f: string[]): Message | null {
  // # order,flags,next,3,7u,1
  const flags = int(f[1] ?? '');
  const next = int(f[2] ?? '');
  if (Number.isNaN(flags) || Number.isNaN(next)) return null;
  const items: OrderItem[] = [];
  for (const part of f.slice(3)) {
    const m = /^(\d+)(u?)$/.exec(part);
    if (!m) return null;
    const bay = parseInt(m[1], 10);
    if (bay < 1 || bay > NUM_BAYS) return null;
    items.push({ bay, used: m[2] === 'u' });
  }
  return { kind: 'order', flags, next, items };
}

/** Returns null for blank lines, the CSV header, and anything garbled. */
export function parseLine(raw: string): Message | null {
  const line = raw.trim();
  if (!line || line.startsWith('tag,')) return null;
  const f = line.split(',');

  if (line.startsWith('#')) {
    const head = f[0];
    if (head === '# fw') return parseStatus(f);
    // # hw,clock,OK,sd,NO REPLY   the power-up check
    if (head === '# hw') return f[1] === 'clock' && f[3] === 'sd' && f[2] && f[4] ? { kind: 'hw', clock: f[2], sd: f[4] } : null;
    // # i2c,mux,1  # i2c,main,68  # i2c,ch,0,40,41/35,44  # i2c,end   from the D scan
    if (head === '# i2c') return parseI2c(f);
    // # map,1,2,3,...  the bay each sensor feeds, index = mux channel * 3 + bank
    if (head === '# map') {
      const bays = intList(f.slice(1));
      return bays && bays.length === NUM_BAYS ? { kind: 'map', bays } : null;
    }
    // the SD logger restart, with its escape characters on the same line
    if (line.startsWith('# sd restart')) return { kind: 'sdRestart' };
    if (head === '# bays') {
      const ids = intList(f.slice(1));
      return ids ? { kind: 'bays', ids } : null;
    }
    if (head === '# marks') {
      const marks = intList(f.slice(1));
      return marks ? { kind: 'marks', marks } : null;
    }
    if (head === '# order') return parseOrder(f);
    if (head === '# set') {
      // firmware 2.0 sends only the brightness
      const [brightness, quietFrom, quietTo, quietNow] = [1, 2, 3, 4].map((k) => int(f[k] ?? '0'));
      if ([brightness, quietFrom, quietTo, quietNow].some(Number.isNaN)) return null;
      return { kind: 'set', brightness, quietFrom, quietTo, quietNow: quietNow === 1 };
    }
    if (head === '# alert') {
      const bay = int(f[1] ?? '');
      return Number.isNaN(bay) ? null : { kind: 'alert', bay };
    }
    if (head === '# win') return { kind: 'win' };
    if (head === '# backups') {
      const ids = [int(f[1] ?? ''), int(f[2] ?? '')];
      return ids.some(Number.isNaN) ? null : { kind: 'backups', ids };
    }
    if (head === '# time set') return f[1] ? { kind: 'timeSet', clock: f[1] } : null;
    if (head === '# time error') return { kind: 'timeError' };
    if (head === '# identify') {
      const bay = int(f[1] ?? '');
      return Number.isNaN(bay) ? null : { kind: 'identify', bay };
    }
    if (head === '# live on') return { kind: 'liveOn' };
    if (head === '# sessions') {
      const last = int(f[1] ?? '');
      return Number.isNaN(last) ? null : { kind: 'sessionsEnd', last };
    }
    if (head.startsWith('# resumed')) {
      const outageS = int(f[1] ?? '');
      return Number.isNaN(outageS) ? null : { kind: 'resumed', outageS };
    }
    return { kind: 'note', text: line.slice(1).trim() };
  }

  if (f[0] === 'X') {
    const s = parseSession(f);
    return s ? { kind: 'session', s } : null;
  }
  if (f[0] === 'E' || f[0] === 'S' || f[0] === 'L') {
    const r = parseReading(f);
    return r ? { kind: 'reading', r } : null;
  }
  return null;
}

// ---------- commands ----------
function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export const cmd = {
  status: () => '?',
  dump: () => 'G',
  live: () => 'L',
  setTime: (d: Date) =>
    `T ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
  assign: (bay: number, id: number) => `A ${bay} ${id}`,
  order: (items: OrderItem[]) => ('O ' + items.map((i) => i.bay + (i.used ? 'u' : '')).join(',')).trim(),
  flags: (flags: number) => `F ${flags}`,
  mark: (bay: number, color: number) => `C ${bay} ${color}`,
  brightness: (b: number) => `B ${b}`,
  identify: (bay: number) => `I ${bay}`,
  sessionsAfter: (seq: number) => `H ${seq}`,
  animation: () => 'Z',
  checkHardware: () => 'V',
  scanI2c: () => 'D',
  map: (bays: number[]) => `P ${bays.join(' ')}`,
  mapReset: () => 'P 0',
  alert: (bay: number, seconds: number) => `M ${bay} ${Math.round(seconds)}`,
  win: () => 'W',
  quiet: (from: number, to: number) => `Q ${from} ${to}`,
  backups: (ids: number[]) => `K ${ids[0] ?? 0} ${ids[1] ?? 0}`,
};

/** Colors the firmware knows for manual marks. Index 0 is "off". */
export const MARK_COLORS = [
  { name: 'Off', css: 'transparent' },
  { name: 'White', css: '#ffffff' },
  { name: 'Red', css: '#ff3b30' },
  { name: 'Orange', css: '#ff6a1a' },
  { name: 'Yellow', css: '#ffb400' },
  { name: 'Green', css: '#30d158' },
  { name: 'Light blue', css: '#40b0ff' },
  { name: 'Blue', css: '#2a5cff' },
  { name: 'Purple', css: '#9a4dff' },
  { name: 'Pink', css: '#ff3d86' },
];
