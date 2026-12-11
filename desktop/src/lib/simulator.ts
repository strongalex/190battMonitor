// A pretend rack that speaks the same serial protocol as the firmware, so
// the app can be explored and tested with nothing plugged in. The charge
// logic mirrors firmware/batt_monitor/batt_monitor.ino.
import { Transport } from './link';
import { BayState, NUM_BAYS } from './protocol';

interface SimBay {
  // the battery and charger
  present: boolean;
  charger: boolean;   // false = this charger bank is not charging
  irOhm: number;      // the battery's resistance, plus leads
  onFor: number;      // seconds the charger has pushed current
  irMilli: number;    // what the firmware measured
  rest: number;
  need: number;
  since: number;
  done: boolean;
  v: number;
  i: number;
  // what the firmware thinks
  state: BayState | 'CHARGING';
  pending: string;
  pendingFor: number;
  pct: number;
  ah: number;
  chargeSec: number;
  fullAt: number;
  fulled: boolean;
  v0: number;
  restV: number;
  left: boolean;      // pulled, waiting out the used grace period
  outS: number;
  stateFor: number;   // seconds in the current state
  sawEmpty: boolean;  // read empty since its last battery
  noCurrent: boolean; // a new battery has had no charge current yet
}

const HOLD: Record<string, number> = { FULL: 10, IDLE: 30, CHECK: 1 };
const CHECK_S = 60;

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function localIso(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function epoch2000Local(ms: number): number {
  const d = new Date(ms);
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(2000, 0, 1)) / 1000);
}

function mapf(x: number, inLo: number, inHi: number, outLo: number, outHi: number): number {
  const t = Math.min(1, Math.max(0, (x - inLo) / (inHi - inLo)));
  return outLo + t * (outHi - outLo);
}

export class SimRack implements Transport {
  label = 'Demo rack';
  /** Simulated seconds per real second. Charging a battery takes about an hour of rack time. */
  speed = 60;
  bays: SimBay[] = [];
  batt = new Array<number>(NUM_BAYS).fill(0);
  rank = new Array<number>(NUM_BAYS).fill(0);
  mark = new Array<number>(NUM_BAYS).fill(0);
  used = new Array<boolean>(NUM_BAYS).fill(false);
  flags = 0;
  brightness = 60;
  quietFrom = 22;  // same default as the firmware
  quietTo = 6;
  backups = [0, 0];
  map = Array.from({ length: NUM_BAYS }, (_, n) => (n % 3) * 5 + Math.floor(n / 3) + 1);  // bay each sensor feeds, one pod per row
  alertBay = 0;
  private alertLeft = 0;          // real seconds
  clockSet = true;
  sessions: string[] = [];
  sessSeq = 0;

  private nowMs = Date.now();     // the rack's clock
  private upS = 0;
  private boot = 7;
  private liveLeft = 0;           // real seconds of live output left
  private liveDue = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onLine: (line: string) => void = () => {};
  private rx = '';
  private nextBay = 0;

  constructor() {
    for (let b = 0; b < NUM_BAYS; b++) {
      this.bays.push({
        present: false, charger: true, irOhm: 0.02, onFor: 0, irMilli: 0, rest: 12.3, need: 0, since: 0, done: false, v: 0, i: 0,
        state: 'EMPTY', pending: 'EMPTY', pendingFor: 0, pct: 0, ah: 0, chargeSec: 0, fullAt: 0, fulled: false, v0: 0, restV: 0, left: false, outS: 0,
        stateFor: 0, sawEmpty: false, noCurrent: false,
      });
    }
  }

  // ---------- Transport ----------
  async open(onLine: (line: string) => void): Promise<void> {
    this.onLine = onLine;
    this.emit('tag,time,boot,up_s,bay,charger,bank,state,volts,amps,pct,ah,charge_min,full_min,batt,q,v0,ir_mohm');
    this.printStatus();
    this.timer = setInterval(() => this.tick(0.25), 250);
  }

