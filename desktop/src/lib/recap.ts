// The season in review: totals and a few awards. Every award needs real
// data to be given, and is simply left out when there is none, so a season
// where some batteries never ran a match still makes a full recap.
import { buildCards, BatteryCard, WinLookup } from './cards';
import { Battery, StoredSession } from './health';
import type { MatchRun } from './matchLog';

export interface Award {
  id: string;
  title: string;
  card: BatteryCard;
  stat: string;
  about: string;
}

export interface Recap {
  year: number;
  charges: number;
  ah: number;
  hours: number;
  batteries: number;   // that charged at least once this season
  matches: number;     // matches tied to a battery, 0 when none are known
  wins: number;
  busiestBay: { bay: number; charges: number } | null;
  awards: Award[];
}

const yearOf = (s: StoredSession) => (s.end ? parseInt(s.end.slice(0, 4), 10) : NaN);

/** Seasons that have charge history, newest first, always including this one. */
export function recapYears(sessions: StoredSession[], thisYear = new Date().getFullYear()): number[] {
  const ys = new Set<number>([thisYear]);
  for (const s of sessions) if (!Number.isNaN(yearOf(s))) ys.add(yearOf(s));
  return [...ys].sort((a, b) => b - a);
}

function best<T>(xs: T[], score: (x: T) => number | null): T | null {
  let top: T | null = null;
  let topScore = -Infinity;
  for (const x of xs) {
    const v = score(x);
    if (v !== null && v > topScore) { top = x; topScore = v; }
  }
  return top;
}

export function buildRecap(
  year: number,
  catalog: Battery[],
  allSessions: StoredSession[],
  allRuns: MatchRun[],
  won: WinLookup,
  backups: number[],
): Recap {
  const sessions = allSessions.filter((s) => yearOf(s) === year);
  const runs = allRuns.filter((r) => r.at > 0 && new Date(r.at).getFullYear() === year);
  // rated as of the end of that season
  const cards = buildCards(catalog, sessions, runs, won, backups, year);
  const played = cards.filter((c) => c.stats.sessions.length > 0);

  const bays = new Map<number, number>();
  for (const s of sessions) bays.set(s.bay, (bays.get(s.bay) ?? 0) + 1);
  const busiest = best([...bays.entries()], ([, n]) => n);

  // one award per battery, so the recap spreads the glory; MVP is picked first
  const awards: Award[] = [];
  const awarded = new Set<number>();
  const open = (cs: BatteryCard[]) => cs.filter((c) => !awarded.has(c.battery.id));
  const give = (id: string, title: string, card: BatteryCard | null, stat: (c: BatteryCard) => string, about: string) => {
    if (!card) return;
    awarded.add(card.battery.id);
    awards.push({ id, title, card, stat: stat(card), about });
  };
  const stat = (c: BatteryCard, id: string) => c.stat.find((s) => s.id === id)!;

  give('mvp', 'MVP', best(open(played), (c) => c.overall), (c) => `Rated ${c.overall}`, 'The highest overall rating of the season.');
  // the rarest award goes before the ones any battery can earn
  const withMatches = open(played).filter((c) => c.matches >= 3);
  give('clutch', 'Clutch', best(withMatches, (c) => (c.matches ? c.wins / c.matches : null)), (c) => `Won ${c.wins} of ${c.matches}`, 'The best win rate, three matches or more.');
  give('workhorse', 'Workhorse', best(open(played), (c) => c.lifetimeAh), (c) => `${c.lifetimeAh.toFixed(0)} Ah over ${c.stats.charges} charges`, 'The most charge put in.');
  give('quick', 'Quick Charger',
    best(open(played).filter((c) => c.stats.sessions.filter((s) => s.full && s.chargeMin >= 5).length >= 3), (c) => stat(c, 'recharge').value),
    (c) => stat(c, 'recharge').text, 'Back to full the fastest, over three charges or more.');
  give('rock', 'Rock Solid', best(open(played), (c) => stat(c, 'power').value), (c) => stat(c, 'power').text, 'The strongest power stat.');
  give('rookie', 'Rookie of the Year', best(open(played).filter((c) => c.battery.year === year), (c) => c.overall), (c) => `Rated ${c.overall} in its first season`, 'The best battery new this season.');

  return {
    year,
    charges: played.reduce((a, c) => a + c.stats.charges, 0),
    ah: sessions.reduce((a, s) => a + s.ah, 0),
    hours: sessions.reduce((a, s) => a + s.chargeMin, 0) / 60,
    batteries: played.length,
    matches: runs.length,
    wins: runs.filter((r) => won(r.key) === true).length,
    busiestBay: busiest ? { bay: busiest[0], charges: busiest[1] } : null,
    awards,
  };
}
