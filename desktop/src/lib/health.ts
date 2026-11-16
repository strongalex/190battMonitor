// What the charge logs can say about a battery. These are hints, not a
// verdict: the monitor never puts a load on a battery, so a load tester
// is still the real test.
import { SessionRecord } from './protocol';

export interface Battery {
  id: number;        // 1 to 250, the number the monitor stores per bay
  name: string;
  year: number | null;
  notes: string;
  retired: boolean;
  created: string;
}

export interface StoredSession extends SessionRecord {
  key: string;
  source: 'monitor' | 'card';
}

export type Level = 'new' | 'good' | 'watch' | 'check';

export interface Signal {
  level: 'watch' | 'check';
  title: string;
  detail: string;
}

export interface BatteryStats {
  sessions: StoredSession[]; // oldest first
  charges: number;           // sessions that actually put charge in
  totalAh: number;
  last: StoredSession | null;
  lastReturnV: number | null;
  lastRestV: number | null;
  lastIr: number | null;     // milliohms at the start of the last charge
  signals: Signal[];
  level: Level;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function sessionKey(s: SessionRecord): string {
  return [s.seq, s.end, s.bay, s.batt, Math.round(s.ah * 1000), s.chargeMin].join('|');
}

/** Sessions sort by end time. Ones logged without a clock keep their arrival order at the front. */
export function sortSessions<T extends SessionRecord>(list: T[]): T[] {
  return [...list].sort((a, b) => (a.end === b.end ? a.seq - b.seq : a.end < b.end ? -1 : 1));
}

export function batteryStats(battery: Battery, all: StoredSession[], thisYear = new Date().getFullYear()): BatteryStats {
  const sessions = sortSessions(all.filter((s) => s.batt === battery.id));
  const charged = sessions.filter((s) => s.chargeMin >= 5);
  const returns = sessions.filter((s) => s.v0 > 0).map((s) => s.v0);
  const rests = sessions.filter((s) => s.restV > 0).map((s) => s.restV);
  const signals: Signal[] = [];

  if (returns.length >= 2) {
    const recent = mean(returns.slice(-3));
    if (recent < 11.9) {
      signals.push({
        level: recent < 11.5 ? 'check' : 'watch',
        title: 'Coming back low',
        detail: `Averaging ${recent.toFixed(1)} V when it returns to the rack. Deep discharges wear a battery out faster.`,
      });
    }
  }

  if (rests.length >= 4) {
    const early = mean(rests.slice(0, Math.floor(rests.length / 2)));
    const late = mean(rests.slice(-2));
    const drop = early - late;
    if (drop >= 0.15) {
      signals.push({
        level: drop >= 0.3 ? 'check' : 'watch',
        title: 'Resting voltage is falling',
        detail: `Down ${drop.toFixed(2)} V from its early sessions, measured an hour after full.`,
      });
    }
  }

  // resistance creeps up as a battery wears; compare it with its own past
  const irs = sessions.filter((s) => s.ir && s.ir > 0).map((s) => s.ir!);
  if (irs.length >= 4) {
    const early = mean(irs.slice(0, Math.floor(irs.length / 2)));
    const late = mean(irs.slice(-2));
    if (late >= early * 1.25 && late - early >= 4) {
      signals.push({
        level: late >= early * 1.5 ? 'check' : 'watch',
        title: 'Resistance is rising',
        detail: `Up from about ${Math.round(early)} to ${Math.round(late)} milliohms at the start of charging.`,
      });
    }
  }

  const longRecent = charged.slice(-3).filter((s) => s.chargeMin >= 120 && !s.full);
  if (longRecent.length) {
    signals.push({
      level: 'check',
      title: 'Not reaching full',
      detail: `Charged for ${Math.round(longRecent[longRecent.length - 1].chargeMin / 60)} hours without the charger finishing.`,
    });
  }

  if (battery.year && thisYear - battery.year >= 3) {
    signals.push({
      level: 'watch',
      title: 'Getting old',
      detail: `In service since ${battery.year}. Load test it before trusting it in a match.`,
    });
  }

  let level: Level = sessions.length ? 'good' : 'new';
  if (signals.some((s) => s.level === 'watch')) level = 'watch';
  if (signals.some((s) => s.level === 'check')) level = 'check';

  return {
    sessions,
    charges: charged.length,
    totalAh: sessions.reduce((a, s) => a + s.ah, 0),
    last: sessions[sessions.length - 1] ?? null,
    lastReturnV: returns.length ? returns[returns.length - 1] : null,
    lastRestV: rests.length ? rests[rests.length - 1] : null,
    lastIr: irs.length ? irs[irs.length - 1] : null,
    signals,
    level,
  };
}

export const LEVEL_LABEL: Record<Level, string> = {
  new: 'No history yet',
  good: 'Looks healthy',
  watch: 'Keep an eye on it',
  check: 'Load test it',
};