  async write(text: string): Promise<void> {
    this.rx += text;
    let nl: number;
    while ((nl = this.rx.indexOf('\n')) >= 0) {
      const line = this.rx.slice(0, nl).trim();
      this.rx = this.rx.slice(nl + 1);
      if (line) setTimeout(() => this.handle(line), 5);
    }
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---------- demo controls, not part of the protocol ----------
  plug(bay: number, restVolts: number, needAh: number) {
    const s = this.bays[bay - 1];
    Object.assign(s, { present: true, rest: restVolts, need: needAh, since: 0, done: false });
  }

  pull(bay: number) {
    this.bays[bay - 1].present = false;
  }

  /** Jump the rack forward, for setting up a scene. */
  skip(seconds: number) {
    const live = this.liveLeft;
    this.liveLeft = 0;
    for (let t = 0; t < seconds; t += 1) this.step(1);
    this.liveLeft = live;
  }

  // ---------- model ----------
  private emit(line: string) {
    this.onLine(line);
  }

  private tick(realSeconds: number) {
    const total = realSeconds * this.speed;
    const steps = Math.max(1, Math.round(total / 0.5));
    for (let k = 0; k < steps; k++) this.step(total / steps);
    if (this.alertBay) {
      this.alertLeft -= realSeconds;
      if (this.alertLeft <= 0) {
        this.alertBay = 0;
        this.emit('# alert,0');
      }
    }
    if (this.liveLeft > 0) {
      this.liveLeft -= realSeconds;
      this.liveDue -= realSeconds;
      if (this.liveDue <= 0) {
        this.liveDue = 2;
        for (let b = 0; b < NUM_BAYS; b++) this.printReading('L', b);
      }
    }
  }

  private step(dt: number) {
    this.nowMs += dt * 1000;
    this.upS += dt;
    for (let b = 0; b < NUM_BAYS; b++) {
      this.stepBattery(this.bays[b], dt);
      this.stepFirmware(b, dt);
      this.stepGrace(b, dt);
    }
    this.findNext();
  }

  // a pulled battery counts as used after a minute out of the rack
  private stepGrace(b: number, dt: number) {
    const s = this.bays[b];
    if (!s.left) return;
    s.outS += dt;
    if (s.outS < 60) return;
    s.left = false;
    if (this.flags & 1 && this.rank[b] && !this.used[b]) {
      this.used[b] = true;
      this.findNext();
      this.printOrder();
    }
  }

  private stepBattery(s: SimBay, dt: number) {
    if (!s.present) {
      s.v = 0;
      s.i = 0;
      return;
    }
    s.since += dt;
    let on = s.charger && s.since >= 3 && !s.done;
    if (on && s.need <= 0.05) {
      // a charger pushes current into any new battery for a moment, full or not
      if (s.since < 6) {
        s.onFor += dt;
        s.i = 1.5;
        s.v = 13.6;
        return;
      }
      s.done = true;
      on = false;
    }
    if (!on) {
      s.onFor = 0;
      s.i = s.done ? 0.02 : 0;
      s.v = s.done ? 13.2 : s.rest;
      return;
    }
    s.onFor += dt;
    if (s.need > 1) {
      s.i = 5;
      s.v = Math.max(s.rest + 0.4, 14.4 - (s.need - 1) * 0.5);
      if (s.onFor <= 1) s.v = s.rest + s.i * s.irOhm; // the first instant: only the resistance step
    } else {
      s.i = 5 * s.need;
      s.v = 14.4;
      if (s.i < 0.25) s.done = true;
    }
    s.need -= (s.i * dt) / 3600;
  }

  private stepFirmware(b: number, dt: number) {
    const s = this.bays[b];
    let target = s.v < 2 ? 'EMPTY' : s.i >= 0.3 ? 'CHARGING' : s.v >= 12.7 ? 'FULL' : 'IDLE';
    // a new battery waits for current; one that never gets any shows red, even when full
    if (target === 'EMPTY') {
      s.sawEmpty = true;
      s.noCurrent = false;
    } else if (s.state === 'EMPTY' && s.sawEmpty) {
      s.sawEmpty = false;
      s.noCurrent = true;
    }
    if (s.i >= 0.3) s.noCurrent = false;
    if (s.noCurrent && (target === 'FULL' || target === 'IDLE')) {
      target = s.state === 'IDLE' || (s.state === 'CHECK' && s.stateFor >= CHECK_S) ? 'IDLE' : 'CHECK';
    }
    s.stateFor += dt;
    if (target !== s.pending) {
      s.pending = target;
      s.pendingFor = 0;
    }
    s.pendingFor += dt;
    if (s.state === 'EMPTY' && target !== 'EMPTY' && s.i < 0.3) s.v0 = Math.max(s.v0, s.v);
    if (!s.irMilli && s.v0 && s.chargeSec === 0 && s.i >= 4) s.irMilli = Math.max(1, Math.round(((s.v - s.v0) / s.i) * 1000));

    const hold = target === 'IDLE' && (s.state === 'EMPTY' || s.state === 'CHECK') ? 4 : HOLD[target] ?? 2;
    if (s.pending !== s.state && s.pendingFor >= hold) this.setState(b, target as BayState);

    if (s.state === 'CHARGING') {
      const p = Math.floor(s.i >= 4 || s.v < 14 ? mapf(s.v, 12, 14.4, 5, 75) : mapf(s.i, 4, 0.3, 75, 99));
      if (p > s.pct) {
        const taperStarts = s.pct < 75 && p >= 75;
        s.pct = p;
        if (taperStarts) this.printReading('E', b);
      }
      s.chargeSec += dt;
    } else if (s.state === 'FULL' && target === 'FULL' && this.nowMs / 1000 - s.fullAt >= 3600) {
      s.restV = s.v;
    }
    if (s.state !== 'EMPTY' && s.i > 0.03) s.ah += (s.i * dt) / 3600;
  }

  private setState(b: number, st: BayState) {
    const s = this.bays[b];
    const was = s.state;
    s.state = st;
    s.stateFor = 0;
    s.left = false;
    if (st === 'EMPTY') {
      if (was === 'CHARGING' || was === 'FULL' || was === 'IDLE' || was === 'CHECK') {
        s.left = true;
        s.outS = 0;
      }
      this.printReading('E', b);
      this.endSession(b);
      Object.assign(s, { ah: 0, chargeSec: 0, fullAt: 0, pct: 0, v0: 0, restV: 0, irMilli: 0, fulled: false });
      if (this.alertBay === b + 1) {
        this.alertBay = 0;
        this.emit('# alert,0');
      }
      return;
    }
    if (st === 'CHARGING') s.fullAt = 0;
    if (st === 'FULL') {
      if (!s.fullAt) s.fullAt = this.nowMs / 1000;
      s.pct = 100;
      s.fulled = true;
      if (this.flags & 2 && this.used[b]) {
        const old = this.rank[b];
        for (let k = 0; k < NUM_BAYS; k++) if (this.rank[k] > old) this.rank[k]--;
        this.rank[b] = this.rank.filter((r) => r > 0).length;
        this.used[b] = false;
        this.findNext();
        this.printOrder();
      }
    }
    this.printReading('E', b);
  }

  private endSession(b: number) {
    const s = this.bays[b];
    if (!s.fulled && s.chargeSec < 60) return;
    const line = ['X', ++this.sessSeq, this.clockSet ? epoch2000Local(this.nowMs) : 0, this.batt[b], b + 1, s.fulled ? 1 : 0,
      s.ah.toFixed(3), Math.floor(s.chargeSec / 60), s.v0.toFixed(2), s.restV.toFixed(2), s.irMilli].join(',');
    this.sessions.push(line);
    if (this.sessions.length > 20) this.sessions.shift();
    this.emit(line);
  }

  private findNext(print = true) {
    let best = 255, bestFull = 255, first = 0, firstFull = 0;
    for (let b = 0; b < NUM_BAYS; b++) {
      const r = this.rank[b];
      const st = this.bays[b].state;
      if (!r || this.used[b] || st === 'EMPTY' || st === 'FAULT' || (this.batt[b] && this.backups.includes(this.batt[b]))) continue;
      if (r < best) { best = r; first = b + 1; }
      if (st === 'FULL' && r < bestFull) { bestFull = r; firstFull = b + 1; }
    }
    const pick = this.flags & 4 && firstFull ? firstFull : first;
    const moved = pick !== this.nextBay;
    this.nextBay = pick;
    if (moved && print && this.timer) this.printOrder(); // the firmware prints when the light moves
  }

  // ---------- output ----------
  private printStatus() {
    this.emit(`# fw,2.15.0-demo,boot,${this.boot},clock,${this.clockSet ? localIso(this.nowMs) : 'NOT SET'},sess,${this.sessSeq}`);
    this.emit('# hw,clock,OK,sd,OK');
  }

  private quietNow(): boolean {
    if (this.quietFrom === this.quietTo) return false;
    const h = new Date(this.nowMs).getHours();
    return this.quietFrom < this.quietTo ? h >= this.quietFrom && h < this.quietTo : h >= this.quietFrom || h < this.quietTo;
  }

  private printSet() {
    this.emit(`# set,${this.brightness},${this.quietFrom},${this.quietTo},${this.quietNow() ? 1 : 0}`);
  }

  private printOrder() {
    const parts: string[] = [];
    for (let r = 1; r <= NUM_BAYS; r++) {
      const b = this.rank.indexOf(r);
      if (b >= 0) parts.push(b + 1 + (this.used[b] ? 'u' : ''));
    }
    this.emit(['# order', this.flags, this.nextBay, ...parts].join(','));
  }

  private printReading(tag: string, b: number) {
    const s = this.bays[b];
    const state = s.state === 'CHARGING' && s.pct >= 75 ? 'TAPER' : s.state;
    const fullMin = s.state === 'FULL' ? Math.floor((this.nowMs / 1000 - s.fullAt) / 60) : 0;
    const q = !this.rank[b] ? '-' : this.used[b] ? 'U' : b + 1 === this.nextBay ? 'N' : 'Q';
    this.emit([tag, this.clockSet ? localIso(this.nowMs) : '', this.boot, Math.floor(this.upS), b + 1, Math.floor(b / 3) + 1, (b % 3) + 1,
      state, s.v.toFixed(2), s.i.toFixed(2), s.pct, s.ah.toFixed(3), Math.floor(s.chargeSec / 60), fullMin, this.batt[b], q, s.v0.toFixed(2), s.irMilli].join(','));
  }

  // ---------- commands ----------
  private handle(line: string) {
    const c = line[0];
    const nums = (line.slice(1).match(/\d+/g) ?? []).map((n) => parseInt(n, 10));
    if (c === '?') {
      this.printStatus();
    } else if (c === 'D') {
      this.emit('# i2c,mux,1');
      this.emit('# i2c,main,68');
      for (let ch = 0; ch < 8; ch++) this.emit(ch < 5 ? `# i2c,ch,${ch},40,41,44` : `# i2c,ch,${ch}`);
      this.emit('# i2c,end');
    } else if (c === 'L') {
      if (this.liveLeft <= 0) this.emit('# live on');
      this.liveLeft = 60;
      this.liveDue = 0;
    } else if (c === 'I') {
      this.emit(`# identify,${nums[0] ?? 0}`);
    } else if (c === 'T') {
      const [y, mo, d, h, mi, s] = nums;
      if (nums.length === 6 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && s <= 59) {
        this.nowMs = new Date(y, mo - 1, d, h, mi, s).getTime();
        this.clockSet = true;
        this.emit(`# time set,${localIso(this.nowMs)}`);
      } else {
        this.emit('# time error');
      }
    } else if (c === 'G') {
      this.emit('# bays,' + this.batt.join(','));
      this.printOrder();
      this.emit('# marks,' + this.mark.join(','));
      this.printSet();
      this.emit(`# backups,${this.backups[0]},${this.backups[1]}`);
      this.emit('# map,' + this.map.join(','));
    } else if (c === 'P') {
      if (nums[0] === 0) this.map = Array.from({ length: 15 }, (_, n) => (n % 3) * 5 + Math.floor(n / 3) + 1);
      else if (nums.length === 15 && new Set(nums).size === 15 && nums.every((n) => n >= 1 && n <= 15)) this.map = nums;
      this.emit('# map,' + this.map.join(','));
    } else if (c === 'A') {
      const [bay, id] = nums;
      if (nums.length === 2 && bay >= 1 && bay <= NUM_BAYS && id <= 255) {
        if (id) this.batt = this.batt.map((v) => (v === id ? 0 : v));
        this.batt[bay - 1] = id;
      }
      this.emit('# bays,' + this.batt.join(','));
    } else if (c === 'O') {
      this.rank.fill(0);
      this.used.fill(false);
      let r = 0;
      for (const m of line.slice(1).matchAll(/(\d+)(u?)/g)) {
        const bay = parseInt(m[1], 10);
        if (bay < 1 || bay > NUM_BAYS || this.rank[bay - 1]) continue;
        this.rank[bay - 1] = ++r;
        this.used[bay - 1] = m[2] === 'u';
      }
      this.findNext(false);
      this.printOrder();
    } else if (c === 'F') {
      if (nums.length) this.flags = nums[0] & 7;
      this.findNext(false);
      this.printOrder();
    } else if (c === 'C') {
      const [bay, color] = nums;
      if (nums.length === 2 && bay <= NUM_BAYS && color <= 9) {
        for (let b = 0; b < NUM_BAYS; b++) if (bay === 0 || bay === b + 1) this.mark[b] = color;
      }
      this.emit('# marks,' + this.mark.join(','));
    } else if (c === 'B') {
      if (nums.length) this.brightness = Math.min(255, Math.max(5, nums[0]));
      this.printSet();
    } else if (c === 'Q') {
      const [from, to] = nums;
      if (nums.length === 2 && from <= 23 && to <= 23) {
        this.quietFrom = from;
        this.quietTo = to;
      }
      this.printSet();
    } else if (c === 'M') {
      const [bay, secs] = nums;
      if (nums.length >= 1 && bay <= NUM_BAYS) {
        this.alertBay = bay;
        this.alertLeft = Math.min(secs || 900, 3600);
      }
      this.emit(`# alert,${this.alertBay}`);
    } else if (c === 'W') {
      this.emit('# win');
    } else if (c === 'K') {
      const [a, b] = nums;
      if (nums.length >= 1 && a <= 250 && (b ?? 0) <= 250) this.backups = [a, b ?? 0];
      this.emit(`# backups,${this.backups[0]},${this.backups[1]}`);
    } else if (c === 'H') {
      const from = nums[0] ?? 0;
      for (const s of this.sessions) if (parseInt(s.split(',')[1], 10) > from) this.emit(s);
      this.emit(`# sessions,${this.sessSeq}`);
    }
  }
}
