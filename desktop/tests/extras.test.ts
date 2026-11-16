import { describe, expect, it } from 'vitest';
import { buildCards } from '../src/lib/cards';
import { findMismatches, fingerprint } from '../src/lib/fingerprint';
import { Battery, batteryStats, LoadTest, StoredSession, testScore } from '../src/lib/health';
import type { MatchRun } from '../src/lib/matchLog';
import { allMilestones, newMilestones } from '../src/lib/milestones';
import { batteryStrength } from '../src/lib/plan';
import { buildRecap, recapYears } from '../src/lib/recap';

const batt = (id: number, more: Partial<Battery> = {}): Battery =>
  ({ id, name: `B${id}`, year: 2026, notes: '', retired: false, created: '2026-01-01', ...more });
let seq = 0;
const session = (b: number, more: Partial<StoredSession> = {}): StoredSession => {
  seq++;
  return { key: `k${seq}`, source: 'monitor', seq, end: `2026-03-01 ${String(seq % 24).padStart(2, '0')}:00:00`, batt: b, bay: 1, full: true, ah: 4, chargeMin: 90, v0: 12.2, restV: 13.0, ir: 15, ...more };
};
const test = (more: Partial<LoadTest>): LoadTest => ({ date: new Date().toISOString().slice(0, 10), ah: null, startV: null, endV: null, note: '', ...more });
const run = (b: number, key: string, at = new Date('2026-03-10').getTime()): MatchRun =>
  ({ key, label: key, at, batt: b, pulledAt: '', usedAh: 3, inProgress: false, cameBackV: 12, ir: 15 });

describe('load tests', () => {
  it('rates whichever readings are there', () => {
    expect(testScore(test({}))).toBeNull();
    expect(testScore(test({ ah: 17 }))).toBe(1);
    expect(testScore(test({ ah: 12, startV: 12.8 }))).toBe(0.25); // capacity counts three quarters
    expect(testScore(test({ ah: 17, startV: 12.2, endV: 10.8 }))).toBe(0.75);
    expect(testScore(test({ startV: 12.8 }))).toBe(1);
    expect(testScore(test({ ah: 15, endV: 10.5 }))).toBe(testScore(test({ ah: 15, endV: 11.5 }))); // end V is only the cutoff
  });

  it('flags a weak test and counts toward strength', () => {
    const sessions = [session(1), session(1), session(1)];
    const weak = batt(1, { tests: [test({ ah: 12.4 })] });
    expect(batteryStats(weak, sessions).signals.map((s) => [s.title, s.level])).toContainEqual(['Load test came in low', 'check']);
    const plain = batteryStrength(batt(1), sessions).score;
    expect(batteryStrength(batt(1, { tests: [test({ ah: 17 })] }), sessions).score).toBeGreaterThan(plain);
    expect(batteryStrength(weak, sessions).score).toBeLessThan(plain);
  });

  it('flags a start voltage that sags under load, and says where the test stopped', () => {
    const sag = batteryStats(batt(1, { tests: [test({ ah: 14, startV: 12.1, endV: 10.8 })] }), [session(1)]);
    const signal = sag.signals.find((s) => s.title === 'Load test came in low')!;
    expect(signal.level).toBe('check');
    expect(signal.detail).toContain('14 Ah capacity to 10.8 V');
    expect(signal.detail).toContain('started at 12.1 V under load');
    expect(batteryStats(batt(1, { tests: [test({ ah: 16, startV: 12.7, endV: 10.8 })] }), [session(1)]).signals.map((s) => s.title)).not.toContain('Load test came in low');
    // an old battery with a weak recent test gets the test's warning, not the age one asking for a test
    const old = batteryStats(batt(1, { year: 2020, tests: [test({ ah: 12.5 })] }), [session(1)], 2026).signals.map((s) => s.title);
    expect(old).toEqual(['Load test came in low']);
  });

  it('a good recent test clears the age warning, the newest test wins', () => {
    const old = batt(1, { year: 2020 });
    expect(batteryStats(old, [session(1)], 2026).signals.map((s) => s.title)).toContain('Getting old');
    const tested = batt(1, { year: 2020, tests: [test({ date: '2025-01-01', ah: 11 }), test({ ah: 16.5 })] });
    const stats = batteryStats(tested, [session(1)], 2026);
    expect(stats.signals.map((s) => s.title)).not.toContain('Getting old');
    expect(stats.signals.map((s) => s.title)).not.toContain('Load test came in low');
    expect(stats.lastTest?.ah).toBe(16.5);
  });

  it('feeds the Power stat on the card', () => {
    const [card] = buildCards([batt(1, { tests: [test({ ah: 14.5 })] })], [session(1)], [], () => null, []);
    expect(card.stat[0]).toMatchObject({ id: 'power', text: 'Load tested at 14.5 Ah', value: 0.5 });
  });
});

