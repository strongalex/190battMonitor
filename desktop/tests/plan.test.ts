import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fetchEventMatches, M13Bridge, readEventMatches, sampleEvent, SAMPLE_EVENT, fetchTeamEvents } from '../src/lib/match13';
import {
  assignBatteries, batteryStrength, DEFAULT_SETTINGS, importance, minutesAway, OurMatch, parseMatchKey, rackOrder, readEvent, Strength,
} from '../src/lib/plan';
import { Battery, sessionKey, StoredSession } from '../src/lib/health';

// the example response from Match13's own API description
const example = JSON.parse(readFileSync(new URL('./fixtures/match13_event_matches_example.json', import.meta.url), 'utf8'));

describe('match keys', () => {
  it('reads quals and playoffs in the forms The Blue Alliance uses', () => {
    expect(parseMatchKey('2025casj_qm42')).toEqual({ level: 'qm', set: 0, num: 42 });
    expect(parseMatchKey('2025casj_sf11m1')).toEqual({ level: 'sf', set: 11, num: 1 });
    expect(parseMatchKey('2025casj_f1m3')).toEqual({ level: 'f', set: 1, num: 3 });
    expect(parseMatchKey('2019paca_qf2m3')).toEqual({ level: 'qf', set: 2, num: 3 });
    expect(parseMatchKey('2025casj_qm4m1')).toBeNull();
    expect(parseMatchKey('2025casj_f1')).toBeNull();
    expect(parseMatchKey('nonsense')).toBeNull();
  });
});

describe('Match13 replies', () => {
  it('reads the example from the API description', () => {
    const data = readEventMatches(example);
    expect(data.eventKey).toBe('2025casj');
    expect(data.matches.map((m) => m.key)).toEqual(['2025casj_qm42', '2025casj_f1m1']);
    const view = readEvent(data, 3045);
    expect(view.ours[0]).toMatchObject({ label: 'Qual 42', alliance: 'red', partners: [751, 8793], opponents: [4990, 5027, 10059], played: true });
    expect(view.ours[0].winChance).toBeCloseTo(0.981692);
    const blueView = readEvent(data, 4990);
    expect(blueView.ours[0].winChance).toBeCloseTo(1 - 0.981692);
    expect(blueView.ours[0].ourScore).toBeCloseTo(36.885);
  });

  it('drops malformed matches instead of guessing', () => {
    const data = readEventMatches({
      eventKey: '2026test',
      matches: [
        { key: '2026test_qm1', pred: { winProb: 0.5, redScore: 1, blueScore: 1 }, teams: { 190: { alliance: 'red', position: 1, xpPre: 1, xpPost: null } } },
        { key: '2026test_qm2', pred: { winProb: 'x', redScore: 1, blueScore: 1 }, teams: {} },
        { key: '2026test_qm3', pred: { winProb: 0.5, redScore: 1, blueScore: 1 }, teams: { 190: { alliance: 'green' } } },
        null,
      ],
    });
    expect(data.matches.map((m) => m.key)).toEqual(['2026test_qm1']);
    expect(() => readEventMatches({ error: 'nope' })).toThrow();
  });

  it('turns API errors into plain sentences', async () => {
    const reply = (status: number, extra = {}) => ({ get: async () => ({ status, body: { title: 't', detail: 'd' }, ...extra }) }) as unknown as M13Bridge;
    await expect(fetchEventMatches(reply(401), '2026mabos')).rejects.toThrow(/did not accept the API key/);
    await expect(fetchEventMatches(reply(404), '2026mabos')).rejects.toThrow(/nothing for that event/);
    await expect(fetchEventMatches(reply(429, { retryAfter: '42' }), '2026mabos')).rejects.toThrow(/42 seconds/);
    await expect(fetchEventMatches(reply(0, { error: 'offline' }), '2026mabos')).rejects.toThrow(/Could not reach Match13. offline/);
    await expect(fetchEventMatches(reply(200), 'Boston!')).rejects.toThrow(/event key looks like/);
  });

  it('asks only for the routes it needs', async () => {
    const asked: string[] = [];
    const bridge = { get: async (r: string) => { asked.push(r); return { status: 200, body: r.includes('/years/') ? { events: [{ eventKey: '2026mabos' }, { eventKey: 'bad key' }] } : example }; } } as unknown as M13Bridge;
    await fetchEventMatches(bridge, '2026mabos');
    expect(await fetchTeamEvents(bridge, 190, 2026)).toEqual(['2026mabos']);
    expect(asked).toEqual(['/v1/events/2026mabos/matches', '/v1/teams/190/years/2026/events']);
  });
});

