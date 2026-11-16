import { describe, expect, it } from 'vitest';
import { buildCards, cardStats, segments, tierOf } from '../src/lib/cards';
import { Battery, StoredSession } from '../src/lib/health';
import type { MatchRun } from '../src/lib/matchLog';

const batt = (id: number, year: number | null, more: Partial<Battery> = {}): Battery =>
  ({ id, name: `Battery ${id}`, year, notes: '', retired: false, created: '2026-01-01', ...more });

let seq = 0;
const session = (batt: number, more: Partial<StoredSession> = {}): StoredSession => {
  seq++;
  return { key: `k${seq}`, source: 'monitor', seq, end: `2026-03-0${(seq % 9) + 1} 10:00:00`, batt, bay: 1, full: true, ah: 4, chargeMin: 90, v0: 12.2, restV: 13.1, ir: 12, ...more };
};
const run = (batt: number, key: string): MatchRun =>
  ({ key, label: key, at: 0, batt, pulledAt: '', usedAh: 3, inProgress: false, cameBackV: 12, ir: 12 });

describe('battery cards', () => {
  it('lights eight segments at most, and at least one for anything above zero', () => {
    expect(segments(null)).toBe(0);
    expect(segments(0)).toBe(0);
    expect(segments(0.01)).toBe(1);
    expect(segments(0.5)).toBe(4);
    expect(segments(1)).toBe(8);
  });

  it('sorts overall ratings into tiers', () => {
    expect([90, 85, 84, 72, 71, 55, 54, 0].map(tierOf)).toEqual(['diamond', 'diamond', 'gold', 'gold', 'silver', 'silver', 'bronze', 'bronze']);
  });

  it('leaves stats empty without data rather than guessing', () => {
    const stats = cardStats(batt(1, null), [], [], () => null, 2026);
    expect(stats.map((s) => s.id)).toEqual(['power', 'punch', 'stamina', 'recharge', 'reliability', 'experience', 'clutch', 'youth']);
    expect(stats.every((s) => s.value === null)).toBe(true);
  });

  it('reads each stat from the logs and the matches it ran', () => {
    const sessions = [session(1), session(1), session(1, { full: false, chargeMin: 130 }), session(1)];
    const won = (k: string) => (k === 'qm1' || k === 'qm2' ? true : k === 'qm3' ? false : null);
    const s = Object.fromEntries(cardStats(batt(1, 2025), sessions, [run(1, 'qm1'), run(1, 'qm2'), run(1, 'qm3'), run(1, 'qm4'), run(2, 'qm5')], won, 2026).map((x) => [x.id, x]));
    expect(s.power.value).toBeCloseTo((13.1 - 12.6) / 0.7);
    expect(s.punch.value).toBeCloseTo((30 - 12) / 22);
    expect(s.reliability.value).toBeCloseTo(3 / 4);
    expect(s.clutch.value).toBeCloseTo(2 / 3);
    expect(s.clutch.text).toBe('Won 2 of 3 matches it ran');
    expect(s.youth.value).toBeCloseTo(0.75);
    expect(s.recharge.value).toBeCloseTo((240 - 90) / 180);
  });

  it('gives roles: backups, rookies, the three strongest, veterans', () => {
    const catalog = [1, 2, 3, 4, 5, 6].map((id) => batt(id, id === 5 ? 2021 : 2026)).concat(batt(7, 2026), batt(8, 2026, { retired: true }));
    const sessions = [1, 2, 3, 4, 5, 6, 8].flatMap((id) => [session(id, { restV: 12.6 + id * 0.1 }), session(id, { restV: 12.6 + id * 0.1 })]);
    const cards = buildCards(catalog, sessions, [run(6, 'qm1')], () => true, [6], 2026);
    const role = (id: number) => cards.find((c) => c.battery.id === id)!.role;
    expect(role(6)).toBe('BKP');
    expect(role(7)).toBe('RKE');
    expect(role(8)).toBe('RET');
    expect(role(5)).toBe('VET');
    expect([1, 2, 3, 4, 5].map(role).filter((r) => r === 'ACE').length).toBe(3); // backups do not take an ace spot
    expect(cards[cards.length - 1].battery.id).toBe(8); // retired last
    expect(cards.find((c) => c.battery.id === 6)!.wins).toBe(1);
    for (let i = 1; i < cards.length - 1; i++) expect(cards[i - 1].overall).toBeGreaterThanOrEqual(cards[i].overall);
  });
});
