// App state and everything that changes it. The monitor owns which battery
// is in which bay, the match order, and the lights. The app owns the
// battery catalog and the session history, and keeps them on this computer.
import { useSyncExternalStore } from 'react';
import { Link, LinkTiming, Transport, WebSerialTransport } from './link';
import { cmd, FLAG_ORDER, Message, NUM_BAYS, OrderItem, parseLine, Reading, SessionRecord } from './protocol';
import { Battery, sessionKey, sortSessions, StoredSession } from './health';
import { SimRack } from './simulator';
import { seedDemo } from './demo';
import { load, save } from './storage';

export interface BayView extends Reading {
  at: number;    // when this computer heard it
  since: number; // when this computer first saw the bay in its current state
}

/** A battery leaving the rack, as the app saw it. */
export interface Pull {
  batt: number;
  bay: number;
  at: string; // rack clock time, "2026-11-15T09:31:23"
}

export interface TracePoint {
  t: number;
  v: number;
  i: number;
  pct: number;
}

export interface PortChoice {
  portId: string;
  displayName?: string;
  portName?: string;
  vendorId?: string;
  productId?: string;
}

export interface LogLine {
  t: number;
  dir: 'in' | 'out';
  text: string;
}

export interface PitState {
  conn: 'off' | 'connecting' | 'on';
  demo: boolean;
  portLabel: string;
  error: string | null;
  // clockAt is when the clock reading arrived, by this computer's time
  status: { fw: string; boot: number; clock: string | null; clockAt: number; sess: number } | null;
  hw: { clock: string; sd: string } | null;  // clock and SD check at power-up
  map: number[] | null;  // bay each sensor feeds, index = mux channel * 3 + bank
  // the last I2C scan; ch holds each mux channel's addresses
  // the last D scan. fails holds the percent of test reads that failed, by address
  i2c: { done: boolean; at: number; mux: boolean; main: number[]; mainFails: Record<number, number>; ch: number[][]; fails: Record<number, number>[] } | null;
  // times the monitor freed a held bus since connecting, on the main bus and per mux channel
  jams: { main: number; ch: number[] };
  bays: (BayView | null)[];
  ids: number[];
  order: { flags: number; next: number; items: OrderItem[] };
  marks: number[];
  brightness: number;
  identifyBay: number;
  alertBay: number;     // match alert running on the rack, 0 = none
  quietFrom: number;    // quiet hours, from == to means off
  quietTo: number;
  quietNow: boolean;    // the rack is dimmed right now
  backups: number[];    // cart backup battery ids, as the monitor has them
  catalog: Battery[];
  pulls: Pull[];        // recent pulls, newest last, for the match log
  sessions: StoredSession[];
  log: LogLine[];
  portChoices: PortChoice[] | null; // the desktop app's own port picker
  traceVersion: number;
}

interface Shell {
  platform: string;
  match13?: import('./match13').M13Bridge;
  tba?: import('./match13').M13Bridge;
  nexus?: import('./match13').M13Bridge;
  savePdf?: (name: string) => Promise<string | null>;
  openStream?: (url: string) => void;
  onPortList(cb: (ports: PortChoice[]) => void): void;
  choosePort(portId: string): void;
}

declare global {
  interface Window {
    pitShell?: Shell;
  }
}

const zeros = () => new Array<number>(NUM_BAYS).fill(0);

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export interface PortId {
  vendor: number;
  product: number;
}

/**
 * The port to reconnect to on its own: the USB adapter the monitor was last
 * on, or the only USB serial port there is. Never a guess between several,
 * since Windows lists built-in and Bluetooth serial ports too.
 */
export function pickRememberedPort<P extends { getInfo(): { usbVendorId?: number; usbProductId?: number } }>(
  ports: P[], last: PortId | null,
): P | undefined {
  const usb = ports.filter((p) => p.getInfo().usbVendorId);
  if (last) {
    const same = usb.filter((p) => p.getInfo().usbVendorId === last.vendor && (p.getInfo().usbProductId ?? 0) === last.product);
    if (same.length === 1) return same[0];
  }
  return usb.length === 1 ? usb[0] : undefined;
}

