import { describe, expect, it } from 'vitest';
import { Link, Transport } from '../src/lib/link';
import { Message, parseLine } from '../src/lib/protocol';
import { moveSensor, Pit } from '../src/lib/pit';
import { SimRack } from '../src/lib/simulator';
import { batteryStats, sessionKey, StoredSession } from '../src/lib/health';

const fast = { wakeMs: 1, replyMs: 120, tries: 3 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A port that loses the first few commands, like the monitor mid LED refresh. */
class LossyPort implements Transport {
  label = 'lossy';
  sent: string[] = [];
  private onLine: (l: string) => void = () => {};
  constructor(private drop: number, private reply: (cmd: string) => string[]) {}
  async open(onLine: (l: string) => void) { this.onLine = onLine; }
  async write(text: string) {
    const c = text.trim();
    if (!c) return;
    this.sent.push(c);
    if (this.drop-- > 0) return;
    setTimeout(() => this.reply(c).forEach((l) => this.onLine(l)), 2);
  }
  async close() {}
}

describe('Link', () => {
  it('sends again until the echo proves the command landed', async () => {
    const port = new LossyPort(2, () => ['# bays,0,0,7,0,0,0,0,0,0,0,0,0,0,0,0']);
    const link = new Link(port, () => {}, () => {}, () => {}, fast);
    await link.start();
    const m = await link.request('A 3 7', (x) => x.kind === 'bays' && x.ids[2] === 7);
    expect(m.kind).toBe('bays');
    expect(port.sent).toEqual(['A 3 7', 'A 3 7', 'A 3 7']);
  });

  it('does not accept an echo that shows a mangled command', async () => {
    const port = new LossyPort(0, () => ['# bays,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0']); // heard "A 3 1"
    const link = new Link(port, () => {}, () => {}, () => {}, fast);
    await link.start();
    await expect(link.request('A 3 7', (x) => x.kind === 'bays' && x.ids[2] === 7)).rejects.toThrow('No answer');
    expect(port.sent).toHaveLength(3);
  });

  it('runs commands one at a time, in order', async () => {
    const port = new LossyPort(0, (c) => [c.startsWith('B') ? `# set,${c.slice(2)}` : '# identify,4']);
    const got: Message[] = [];
    const link = new Link(port, (m) => got.push(m), () => {}, () => {}, fast);
    await link.start();
    await Promise.all([
      link.request('B 10', (x) => x.kind === 'set'),
      link.request('I 4', (x) => x.kind === 'identify'),
      link.request('B 20', (x) => x.kind === 'set'),
    ]);
    expect(port.sent).toEqual(['B 10', 'I 4', 'B 20']);
    expect(got.map((m) => m.kind)).toEqual(['set', 'identify', 'set']);
  });
});

describe('demo rack', () => {
  it('prints only lines the app understands', async () => {
    const sim = new SimRack();
    const lines: string[] = [];
    await sim.open((l) => lines.push(l));
    sim.plug(2, 12.1, 2.0);
    await sim.write('L\nA 2 9\nO 2,3\nF 1\nC 4 6\nB 99\nI 3\nG\n?\n');
    await wait(30);
    sim.skip(70 * 60);
    sim.pull(2);
    sim.skip(30);
    expect(lines.filter((l) => l.startsWith('# order')).at(-1)).toBe('# order,1,0,2,3'); // not used yet
    sim.skip(35);
    await sim.write('H 0\n');
    await wait(30);
    await sim.close();
    const bad = lines.filter((l) => !l.startsWith('tag,') && (!parseLine(l) || parseLine(l)!.kind === 'note'));
    expect(bad).toEqual([]);
    const states = lines.map(parseLine).filter((m) => m?.kind === 'reading' && m.r.bay === 2 && m.r.tag === 'E').map((m) => (m as any).r.state);
    expect(states).toEqual(['CHARGING', 'TAPER', 'FULL', 'EMPTY']);
    const session = lines.map(parseLine).find((m) => m?.kind === 'session');
    expect(session).toMatchObject({ s: { seq: 1, batt: 9, bay: 2, full: true, v0: 12.1 } });
    expect((session as any).s.ah).toBeGreaterThan(1.8);
    expect(lines).toContain('# order,1,0,2u,3');
  });
});

describe('Pit with the demo rack', () => {
  it('connects, mirrors the monitor, and changes it', async () => {
    const pit = new Pit(fast);
    await pit.connectDemo();
    expect(pit.state.error).toBeNull();
    expect(pit.state.conn).toBe('on');
    expect(pit.state.demo).toBe(true);
    expect(pit.state.status?.fw).toBe('2.11.0-demo');
    expect(pit.state.catalog.length).toBe(14);
    expect(pit.state.sessions.length).toBeGreaterThan(50);
    expect(pit.state.ids.slice(0, 13)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0]);
    expect(pit.state.order.flags).toBe(1);
    expect(pit.state.order.items.map((i) => i.bay)).toEqual([8, 3, 1, 2, 4, 7, 9]);
    await wait(400);
    expect(pit.state.bays.every((b) => b !== null)).toBe(true);
    expect(pit.state.bays[11]?.state).toBe('IDLE');
    expect(pit.state.bays[0]?.state).toBe('FULL');

    await pit.assign(14, 13);
    expect(pit.state.ids[13]).toBe(13);
    await pit.assign(15, 13); // moving a battery empties its old bay
    expect(pit.state.ids[13]).toBe(0);
    expect(pit.state.ids[14]).toBe(13);

    await pit.setOrder([{ bay: 4, used: false }, { bay: 1, used: true }]);
    expect(pit.state.order.items).toEqual([{ bay: 4, used: false }, { bay: 1, used: true }]);
    expect(pit.state.order.next).toBe(4);

    // skip mode: bay 4 is full and first, then a charging bay goes first and is skipped
    await pit.setOrder([{ bay: 5, used: false }, { bay: 4, used: false }]);
    await pit.setOrderLights(true);
    expect(pit.state.order.next).toBe(5);
    await pit.setFlags(pit.state.order.flags | 4);
    expect(pit.state.order.next).toBe(4);
    await pit.setFlags(pit.state.order.flags & ~4);
    await pit.setOrder([{ bay: 4, used: false }, { bay: 1, used: true }]);

    await pit.setOrderLights(false);
    expect(pit.state.order.flags & 1).toBe(0);
    await pit.setMark(5, 6);
    expect(pit.state.marks[4]).toBe(6);
    await pit.setBrightness(140);
    expect(pit.state.brightness).toBe(140);
    expect(pit.state.error).toBeNull();

    // a battery pulled while the app is watching lands in the history
    const before = pit.state.sessions.length;
    pit.sim!.pull(1);
    await wait(600);
    expect(pit.state.sessions.length).toBe(before + 1);
    expect(pit.state.bays[0]?.state).toBe('EMPTY');

    const newBattery = pit.addBattery({ name: 'Spare' });
    expect(newBattery?.id).toBe(15);
    await pit.deleteBattery(13);
    expect(pit.state.ids[14]).toBe(0);
    expect(pit.state.catalog.some((b) => b.id === 13)).toBe(false);

    await pit.disconnect();
    expect(pit.state.conn).toBe('off');
  });

  it('imports sessions from SD card logs once', async () => {
    const pit = new Pit(fast);
    const text = [
      'tag,time,boot,up_s,bay,charger,bank,state,volts,amps,pct,ah,charge_min,full_min,batt,q,v0',
      'E,2026-11-15T10:11:23,1,4283,2,1,2,EMPTY,0.01,0.00,100,1.949,45,0,12,U,12.20',
      'X,2,848052683,12,2,1,1.948,45,12.20,0.00',
      'X,3,848059999,12,2,1,2.100,50,12.10,13.18',
      'garbage',
    ].join('\r\n');
    const start = pit.state.sessions.length;
    expect(pit.importLogText(text)).toEqual({ found: 2, added: 2 });
    expect(pit.importLogText(text)).toEqual({ found: 2, added: 0 });
    expect(pit.state.sessions.length).toBe(start + 2);

    const backup = pit.exportLibrary();
    const other = new Pit(fast);
    (other as any).ns = 'other';
    (other as any).loadLibrary();
    expect(other.importLibrary(backup).sessions).toBe(start + 2);
    expect(() => other.importLibrary('{"app":"nope"}')).toThrow();
  });
});

