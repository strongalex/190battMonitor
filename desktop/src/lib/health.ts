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
  tests?: LoadTest[];
  sticker?: string;   // when its sticker was last printed, YYYY-MM-DD
}

/**
 * A capacity test result, typed in by hand, as a West Mountain Radio CBA
 * reports it: the capacity it measured, and the voltage at the start and
 * the end of the discharge. Any reading can be left out.
 */
export interface LoadTest {
  date: string;          // YYYY-MM-DD
  ah: number | null;     // tested capacity
  startV: number | null; // voltage as the load came on
  endV: number | null;   // voltage when the test stopped, normally the cutoff it was set to
  note: string;          // load and cutoff, anything odd
}

/** The most recent load test, if any. */
export function latestTest(b: Battery): LoadTest | null {
  const t = [...(b.tests ?? [])].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  return t[t.length - 1] ?? null;
}

/** Days since a load test, from its date. */
export function testAgeDays(t: LoadTest, now = Date.now()): number {
  return Math.max(0, (now - new Date(`${t.date}T12:00:00`).getTime()) / 86400000);
}

/**
 * How a load test rates, 0 poor to 1 strong. Capacity is the real measure
 * and counts three quarters; a start voltage that sags as the load comes on
 * counts the rest. End voltage is where the test was set to stop, so it says
 * nothing about the battery and is kept only for the record. Null with
 * neither reading.
 */
export function testScore(t: LoadTest): number | null {
  const c = (x: number) => Math.min(1, Math.max(0, x));
  const cap = t.ah !== null ? c((t.ah - 12) / (17 - 12)) : null;
  const start = t.startV !== null ? c((t.startV - 12.2) / (12.8 - 12.2)) : null;
  if (cap !== null && start !== null) return 0.75 * cap + 0.25 * start;
  return cap ?? start;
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
  lastTest: LoadTest | null;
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

  // a load test, when there is one, is the best evidence there is
  const test = latestTest(battery);
  const testFresh = test !== null && testAgeDays(test) <= 365;
  if (test && testFresh) {
    const checks = [
      { v: test.ah, bad: (x: number) => x < 14.5, worse: (x: number) => x < 13, text: (x: number) => `${x} Ah capacity${test.endV ? ` to ${test.endV} V` : ''}` },
      { v: test.startV, bad: (x: number) => x < 12.4, worse: (x: number) => x < 12.2, text: (x: number) => `started at ${x} V under load` },
    ].filter((c): c is typeof c & { v: number } => c.v !== null && c.bad(c.v));
    if (checks.length) {
      signals.push({
        level: checks.some((c) => c.worse(c.v)) ? 'check' : 'watch',
        title: 'Load test came in low',
        detail: `Tested ${test.date}: ${checks.map((c) => c.text(c.v)).join(', ')}.`,
      });
    }
  }
  // the age warning asks for a load test; a recent one answers it, good or bad
  const testedLately = test !== null && testScore(test) !== null && testAgeDays(test) <= 180;

  if (battery.year && thisYear - battery.year >= 3 && !testedLately) {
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
    lastTest: test,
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
