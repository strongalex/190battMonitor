import { describe, expect, it } from 'vitest';
import { sessionKey, StoredSession } from '../src/lib/health';
import { linkRuns, rackMs } from '../src/lib/matchLog';

const at = (hhmm: string) => `2026-03-14T${hhmm}:00`;
const session = (batt: number, end: string, ah: number, v0: number, ir = 0): StoredSession => {
  const s = { seq: 1, end, batt, bay: 1, full: true, ah, chargeMin: 50, v0, restV: 0, ir };
  return { ...s, key: sessionKey(s), source: 'monitor' };
};

describe('charge used per match', () => {
  const played = [
    { key: 'q10', label: 'Qual 10', at: rackMs(at('10:30')) },
    { key: 'q22', label: 'Qual 22', at: rackMs(at('12:00')) },
  ];
  const pulls = [
    { batt: 3, bay: 3, at: at('10:20') },   // for qual 10
    { batt: 5, bay: 5, at: at('11:48') },   // a spare grabbed but not used
    { batt: 7, bay: 7, at: at('11:50') },   // for qual 22, last out
  ];

  it('ties each match to the battery that left just before it', () => {
    const runs = linkRuns(played, pulls, [], []);
    expect(runs.map((r) => [r.key, r.batt])).toEqual([['q10', 3], ['q22', 7]]);
  });

  it('prefers the battery the plan named', () => {
    const runs = linkRuns(played, pulls, [], [], (k) => (k === 'q22' ? 5 : null));
    expect(runs.find((r) => r.key === 'q22')?.batt).toBe(5);
  });

  it('reads the charge put back afterwards, or the running total while it charges', () => {
    const sessions = [
      session(3, at('10:20'), 2.0, 12.4),          // the stay before the match, not this one
      session(3, at('12:40'), 3.2, 11.95, 22),     // the recharge after qual 10
    ];
    const live = [{ batt: 7, ah: 1.1, v0: 12.05, ir: 19, state: 'CHARGING' }];
    const runs = linkRuns(played, pulls, sessions, live);
    expect(runs[0]).toMatchObject({ batt: 3, usedAh: 3.2, cameBackV: 11.95, ir: 22, inProgress: false });
    expect(runs[1]).toMatchObject({ batt: 7, usedAh: 1.1, cameBackV: 12.05, inProgress: true });
  });

  it('ignores pulls too far from any match', () => {
    const runs = linkRuns(played, [{ batt: 2, bay: 2, at: at('08:00') }], [], []);
    expect(runs).toEqual([]);
  });

  it('uses each pull once', () => {
    const two = [{ key: 'a', label: 'A', at: rackMs(at('10:30')) }, { key: 'b', label: 'B', at: rackMs(at('10:37')) }];
    const runs = linkRuns(two, [{ batt: 3, bay: 3, at: at('10:20') }], [], []);
    expect(runs.map((r) => r.key)).toEqual(['a']);
  });
});