/** This computer's clock in the rack's format, for when the rack's is not set. */
export function localNow(d = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function emptyDevice() {
  return {
    status: null,
    hw: null,
    i2c: null,
    jams: { main: 0, ch: [] as number[] },
    map: null,
    bays: new Array<BayView | null>(NUM_BAYS).fill(null),
    ids: zeros(),
    order: { flags: 0, next: 0, items: [] as OrderItem[] },
    marks: zeros(),
    brightness: 60,
    identifyBay: 0,
    alertBay: 0,
    quietFrom: 0,
    quietTo: 0,
    quietNow: false,
    backups: [0, 0],
  };
}

export class Pit {
  state: PitState;
  sim: SimRack | null = null;
  readonly traces = new Map<number, TracePoint[]>();
  private link: Link | null = null;
  private listeners = new Set<() => void>();
  private notifyQueued = false;
  private keepalive: ReturnType<typeof setInterval> | null = null;
  private identifyTimer: ReturnType<typeof setTimeout> | null = null;
  private ns = 'pit190';

  constructor(private timing?: LinkTiming) {
    this.state = {
      conn: 'off',
      demo: false,
      portLabel: '',
      error: null,
      ...emptyDevice(),
      catalog: [],
      sessions: [],
      pulls: [],
      log: [],
      portChoices: null,
      traceVersion: 0,
    };
    this.loadLibrary();
    if (typeof window !== 'undefined' && window.pitShell) {
      window.pitShell.onPortList((ports) => this.set({ portChoices: ports }));
    }
  }

  // ---------- store plumbing ----------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  private set(patch: Partial<PitState>) {
    this.state = { ...this.state, ...patch };
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    // a burst of serial lines becomes one redraw
    queueMicrotask(() => {
      this.notifyQueued = false;
      this.listeners.forEach((fn) => fn());
    });
  }

  private loadLibrary() {
    this.set({
      catalog: load<Battery[]>(`${this.ns}.catalog`, []),
      sessions: load<StoredSession[]>(`${this.ns}.sessions`, []),
      pulls: load<Pull[]>(`${this.ns}.pulls`, []),
    });
  }

  private saveCatalog(catalog: Battery[]) {
    save(`${this.ns}.catalog`, catalog);
    this.set({ catalog });
  }

  private saveSessions(sessions: StoredSession[]) {
    save(`${this.ns}.sessions`, sessions);
    this.set({ sessions });
  }

  clearError() {
    this.set({ error: null });
  }

  // ---------- connecting ----------
  get serialSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  /** Ask for a port (interactive) or quietly reuse one already allowed. */
  async connect(interactive: boolean): Promise<void> {
    if (this.state.conn !== 'off') return;
    if (!this.serialSupported) {
      if (interactive) this.set({ error: 'This browser cannot reach USB serial ports. Use the desktop app, Chrome, or Edge.' });
      return;
    }
    let port: SerialPort | undefined;
    try {
      if (interactive) {
        port = await navigator.serial.requestPort();
      } else {
        port = pickRememberedPort(await navigator.serial.getPorts(), load<PortId | null>('pit190.port', null));
      }
    } catch {
      this.set({ portChoices: null });
      return; // picker dismissed
    }
    this.set({ portChoices: null });
    if (!port) return;
    await this.attach(new WebSerialTransport(port), false, interactive);
    if (this.getState().conn === 'on') {
      const info = port.getInfo();
      if (info.usbVendorId) save('pit190.port', { vendor: info.usbVendorId, product: info.usbProductId ?? 0 });
    }
  }

  choosePort(portId: string) {
    window.pitShell?.choosePort(portId);
    this.set({ portChoices: null });
  }

  async connectDemo(): Promise<void> {
    if (this.state.conn !== 'off') await this.disconnect();
    const sim = new SimRack();
    this.sim = sim;
    await this.attach(sim, true, true);
  }

  async attach(transport: Transport, demo: boolean, reportErrors: boolean): Promise<void> {
    this.ns = demo ? 'pit190.demo' : 'pit190';
    this.traces.clear();
    this.set({ conn: 'connecting', demo, portLabel: transport.label, error: null, ...emptyDevice() });
    this.loadLibrary();
    if (demo && this.sim) {
      const seeded = seedDemo(this.sim, this.state.catalog.length === 0);
      if (seeded) {
        this.saveCatalog(seeded.catalog);
        this.saveSessions(seeded.sessions);
      }
    }

    const link = new Link(
      transport,
      (m) => this.onMessage(m),
      (text, dir) => this.onRaw(text, dir),
      (reason) => this.onClosed(reason),
      this.timing,
    );
    this.link = link;
    try {
      await link.start();
      // Opening the port can reboot the monitor, so give it time to answer.
      const status = await link.request(cmd.status(), (m) => m.kind === 'status', { tries: 8, replyMs: 700 });
      if (status.kind === 'status' && !demo && this.clockNeedsSetting(status.clock)) await this.setClock();
      await link.request(cmd.dump(), (m) => m.kind === 'set');
      await this.syncSessions();
      await this.goLive();
      this.keepalive = setInterval(() => void this.goLive().catch(() => undefined), 20000);
      this.set({ conn: 'on' });
    } catch (err) {
      await link.close().catch(() => undefined);
      this.link = null;
      this.set({
        conn: 'off',
        error: reportErrors ? `Could not talk to the monitor on ${transport.label}. ${(err as Error).message}.` : null,
      });
    }
  }

  private clockNeedsSetting(clock: string | null): boolean {
    if (!clock) return true;
    return Math.abs(new Date(clock).getTime() - Date.now()) > 20000;
  }

  private goLive() {
    return this.need().request(cmd.live(), (m) => m.kind === 'liveOn' || (m.kind === 'reading' && m.r.tag === 'L'), { replyMs: 2600 });
  }

  async disconnect(): Promise<void> {
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = null;
    const link = this.link;
    this.link = null;
    this.sim = null;
    if (link) await link.close().catch(() => undefined);
    this.set({ conn: 'off', portLabel: '' });
  }

  private onClosed(reason: string) {
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = null;
    this.link = null;
    this.set({ conn: 'off', error: reason === 'closed' ? null : 'The monitor was unplugged.' });
  }

  private need(): Link {
    if (!this.link) throw new Error('Not connected to the monitor');
    return this.link;
  }

  // ---------- incoming ----------
  private onRaw(text: string, dir: 'in' | 'out') {
    if (dir === 'in' && text.startsWith('L,')) return; // live lines would drown everything else
    this.set({ log: [...this.state.log.slice(-299), { t: Date.now(), dir, text }] });
  }

  private onMessage(m: Message) {
    switch (m.kind) {
      case 'status':
        this.set({ status: { fw: m.fw, boot: m.boot, clock: m.clock, clockAt: Date.now(), sess: m.sess } });
        break;
      case 'timeSet':
        if (this.state.status) this.set({ status: { ...this.state.status, clock: m.clock, clockAt: Date.now() } });
        // the firmware counts a clock that takes the time as working
        if (this.state.hw && this.state.hw.clock !== 'STOPPED') this.set({ hw: { ...this.state.hw, clock: 'OK' } });
        break;
      case 'hw':
        this.set({ hw: { clock: m.clock, sd: m.sd } });
        break;
      case 'map':
        this.set({ map: m.bays });
        break;
      case 'i2c': {
        if (m.part === 'cleared') {
          const { main, ch } = this.state.jams;
          if (m.ch === undefined) this.set({ jams: { main: main + 1, ch } });
          else {
            const next = [...ch];
            next[m.ch] = (next[m.ch] ?? 0) + 1;
            this.set({ jams: { main, ch: next } });
          }
          break;
        }
        const fresh = { done: false, at: Date.now(), mux: false, main: [], mainFails: {}, ch: [], fails: [] };
        const cur = this.state.i2c ?? fresh;
        if (m.part === 'mux') this.set({ i2c: { ...fresh, mux: !!m.ok } });
        else if (m.part === 'main') this.set({ i2c: { ...cur, main: m.addrs ?? [], mainFails: m.fails ?? {} } });
        else if (m.part === 'ch') {
          const ch = [...cur.ch];
          const fails = [...cur.fails];
          ch[m.ch ?? 0] = m.addrs ?? [];
          fails[m.ch ?? 0] = m.fails ?? {};
          this.set({ i2c: { ...cur, ch, fails } });
        } else this.set({ i2c: { ...cur, done: true, at: Date.now() } });
        break;
      }
      case 'bays':
        this.set({ ids: m.ids });
        break;
      case 'order':
        this.set({ order: { flags: m.flags, next: m.next, items: m.items } });
        break;
      case 'marks':
        this.set({ marks: m.marks });
        break;
      case 'set':
        this.set({ brightness: m.brightness, quietFrom: m.quietFrom, quietTo: m.quietTo, quietNow: m.quietNow });
        break;
      case 'alert':
        this.set({ alertBay: m.bay });
        break;
      case 'backups':
        this.set({ backups: m.ids });
        break;
      case 'session':
        this.addSessions([m.s], 'monitor');
        break;
      case 'reading':
        this.onReading(m.r);
        break;
      default:
        break;
    }
  }

  private onReading(r: Reading) {
    const bays = [...this.state.bays];
    const before = bays[r.bay - 1];
    const same = before && before.state === r.state;
    bays[r.bay - 1] = { ...r, at: Date.now(), since: same ? before.since : Date.now() };

    // remember pulls, so a match can be tied to the battery that ran it
    if (r.tag === 'E' && r.state === 'EMPTY' && r.batt && before && before.state !== 'EMPTY') {
      const pulls = [...this.state.pulls, { batt: r.batt, bay: r.bay, at: r.time || localNow() }].slice(-60);
      save(`${this.ns}.pulls`, pulls);
      this.state = { ...this.state, pulls };
    }
    const patch: Partial<PitState> = { bays };
    if (this.state.ids[r.bay - 1] !== r.batt) {
      const ids = [...this.state.ids];
      ids[r.bay - 1] = r.batt;
      patch.ids = ids;
    }

    // a short history per bay for the live chart
    const t = r.time ? new Date(r.time).getTime() : Date.now();
    let trace = this.traces.get(r.bay);
    if (!trace || r.state === 'EMPTY') {
      trace = [];
      this.traces.set(r.bay, trace);
    }
    const lastPoint = trace[trace.length - 1];
    if (r.state !== 'EMPTY' && r.state !== 'FAULT' && (!lastPoint || t - lastPoint.t >= 20000 || before?.state !== r.state)) {
      trace.push({ t, v: r.volts, i: r.amps, pct: r.pct });
      if (trace.length > 720) trace.shift();
      patch.traceVersion = this.state.traceVersion + 1;
    }
    this.set(patch);
  }

  // ---------- sessions ----------
  private addSessions(records: SessionRecord[], source: StoredSession['source']): number {
    const known = new Set(this.state.sessions.map((s) => s.key));
    const fresh: StoredSession[] = [];
    for (const r of records) {
      const key = sessionKey(r);
      if (known.has(key)) continue;
      known.add(key);
      fresh.push({ ...r, key, source });
    }
    if (fresh.length) this.saveSessions(sortSessions([...this.state.sessions, ...fresh]));
    return fresh.length;
  }

  /** Collect sessions the monitor finished while this app was not listening. */
  private async syncSessions() {
    const link = this.need();
    const syncKey = `${this.ns}.lastSeq`;
    const ask = async (from: number) => {
      const m = await link.request(cmd.sessionsAfter(from), (x) => x.kind === 'sessionsEnd', { replyMs: 3000 });
      return m.kind === 'sessionsEnd' ? m.last : 0;
    };
    const lastSeen = this.state.demo ? 0 : load<number>(syncKey, 0);
    let last = await ask(lastSeen);
    if (last < lastSeen) last = await ask(0); // the monitor's memory was reset, start over
    save(syncKey, last);
  }

  /** Read log files from the monitor's SD card. Returns how many new sessions were found. */
  importLogText(text: string): { found: number; added: number } {
    const records: SessionRecord[] = [];
    for (const line of text.split(/\r?\n/)) {
      const m = parseLine(line);
      if (m?.kind === 'session') records.push(m.s);
    }
    return { found: records.length, added: this.addSessions(records, 'card') };
  }

  deleteSession(key: string) {
    this.saveSessions(this.state.sessions.filter((s) => s.key !== key));
  }

  // ---------- catalog ----------
  nextBatteryId(): number {
    const taken = new Set([...this.state.catalog.map((b) => b.id), ...this.state.ids]);
    for (let id = 1; id <= 250; id++) if (!taken.has(id)) return id;
    return 0;
  }

  addBattery(fields: Partial<Battery> = {}): Battery | null {
    const id = fields.id && !this.state.catalog.some((b) => b.id === fields.id) ? fields.id : this.nextBatteryId();
    if (!id) {
      this.set({ error: 'The catalog is full. The monitor can track 250 batteries.' });
      return null;
    }
    const battery: Battery = {
      id,
      name: fields.name?.trim() || `Battery ${id}`,
      year: fields.year ?? new Date().getFullYear(),
      notes: fields.notes ?? '',
      retired: false,
      created: new Date().toISOString(),
    };
    this.saveCatalog([...this.state.catalog, battery].sort((a, b) => a.id - b.id));
    return battery;
  }

  updateBattery(id: number, fields: Partial<Battery>) {
    this.saveCatalog(this.state.catalog.map((b) => (b.id === id ? { ...b, ...fields, id } : b)));
  }

  async deleteBattery(id: number) {
    const bay = this.state.ids.indexOf(id) + 1;
    if (bay && this.state.conn === 'on') await this.assign(bay, 0);
    this.saveCatalog(this.state.catalog.filter((b) => b.id !== id));
  }

  exportLibrary(): string {
    // 'pit-batteries' is the format's name from before the rename; kept so old and new backups both restore
    return JSON.stringify({ app: 'pit-batteries', version: 1, catalog: this.state.catalog, sessions: this.state.sessions }, null, 2);
  }

  importLibrary(text: string): { batteries: number; sessions: number } {
    const data = JSON.parse(text) as { app?: string; catalog?: Battery[]; sessions?: StoredSession[] };
    if (data.app !== 'pit-batteries' || !Array.isArray(data.catalog)) throw new Error('That file is not a Gompei Power backup');
    const have = new Set(this.state.catalog.map((b) => b.id));
    const incoming = data.catalog.filter((b) => Number.isInteger(b.id) && b.id >= 1 && b.id <= 250 && !have.has(b.id));
    if (incoming.length) this.saveCatalog([...this.state.catalog, ...incoming].sort((a, b) => a.id - b.id));
    const sessions = this.addSessions((data.sessions ?? []).filter((s) => Number.isInteger(s.bay)), 'card');
    return { batteries: incoming.length, sessions };
  }

  // ---------- commands to the monitor ----------
  private async run(what: string, job: () => Promise<unknown>) {
    try {
      await job();
    } catch (err) {
      this.set({ error: `${what} did not go through. ${(err as Error).message}.` });
    }
  }

  assign(bay: number, id: number) {
    return this.run('The battery change', () =>
      this.need().request(cmd.assign(bay, id), (m) => m.kind === 'bays' && m.ids[bay - 1] === id));
  }

  setOrder(items: OrderItem[]) {
    const want = JSON.stringify(items);
    return this.run('The match order', () =>
      this.need().request(cmd.order(items), (m) => m.kind === 'order' && JSON.stringify(m.items) === want));
  }

  setFlags(flags: number) {
    return this.run('That setting', () => this.need().request(cmd.flags(flags), (m) => m.kind === 'order' && m.flags === flags));
  }

  setOrderLights(on: boolean) {
    const flags = this.state.order.flags;
    return this.setFlags(on ? flags | FLAG_ORDER : flags & ~FLAG_ORDER);
  }

  setMark(bay: number, color: number) {
    return this.run('The light', () =>
      this.need().request(cmd.mark(bay, color), (m) =>
        m.kind === 'marks' && (bay === 0 ? m.marks.every((c) => c === color) : m.marks[bay - 1] === color)));
  }

  setBrightness(b: number) {
    return this.run('Brightness', () => this.need().request(cmd.brightness(b), (m) => m.kind === 'set' && m.brightness === b));
  }

  identify(bay: number) {
    if (this.identifyTimer) clearTimeout(this.identifyTimer);
    this.set({ identifyBay: bay });
    if (bay) this.identifyTimer = setTimeout(() => this.set({ identifyBay: 0 }), 15000);
    return this.run('Identify', () => this.need().request(cmd.identify(bay), (m) => m.kind === 'identify' && m.bay === bay));
  }

  setClock() {
    return this.run('Setting the clock', () =>
      this.need().request(cmd.setTime(new Date()), (m) => m.kind === 'timeSet' || m.kind === 'timeError'));
  }

  setQuiet(from: number, to: number) {
    return this.run('Quiet hours', () =>
      this.need().request(cmd.quiet(from, to), (m) => m.kind === 'set' && m.quietFrom === from && m.quietTo === to));
  }

  /** Point the rack at the battery for our next match. Bay 0 stops it. */
  alert(bay: number, seconds: number) {
    return this.run('The match alert', () => this.need().request(cmd.alert(bay, seconds), (m) => m.kind === 'alert' && m.bay === bay));
  }

  /** Tell the monitor which two batteries are the cart backups. */
  setBackups(ids: number[]) {
    const want = [ids[0] ?? 0, ids[1] ?? 0];
    return this.run('The cart backups', () =>
      this.need().request(cmd.backups(want), (m) => m.kind === 'backups' && m.ids[0] === want[0] && m.ids[1] === want[1]));
  }

  celebrate() {
    return this.run('The celebration', async () => {
      // the monitor answers, then is busy for two and a half seconds
      await this.need().request(cmd.win(), (m) => m.kind === 'win', { tries: 2, replyMs: 600 });
    });
  }

  // restarts the SD logger and blocks the monitor for up to about 10 s
  checkHardware() {
    return this.run('The clock and SD check', () =>
      this.need().request(cmd.checkHardware(), (m) => m.kind === 'hw', { tries: 1, replyMs: 15000 }));
  }

  setMap(bays: number[]) {
    const want = bays.join(',');
    return this.run('The sensor map', () =>
      this.need().request(cmd.map(bays), (m) => m.kind === 'map' && m.bays.join(',') === want));
  }

  resetMap() {
    return this.run('The sensor map', () => this.need().request(cmd.mapReset(), (m) => m.kind === 'map'));
  }

  scanI2c() {
    return this.run('The I2C scan', () =>
      this.need().request(cmd.scanI2c(), (m) => m.kind === 'i2c' && m.part === 'end', { tries: 1, replyMs: 8000 }));
  }

  playAnimation() {
    return this.run('The animation', async () => {
      // the monitor is busy for two seconds and sends nothing back
      await this.need().request(cmd.animation(), () => true, { tries: 1, replyMs: 300 }).catch(() => undefined);
    });
  }

  sendRaw(text: string) {
    return this.run('The command', () => this.need().request(text, () => true, { tries: 1, replyMs: 400 }).catch(() => undefined));
  }
}