describe('reading an event', () => {
  const view = readEvent(sampleEvent(), 190);

  it('finds our matches in running order and what is still to come', () => {
    expect(view.eventKey).toBe(SAMPLE_EVENT);
    expect(view.ours.map((m) => m.label)).toEqual([
      'Qual 3', 'Qual 9', 'Qual 15', 'Qual 20', 'Qual 27', 'Qual 33', 'Qual 38', 'Qual 44', 'Qual 50', 'Qual 55', 'Qual 61', 'Qual 68',
      'Playoff 2', 'Playoff 7', 'Playoff 11', 'Playoff 13', 'Final 1', 'Final 2',
    ]);
    expect(view.ours.filter((m) => m.played).map((m) => m.label)).toEqual(['Qual 3', 'Qual 9', 'Qual 15', 'Qual 20']);
    expect(view.nextIndex).toBe(26); // qual 27 is next on the field
  });

  it('estimates how far away each match is', () => {
    const q27 = view.ours.find((m) => m.label === 'Qual 27')!;
    const q33 = view.ours.find((m) => m.label === 'Qual 33')!;
    const p2 = view.ours.find((m) => m.label === 'Playoff 2')!;
    expect(minutesAway(view, q27, 7)).toBe(0);
    expect(minutesAway(view, q33, 7)).toBe(42);
    expect(minutesAway(view, p2, 7)).toBe((73 - 26) * 7 + 60); // after quals and the playoff break
  });

  it('ranks matches hardest first, or closest first', () => {
    const m = (winChance: number, playoff = false) => ({ winChance, playoff }) as OurMatch;
    const hard = { ranking: 'hardest' as const, playoffsFirst: false };
    expect(importance(m(0.2), hard)).toBeGreaterThan(importance(m(0.5), hard));
    const close = { ranking: 'closest' as const, playoffsFirst: false };
    expect(importance(m(0.5), close)).toBeGreaterThan(importance(m(0.2), close));
    expect(importance(m(0.95, true), { ...hard, playoffsFirst: true })).toBeGreaterThan(importance(m(0.01), hard));
  });
});

describe('battery strength', () => {
  const battery = (id: number, year: number): Battery => ({ id, name: `B${id}`, year, notes: '', retired: false, created: '' });
  const session = (batt: number, n: number, fields: Partial<StoredSession>): StoredSession => {
    const s = { seq: n, end: `2026-03-${10 + n}T10:00:00`, batt, bay: 1, full: true, ah: 3, chargeMin: 50, v0: 12.3, restV: 13.2, ...fields };
    return { ...s, key: sessionKey(s), source: 'monitor' };
  };

  it('puts a young healthy battery above an old fading one', () => {
    const fresh = batteryStrength(battery(1, 2026), [1, 2, 3].map((n) => session(1, n, { restV: 13.25 })), 2026);
    const fading = batteryStrength(battery(2, 2022), [13.2, 13.2, 13.0, 12.85, 12.8].map((restV, n) => session(2, n, { restV })), 2026);
    expect(fresh.score).toBeGreaterThan(85);
    expect(fading.score).toBeLessThan(40);
    expect(fresh.why).toBe('healthy · rests at 13.25 V · new this year');
    expect(fading.why).toMatch(/resting voltage is falling/);
  });

  it('gives a battery with no history a middling score', () => {
    const s = batteryStrength(battery(3, 2026), [], 2026);
    expect(s.level).toBe('new');
    expect(s.score).toBeGreaterThan(50);
    expect(s.score).toBeLessThan(85);
  });
});