describe('battery health signals', () => {
  const battery = { id: 5, name: 'B', year: 2026, notes: '', retired: false, created: '' };
  const session = (n: number, fields: Partial<StoredSession>): StoredSession => {
    const s = { seq: n, end: `2026-03-${10 + n}T10:00:00`, batt: 5, bay: 1, full: true, ah: 3, chargeMin: 50, v0: 12.3, restV: 13.2, ...fields };
    return { ...s, key: sessionKey(s), source: 'monitor' };
  };

  it('says nothing bad about a healthy battery', () => {
    const stats = batteryStats(battery, [1, 2, 3, 4, 5].map((n) => session(n, {})), 2026);
    expect(stats.level).toBe('good');
    expect(stats.signals).toEqual([]);
    expect(stats.charges).toBe(5);
    expect(stats.totalAh).toBeCloseTo(15);
  });

  it('flags falling rest voltage, deep returns, age, and never finishing', () => {
    const fading = [13.2, 13.2, 13.18, 13.0, 12.85, 12.8].map((restV, n) => session(n, { restV }));
    expect(batteryStats(battery, fading, 2026).signals.map((s) => s.title)).toEqual(['Resting voltage is falling']);
    expect(batteryStats(battery, fading, 2026).level).toBe('check');

    const deep = [1, 2, 3].map((n) => session(n, { v0: 11.7 }));
    expect(batteryStats(battery, deep, 2026)).toMatchObject({ level: 'watch', signals: [{ title: 'Coming back low' }] });

    expect(batteryStats({ ...battery, year: 2022 }, [session(1, {})], 2026).signals[0].title).toBe('Getting old');
    expect(batteryStats(battery, [session(1, { full: false, chargeMin: 200 })], 2026).level).toBe('check');
    const wearing = [18, 18, 19, 18, 23, 25].map((ir, n) => session(n, { ir }));
    expect(batteryStats(battery, wearing, 2026)).toMatchObject({ level: 'watch', lastIr: 25, signals: [{ title: 'Resistance is rising' }] });
    const steady = [18, 19, 18, 19, 19, 18].map((ir, n) => session(n, { ir }));
    expect(batteryStats(battery, steady, 2026).signals).toEqual([]);
    expect(batteryStats(battery, [], 2026).level).toBe('new');
  });

  it('ignores other batteries', () => {
    expect(batteryStats(battery, [session(1, { batt: 6 })], 2026).sessions).toEqual([]);
  });
});

describe('sensor map', () => {
  it('swaps when a sensor takes a bay another one feeds', () => {
    const start = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    expect(moveSensor(start, 0, 13)).toEqual([13, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 14, 15]);
    expect(moveSensor(start, 4, 5)).toEqual(start);
    expect(new Set(moveSensor(start, 7, 2)).size).toBe(15);
  });
});