export const pit = new Pit();

export function usePit(): PitState {
  return useSyncExternalStore(pit.subscribe, pit.getState);
}

// ---------- helpers the views share ----------
/** Which sensor feeds a bay, as mux channel and bank (both zero based). */
export function sensorOf(state: PitState, bay: number): { ch: number; bank: number } {
  const n = state.map ? state.map.indexOf(bay) : -1;
  if (n < 0) return { ch: (bay - 1) % 5, bank: Math.floor((bay - 1) / 5) };  // the firmware's starting map, one pod per row
  return { ch: Math.floor(n / 3), bank: n % 3 };
}

/** A new map with sensor n moved to a bay, swapping with the sensor that fed it. */
export function moveSensor(map: number[], n: number, bay: number): number[] {
  const next = [...map];
  const other = next.indexOf(bay);
  if (other >= 0) next[other] = next[n];
  next[n] = bay;
  return next;
}

export function batteryIn(state: PitState, bay: number): Battery | null {
  const id = state.ids[bay - 1];
  return id ? state.catalog.find((b) => b.id === id) ?? null : null;
}

export function batteryLabel(state: PitState, bay: number): string {
  const id = state.ids[bay - 1];
  if (!id) return 'Unassigned';
  return state.catalog.find((b) => b.id === id)?.name ?? `Battery #${id}`;
}

export function bayOf(state: PitState, batteryId: number): number {
  return state.ids.indexOf(batteryId) + 1;
}

/** The bay with the light blue pixel right now, 0 if none. The monitor
 *  prints the order every time that light moves, so this is always fresh. */
export function nextBay(state: PitState): number {
  return state.order.next;
}
