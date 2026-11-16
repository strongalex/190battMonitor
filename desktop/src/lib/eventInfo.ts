// One view of an event, from whatever is available: Match13 for forecasts,
// The Blue Alliance for times, results and rankings. The plan, the TV mode,
// the match alert and the win celebration all read this.
import type { M13EventMatches } from './match13';
import { matchLabel, MatchId, parseMatchKey, PLAYOFF_BREAK_MIN } from './plan';
import type { TbaEvent, TbaRank } from './tba';

export interface EventMatch {
  key: string;
  id: MatchId;
  label: string;
  index: number;                       // place in the running order
  red: number[];
  blue: number[];
  ours: 'red' | 'blue' | null;         // our alliance, if we are in it
  played: boolean;
  redScore: number | null;
  blueScore: number | null;
  winner: 'red' | 'blue' | 'tie' | null;
  redWin: number | null;               // Match13's chance that red wins
  predRed: number | null;
  predBlue: number | null;
  time: number | null;                 // ms
  timeIsEstimate: boolean;
  actualTime: number | null;
  playoff: boolean;
  assumed: boolean;                    // offline, and its time is long past, so taken as played
}

export interface EventInfo {
  eventKey: string;
  name: string;
  matches: EventMatch[];               // the whole event, in running order
  ours: EventMatch[];
  next: EventMatch | null;             // our next unplayed match
  onField: EventMatch | null;          // the first unplayed match of the event
  rankings: TbaRank[];
  hasTimes: boolean;                   // real times from The Blue Alliance
  hasForecast: boolean;                // forecasts from Match13
  stale: boolean;                      // the data is old, most likely no internet
}

/** Older than this, the data is treated as stale. */
export const STALE_MS = 5 * 60000;
/** While stale, a match this far past its time is taken as played. */
const ASSUME_PLAYED_MS = 8 * 60000;

const LEVEL: Record<string, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 };

export function buildEventInfo(
  team: number,
  m13: M13EventMatches | null,
  tba: TbaEvent | null,
  cycleMin: number,
  now = Date.now(),
  dataAge = 0,                         // ms since the data was last fetched
): EventInfo | null {
  const stale = dataAge > STALE_MS;
  if (!m13 && !tba) return null;
  const byKey = new Map<string, Partial<EventMatch> & { key: string }>();
  for (const m of m13?.matches ?? []) {
    if (m.unplayed) continue;
    const side = (a: 'red' | 'blue') => Object.entries(m.teams).filter(([, t]) => t.alliance === a).map(([n]) => parseInt(n, 10));
    byKey.set(m.key, {
      key: m.key,
      red: side('red'),
      blue: side('blue'),
      played: Object.values(m.teams).some((t) => t.xpPost !== null),
      redWin: m.pred.winProb,
      predRed: m.pred.redScore,
      predBlue: m.pred.blueScore,
    });
  }
  for (const t of tba?.matches ?? []) {
    const had = byKey.get(t.key);
    byKey.set(t.key, {
      ...had,
      key: t.key,
      red: t.red.length ? t.red : had?.red,
      blue: t.blue.length ? t.blue : had?.blue,
      played: t.played || !!had?.played,
      redScore: t.redScore,
      blueScore: t.blueScore,
      winner: t.winner,
      time: t.time,
      actualTime: t.actualTime,
    });
  }

  const rows = [...byKey.values()]
    .map((m) => ({ m, id: parseMatchKey(m.key) }))
    .filter((x): x is { m: Partial<EventMatch> & { key: string }; id: MatchId } => x.id !== null)
    .sort((a, b) => LEVEL[a.id.level] - LEVEL[b.id.level] || a.id.set - b.id.set || a.id.num - b.id.num);

  const firstOpen = rows.findIndex((r) => !r.m.played);
  const matches: EventMatch[] = rows.map(({ m, id }, index) => {
    const red = m.red ?? [];
    const blue = m.blue ?? [];
    const playoff = id.level !== 'qm';
    let time = m.time ?? null;
    let timeIsEstimate = false;
    if (time === null && !m.played && firstOpen >= 0) {
      // no real schedule: count matches from the one on the field now
      const firstOpenIsQual = rows[firstOpen].id.level === 'qm';
      time = now + ((index - firstOpen) * cycleMin + (playoff && firstOpenIsQual ? PLAYOFF_BREAK_MIN : 0)) * 60000;
      timeIsEstimate = true;
    }
    const assumed = stale && !m.played && time !== null && !timeIsEstimate && time < now - ASSUME_PLAYED_MS;
    return {
      key: m.key,
      id,
      label: matchLabel(id),
      index,
      red,
      blue,
      ours: red.includes(team) ? 'red' : blue.includes(team) ? 'blue' : null,
      played: !!m.played || assumed,
      redScore: m.redScore ?? null,
      blueScore: m.blueScore ?? null,
      winner: m.winner ?? null,
      redWin: m.redWin ?? null,
      predRed: m.predRed ?? null,
      predBlue: m.predBlue ?? null,
      time,
      timeIsEstimate,
      actualTime: m.actualTime ?? null,
      playoff,
      assumed,
    };
  });

  const ours = matches.filter((m) => m.ours);
  return {
    eventKey: tba?.eventKey ?? m13!.eventKey,
    name: tba?.name ?? m13?.eventKey ?? '',
    matches,
    ours,
    next: ours.find((m) => !m.played) ?? null,
    onField: matches.find((m) => !m.played) ?? null,
    rankings: tba?.rankings ?? [],
    hasTimes: !!tba && tba.matches.some((m) => m.time !== null),
    hasForecast: !!m13,
    stale,
  };
}

/** Our chance to win a match, if Match13 has a forecast for it. */
export function ourWinChance(m: EventMatch): number | null {
  if (m.redWin === null || !m.ours) return null;
  return m.ours === 'red' ? m.redWin : 1 - m.redWin;
}

/** Minutes until each of our matches, from real times where there are some. */
export function minutesUntil(info: EventInfo, now = Date.now()): Map<string, number> {
  return new Map(info.ours.filter((m) => m.time !== null).map((m) => [m.key, Math.max(0, Math.round((m.time! - now) / 60000))]));
}
