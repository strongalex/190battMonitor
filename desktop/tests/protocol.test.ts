import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cmd, epoch2000ToLocalIso, Message, parseLine } from '../src/lib/protocol';

// Captured from the real sketch running against the simulated rack.
// Regenerate with: firmware/test/run.sh transcript
const transcript = readFileSync(new URL('./fixtures/firmware_transcript.txt', import.meta.url), 'utf8').split(/\r?\n/);

describe('parseLine against real firmware output', () => {
  const parsed = transcript.map((line) => ({ line, m: parseLine(line) }));

  it('understands every line the firmware prints', () => {
    const lost = parsed.filter((p) => p.line.trim() && !p.line.startsWith('tag,') && !p.m);
    expect(lost.map((p) => p.line)).toEqual([]);
    const notes = parsed.filter((p) => p.m?.kind === 'note');
    expect(notes.map((p) => p.line)).toEqual([]);
  });

  const kinds = (kind: Message['kind']) => parsed.map((p) => p.m).filter((m): m is Message => m?.kind === kind);

  it('reads a data line field by field', () => {
    const taper = kinds('reading').find((m) => m.kind === 'reading' && m.r.state === 'TAPER');
    expect(taper).toEqual({
      kind: 'reading',
      r: {
        tag: 'E', time: '2026-11-15T09:14:48', boot: 1, upS: 888, bay: 2, charger: 2, bank: 1, state: 'TAPER',
        volts: 14.4, amps: 4, pct: 75, ah: 1.201, chargeMin: 14, fullMin: 0, batt: 12, q: 'Q', v0: 12.2, ir: 20,
      },
    });
  });

  it('reads the power-up check', () => {
    expect(kinds('hw')[0]).toEqual({ kind: 'hw', clock: 'OK', sd: 'SKIPPED' });
  });

  it('reads a new battery waiting for its charger', () => {
    expect(kinds('reading').some((m) => m.kind === 'reading' && m.r.state === 'CHECK')).toBe(true);
  });

  it('reads the sensor map the firmware sends', () => {
    expect(kinds('map')[0]).toEqual({ kind: 'map', bays: [1, 6, 11, 2, 7, 12, 3, 8, 13, 4, 9, 14, 5, 10, 15] });
  });

  it('reads status, config, and replies', () => {
    expect(kinds('status')[0]).toEqual({ kind: 'status', fw: '2.15.0', boot: 1, clock: '2026-11-15T09:00:01', sess: 0 });
    expect(kinds('bays').at(-1)).toMatchObject({ ids: [11, 12, 13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(kinds('marks').at(-1)).toMatchObject({ marks: [0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(kinds('set').at(-1)).toEqual({ kind: 'set', brightness: 80, quietFrom: 22, quietTo: 6, quietNow: false });
    expect(kinds('identify')).toEqual([{ kind: 'identify', bay: 4 }]);
    expect(kinds('timeSet')).toEqual([{ kind: 'timeSet', clock: '2026-11-15T12:00:00' }]);
    expect(kinds('liveOn')).toHaveLength(1);
    expect(kinds('resumed')).toEqual([{ kind: 'resumed', outageS: 35 }]);
    expect(kinds('sessionsEnd')).toEqual([{ kind: 'sessionsEnd', last: 2 }]);
  });

  it('reads the match order with used marks', () => {
    const orders = kinds('order');
    // bay 1 was pulled long enough ago to count as used, bay 2 only just left
    expect(orders).toContainEqual({
      kind: 'order', flags: 1, next: 3,
      items: [{ bay: 1, used: true }, { bay: 2, used: false }, { bay: 3, used: false }],
    });
    // the monitor reports each time the light blue moves
    expect(orders.map((m) => (m.kind === 'order' ? m.next : -1))).toContain(2);
    expect(orders[0]).toEqual({ kind: 'order', flags: 0, next: 0, items: [] });
  });

  it('reads finished sessions', () => {
    const sessions = kinds('session');
    expect(sessions).toHaveLength(4); // two live, two replayed
    expect(sessions[1]).toEqual({
      kind: 'session',
      s: { seq: 2, end: '2026-11-15T10:11:23', batt: 12, bay: 2, full: true, ah: 1.95, chargeMin: 45, v0: 12.2, restV: 0, ir: 20 },
    });
  });
});

describe('parseLine on bad input', () => {
  it('drops garbled lines instead of guessing', () => {
    for (const line of [
      '',
      'E,2026-11-15T09:00:07,1,7,3,1,3,IDLE,12.10,0.00,0,0.000,0,0,13,-',
      'E,2026-11-15T09:00:07,1,7,3,1,3,IDL,12.10,0.00,0,0.000,0,0,13,-,12.10',
      'E,2026-11-15T09:00:07,1,7,33,1,3,IDLE,12.10,0.00,0,0.000,0,0,13,-,12.10',
      'E,2026-11-15T09:00:07,1,7,3,1,3,IDLE,12.1x,0.00,0,0.000,0,0,13,-,12.10',
      'E,2026-11-1T09:00:07,1,7,3,1,3,IDLE,12.10,0.00,0,0.000,0,0,13,-,12.10',
      '# bays,1,2,3',
      '# order,1,x',
      '# order,1,0,16',
      'X,1,848050283,11,1,1,0.000',
      'hello',
    ]) {
      expect(parseLine(line), line).toBeNull();
    }
  });

  it('reads the newer replies', () => {
    expect(parseLine('# set,90,22,6,1')).toEqual({ kind: 'set', brightness: 90, quietFrom: 22, quietTo: 6, quietNow: true });
    expect(parseLine('# set,60')).toEqual({ kind: 'set', brightness: 60, quietFrom: 0, quietTo: 0, quietNow: false }); // firmware 2.0
    expect(parseLine('# alert,7')).toEqual({ kind: 'alert', bay: 7 });
    expect(parseLine('# win')).toEqual({ kind: 'win' });
    expect(parseLine('X,2,848052683,12,2,1,1.948,45,12.20,0.00')).toMatchObject({ s: { ir: 0 } }); // firmware 2.0
    expect(cmd.alert(7, 900)).toBe('M 7 900');
    expect(cmd.quiet(22, 6)).toBe('Q 22 6');
  });

  it('still reads the 14 field lines from firmware 1.x', () => {
    const m = parseLine('S,2026-01-02T03:04:05,3,120,7,3,1,CHARGING,13.50,4.90,40,0.500,6,0');
    expect(m).toMatchObject({ kind: 'reading', r: { bay: 7, batt: 0, q: '-', v0: 0 } });
  });

  it('reads the power-up check', () => {
    expect(parseLine('# hw,clock,NO ANSWER,sd,NO REPLY')).toEqual({ kind: 'hw', clock: 'NO ANSWER', sd: 'NO REPLY' });
    expect(parseLine('# sd restart \x1a\x1a\x1areset\r')).toEqual({ kind: 'sdRestart' });
  });

  it('reads the sensor map', () => {
    expect(parseLine('# map,13,14,15,4,5,6,7,8,9,10,11,12,1,2,3')).toMatchObject({ bays: [13, 14, 15, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3] });
    expect(parseLine('# map,1,2,3')).toBeNull();
    expect(cmd.map([13, 14, 15, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3])).toBe('P 13 14 15 4 5 6 7 8 9 10 11 12 1 2 3');
  });

  it('reads an I2C scan', () => {
    expect(parseLine('# i2c,mux,1')).toEqual({ kind: 'i2c', part: 'mux', ok: true });
    expect(parseLine('# i2c,main,68')).toEqual({ kind: 'i2c', part: 'main', addrs: [0x68], fails: {} });
    expect(parseLine('# i2c,main')).toEqual({ kind: 'i2c', part: 'main', addrs: [], fails: {} });
    expect(parseLine('# i2c,ch,2,41,44')).toEqual({ kind: 'i2c', part: 'ch', ch: 2, addrs: [0x41, 0x44], fails: {} });
    expect(parseLine('# i2c,ch,1,40,41?,44/35')).toEqual({ kind: 'i2c', part: 'ch', ch: 1, addrs: [0x40, 0x41, 0x44], fails: { 0x41: 100, 0x44: 35 } });
    expect(parseLine('# i2c,ch,7')).toEqual({ kind: 'i2c', part: 'ch', ch: 7, addrs: [], fails: {} });
    expect(parseLine('# i2c,ch,1,41??')).toBeNull();
    expect(parseLine('# i2c,ch,1,41/')).toBeNull();
    expect(parseLine('# i2c,end')).toEqual({ kind: 'i2c', part: 'end' });
    expect(parseLine('# i2c,cleared')).toEqual({ kind: 'i2c', part: 'cleared' });
    expect(parseLine('# i2c,cleared,ch,1')).toEqual({ kind: 'i2c', part: 'cleared', ch: 1 });
    expect(parseLine('# i2c,ch,2,4G')).toBeNull();
  });

  it('reads a blank clock', () => {
    expect(parseLine('# fw,2.0.0,boot,4,clock,NOT SET,sess,9')).toEqual({ kind: 'status', fw: '2.0.0', boot: 4, clock: null, sess: 9 });
    expect(parseLine('S,,3,120,7,3,1,FULL,13.20,0.02,100,0.500,6,2,5,N,12.31')).toMatchObject({ r: { time: '', q: 'N' } });
    expect(parseLine('X,3,0,5,7,0,0.250,12,12.31,0.00')).toMatchObject({ s: { end: '', full: false } });
  });
});

describe('commands', () => {
  it('match what the firmware parses', () => {
    expect(cmd.setTime(new Date(2026, 10, 5, 8, 3, 9))).toBe('T 2026-11-05 08:03:09');
    expect(cmd.order([{ bay: 3, used: false }, { bay: 7, used: true }, { bay: 1, used: false }])).toBe('O 3,7u,1');
    expect(cmd.order([])).toBe('O');
    expect(cmd.assign(7, 12)).toBe('A 7 12');
    expect(cmd.mark(0, 0)).toBe('C 0 0');
  });

  it('turns the firmware clock into local time text', () => {
    expect(epoch2000ToLocalIso(848052683)).toBe('2026-11-15T10:11:23');
    expect(epoch2000ToLocalIso(0)).toBe('');
  });
});
