// Which battery ran which match, and how much charge the match took out of
// it. The rack sees a battery leave shortly before a match, and the charge
// put back when it returns is what the match (and anything else it did
// while out) used.
import type { StoredSession } from './health';
import type { Pull } from './pit';

export interface PlayedMatch {
  key: string;
  label: string;
  at: number;              // ms, when it was played (or first seen played)
}

export interface MatchRun {
  key: string;
  label: string;
  at: number;
  batt: number;
  pulledAt: string;        // rack time it left
  usedAh: number | null;   // charge put back afterwards, null until it is back and charging
  inProgress: boolean;     // still recharging, so usedAh is a running total
  cameBackV: number | null;
  ir: number | null;
}

export interface LiveBattery {
  batt: number;
  ah: number;
  v0: number;
  ir: number;
  state: string;
}

/** Rack time text to ms. Both clocks are local time, the rack's set from this computer. */
export function rackMs(t: string): number {
  return new Date(t).getTime();
}

const BEFORE_MS = 45 * 60000; // a battery leaves at most this long before its match
const AFTER_MS = 5 * 60000;   // clocks can be a little apart

/**
 * Tie each played match to the battery that left the rack for it. Prefers
 * the battery the plan named, otherwise the last one to leave before the
 * match. Each pull counts for one match only.
 */
export function linkRuns(
  played: PlayedMatch[],
  pulls: Pull[],
  sessions: StoredSession[],
  live: LiveBattery[],
  planned: (matchKey: string) => number | null = () => null,
): MatchRun[] {
  const used = new Set<number>(); // pull indexes already tied to a match
  const runs: MatchRun[] = [];
  for (const m of [...played].sort((a, b) => a.at - b.at)) {
    const candidates = pulls
      .map((p, i) => ({ p, i, t: rackMs(p.at) }))
      .filter(({ i, t }) => !used.has(i) && t <= m.at + AFTER_MS && t >= m.at - BEFORE_MS);
    if (!candidates.length) continue;
    const want = planned(m.key);
    const pick = candidates.find((c) => c.p.batt === want) ?? candidates.sort((a, b) => b.t - a.t)[0];
    used.add(pick.i);

    // the recharge after the match: the first stay that ended after this pull
    const pulledMs = pick.t;
    const after = sessions
      .filter((s) => s.batt === pick.p.batt && s.end && rackMs(s.end) > pulledMs + 60000)
      .sort((a, b) => rackMs(a.end) - rackMs(b.end))[0];
    const now = live.find((l) => l.batt === pick.p.batt && l.state !== 'EMPTY');
    const later = pulls.some((p, i) => i !== pick.i && p.batt === pick.p.batt && rackMs(p.at) > pulledMs);
    let usedAh: number | null = null, cameBackV: number | null = null, ir: number | null = null, inProgress = false;
    if (after) {
      usedAh = after.ah;
      cameBackV = after.v0 || null;
      ir = after.ir || null;
    } else if (now && !later) {
      usedAh = now.ah;
      cameBackV = now.v0 || null;
      ir = now.ir || null;
      inProgress = now.state !== 'FULL';
    }
    runs.push({ key: m.key, label: m.label, at: m.at, batt: pick.p.batt, pulledAt: pick.p.at, usedAh, inProgress, cameBackV, ir });
  }
  return runs;
}