describe('assigning batteries', () => {
  const strong = (id: number, score: number): Strength => ({ id, name: `B${id}`, score, level: 'good', restV: null, age: null, why: '' });
  const match = (n: number, winChance: number, index: number): OurMatch =>
    ({ key: `2026x_qm${n}`, id: { level: 'qm', set: 0, num: n }, label: `Qual ${n}`, index, alliance: 'red', partners: [], opponents: [],
      winChance, ourScore: 0, theirScore: 0, played: false, playoff: false });
  const run = (matches: OurMatch[], batteries: Strength[], extra: Partial<Parameters<typeof assignBatteries>[0]> = {}) =>
    assignBatteries({
      matches,
      minutes: new Map(matches.map((m) => [m.key, m.index * 7])),
      batteries,
      readyIn: new Map(),
      rechargeMin: 75,
      locks: {},
      rank: (m) => importance(m, DEFAULT_SETTINGS),
      ...extra,
    });

  it('gives the strongest battery to the hardest match and the weakest to the easiest', () => {
    const ms = [match(1, 0.9, 0), match(20, 0.3, 19), match(40, 0.6, 39)];
    const picks = run(ms, [strong(1, 60), strong(2, 95), strong(3, 80)]);
    expect(picks.get('2026x_qm20')?.battery).toBe(2);
    expect(picks.get('2026x_qm40')?.battery).toBe(3);
    expect(picks.get('2026x_qm1')?.battery).toBe(1);
  });

  it('shares matches out instead of running the best batteries every time', () => {
    // twelve matches spread over a day, six batteries: two matches each
    const ms = Array.from({ length: 12 }, (_, k) => match(k * 6 + 1, 0.05 + k * 0.08, k * 6 * 2));
    const picks = run(ms, [1, 2, 3, 4, 5, 6].map((id) => strong(id, 100 - id * 10)));
    const count = new Map<number, number>();
    for (const p of picks.values()) count.set(p.battery!, (count.get(p.battery!) ?? 0) + 1);
    expect([...count.values()]).toEqual([2, 2, 2, 2, 2, 2]);
    // the two hardest matches went to the strongest battery
    expect(picks.get('2026x_qm1')?.battery).toBe(1);
    expect(picks.get('2026x_qm7')?.battery).toBe(1);
    expect(picks.get('2026x_qm67')?.battery).toBe(6);
  });

  it('never gives one battery two matches closer than the recharge time', () => {
    const ms = [match(1, 0.5, 0), match(5, 0.2, 4), match(9, 0.4, 8), match(30, 0.1, 29)];
    const picks = run(ms, [strong(1, 99), strong(2, 80), strong(3, 70)]);
    expect(picks.get('2026x_qm30')?.battery).toBe(1); // hardest
    expect(picks.get('2026x_qm5')?.battery).toBe(1);  // 175 min before qual 30, and a share is two
    expect(picks.get('2026x_qm9')?.battery).toBe(2);  // too close to qual 5 for battery 1
    expect(picks.get('2026x_qm1')?.battery).toBe(3);  // 1 and 2 both busy nearby
    for (const p of picks.values()) expect(p.warning).toBeNull();
  });

  it('skips a battery that will not be charged in time', () => {
    const ms = [match(3, 0.2, 2)];
    const picks = run(ms, [strong(1, 99), strong(2, 80)], { readyIn: new Map([[1, 40]]) });
    expect(picks.get('2026x_qm3')?.battery).toBe(2);
  });

  it('warns when nothing can be charged in time', () => {
    const ms = [match(1, 0.5, 0), match(2, 0.4, 1)];
    const picks = run(ms, [strong(1, 99)]);
    expect(picks.get('2026x_qm2')).toEqual({ battery: 1, locked: false, warning: null });
    expect(picks.get('2026x_qm1')?.battery).toBe(1);
    expect(picks.get('2026x_qm1')?.warning).toMatch(/68 min short/);
    expect(run(ms, []).get('2026x_qm1')).toEqual({ battery: null, locked: false, warning: 'No batteries in the plan' });
  });

  it('keeps choices made by hand and plans around them', () => {
    const ms = [match(10, 0.2, 9), match(12, 0.3, 11)];
    const picks = run(ms, [strong(1, 99), strong(2, 80)], { locks: { '2026x_qm12': 1 } });
    expect(picks.get('2026x_qm12')).toEqual({ battery: 1, locked: true, warning: null });
    expect(picks.get('2026x_qm10')?.battery).toBe(2);
  });

  it('turns a plan into the rack order, each bay once, by next use', () => {
    const ms = [match(1, 0.5, 0), match(15, 0.4, 14), match(30, 0.1, 29)];
    const picks = new Map([
      ['2026x_qm1', { battery: 7, locked: false, warning: null }],
      ['2026x_qm15', { battery: 9, locked: false, warning: null }],
      ['2026x_qm30', { battery: 7, locked: false, warning: null }],
    ]);
    const ids = [0, 0, 7, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0];
    expect(rackOrder(ms, picks, ids)).toEqual([{ bay: 3, used: false }, { bay: 9, used: false }]);
    expect(rackOrder(ms, picks, new Array(15).fill(0))).toEqual([]); // nothing in the rack
  });
});