describe('wrong battery check', () => {
  const sessions = [
    ...[15, 16, 14, 15].map((ir) => session(1, { ir })),
    ...[30, 31, 29].map((ir) => session(2, { ir })),
    ...[16, 15].map((ir) => session(3, { ir })), // too few to know
  ];
  const catalog = [batt(1), batt(2), batt(3)];

  it('needs three readings to know a battery', () => {
    expect(fingerprint(1, sessions)?.median).toBe(15);
    expect(fingerprint(3, sessions)).toBeNull();
  });

  it('asks when a bay reads far from its battery, and names a better fit', () => {
    const [m] = findMismatches([{ bay: 4, batt: 1, ir: 30 }], catalog, sessions);
    expect(m).toMatchObject({ bay: 4, ir: 30, expected: 15 });
    expect(m.battery.id).toBe(1);
    expect(m.likely?.id).toBe(2);
  });

  it('stays quiet for normal spread, unknown batteries, and no reading', () => {
    expect(findMismatches([{ bay: 4, batt: 1, ir: 20 }], catalog, sessions)).toEqual([]);
    expect(findMismatches([{ bay: 4, batt: 3, ir: 40 }], catalog, sessions)).toEqual([]);
    expect(findMismatches([{ bay: 4, batt: 1, ir: 0 }], catalog, sessions)).toEqual([]);
  });

  it('does not suggest a battery that is already in another bay', () => {
    const [m] = findMismatches([{ bay: 4, batt: 1, ir: 30 }, { bay: 5, batt: 2, ir: 30 }], catalog, sessions);
    expect(m.likely).toBeNull();
  });
});

describe('milestones', () => {
  const sessions = Array.from({ length: 26 }, () => session(1, { ah: 4 }));
  const cards = () => buildCards([batt(1), batt(2)], sessions, [run(1, 'qm1')], () => true, []);

  it('records everything quietly the first time', () => {
    const all = allMilestones(cards());
    expect(all.map((m) => m.id)).toEqual(expect.arrayContaining(['charges10:1', 'charges25:1', 'ah100:1', 'match:1', 'win:1']));
    const first = newMilestones(all, null);
    expect(first.fresh).toEqual([]);
    expect(newMilestones(all, first.seen).fresh).toEqual([]);
  });

  it('shows only the best new one of a kind per battery', () => {
    const all = allMilestones(cards());
    const { fresh } = newMilestones(all, ['ah100:1', 'match:1', 'win:1', 'tier-silver:1', 'tier-gold:1', 'tier-diamond:1']);
    expect(fresh.map((m) => m.id)).toEqual(['charges25:1']);
  });

  it('a battery that never ran a match loses nothing', () => {
    const unused = buildCards([batt(2)], Array.from({ length: 12 }, () => session(2)), [], () => null, []);
    const ids = allMilestones(unused).map((m) => m.id);
    expect(ids).toContain('charges10:2');
    expect(ids.some((id) => id.startsWith('match') || id.startsWith('win'))).toBe(false);
    expect(unused[0].stat.find((s) => s.id === 'clutch')!.value).toBeNull();
  });
});

describe('season recap', () => {
  const sessions = [
    ...Array.from({ length: 5 }, () => session(1, { ah: 5, chargeMin: 70, bay: 3 })),
    ...Array.from({ length: 3 }, () => session(2, { ah: 2, chargeMin: 150, restV: 12.8, bay: 4 })),
    session(3, { end: '2025-02-01 10:00:00' }),
  ];
  const catalog = [batt(1), batt(2), batt(3, { year: 2024 })];

  it('lists seasons with history', () => {
    expect(recapYears(sessions, 2026)).toEqual([2026, 2025]);
  });

  it('totals the season and gives awards from the logs alone', () => {
    const r = buildRecap(2026, catalog, sessions, [], () => null, []);
    expect(r).toMatchObject({ year: 2026, charges: 8, batteries: 2, matches: 0, wins: 0, busiestBay: { bay: 3, charges: 5 } });
    expect(r.ah).toBeCloseTo(31);
    const ids = r.awards.map((a) => a.id);
    // two batteries charged, so two awards, one each; no matches, so no match award
    expect(ids).toEqual(['mvp', 'workhorse']);
    expect(r.awards.map((a) => a.card.battery.id)).toEqual([1, 2]);
  });

  it('gives the clutch award only with three matches or more', () => {
    const runs = [run(2, 'a'), run(2, 'b'), run(2, 'c')];
    const more = [...sessions, ...Array.from({ length: 3 }, () => session(4, { ah: 1 }))];
    const r = buildRecap(2026, [...catalog, batt(4)], more, runs, (k) => k !== 'c', []);
    expect(r.awards.find((a) => a.id === 'clutch')).toMatchObject({ stat: 'Won 2 of 3' });
    expect(r).toMatchObject({ matches: 3, wins: 2 });
  });

  it('an empty season has no awards', () => {
    expect(buildRecap(2027, catalog, sessions, [], () => null, []).awards).toEqual([]);
  });
});
