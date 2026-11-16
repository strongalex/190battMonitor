// One view of an event, from whatever is available: Match13 for forecasts,
// The Blue Alliance for times, results and rankings, Nexus for live queuing.
// The plan, TV mode, the match alert and the win celebration all read this.
import type { M13EventMatches } from './match13';
import { activeBreak, eventNotStarted, fieldState, keyForLabel, NexusEvent, NexusNote, queueTimeOf } from './nexus';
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
  xp: Record<number, number>;          // Match13's xP rating for each team going in
  time: number | null;                 // ms
  timeIsEstimate: boolean;
  actualTime: number | null;
  playoff: boolean;
  assumed: boolean;                    // offline, and its time is long past, so taken as played
  status: string | null;               // Nexus: Queuing soon, Now queuing, On deck, On field, Completed
  queueTime: number | null;            // Nexus: when it queues, null when unknown or "expected soon"
  queued: boolean;                     // Nexus: the queue call has been made
  queueSoon: boolean;                  // Nexus: due to queue, no firm time ("expected soon")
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
  onDeck: EventMatch | null;
  nowQueuing: EventMatch | null;       // Nexus
  hasQueue: boolean;                   // live queuing from Nexus
  paused: boolean;                     // Nexus: nothing is queuing
  breakName: string | null;            // Nexus: the break play stopped for
  notStarted: boolean;                 // Nexus: nothing has been on the field yet
  announcements: NexusNote[];
  partsRequests: NexusNote[];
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
  nexus: NexusEvent | null = null,
): EventInfo | null {
  const stale = dataAge > STALE_MS;
  if (!m13 && !tba && !nexus) return null;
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
      xp: Object.fromEntries(Object.entries(m.teams).filter(([, t]) => t.xpPre !== null).map(([n, t]) => [parseInt(n, 10), t.xpPre as number])),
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

  // Nexus: who plays, and where each match is in the queue
  const eventKey = tba?.eventKey ?? m13?.eventKey ?? nexus!.eventKey;
  const nx = new Map<string, NonNullable<NexusEvent['matches'][number]>>();
  for (const n of nexus?.matches ?? []) {
    const key = keyForLabel(n.label, eventKey);
    if (!key) continue; // practice matches have no key
    nx.set(key, n);
    const had = byKey.get(key);
    byKey.set(key, {
      ...had,
      key,
      red: had?.red?.length ? had.red : n.redTeams,
      blue: had?.blue?.length ? had.blue : n.blueTeams,
      played: !!had?.played || n.status === 'Completed',
      time: had?.time ?? n.times.estimatedStartTime ?? null,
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
      xp: m.xp ?? {},
      time,
      timeIsEstimate,
      actualTime: m.actualTime ?? null,
      playoff,
      assumed,
      status: nx.get(m.key)?.status ?? null,
      queueTime: nexus ? queueTimeOf(nexus, nx.get(m.key)) : null,
      queued: !!nx.get(m.key)?.times.actualQueueTime,
      queueSoon: !!nexus && !!nx.get(m.key) && !queueTimeOf(nexus, nx.get(m.key)) && !!nx.get(m.key)?.times.estimatedQueueTime,
    };
  });

  // With live queuing, everything before the match on the field has been played
  const field = nexus ? fieldState(nexus) : null;
  const onFieldKey = field?.onField ? keyForLabel(field.onField.label, eventKey) : null;
  const onDeckKey = field?.onDeck ? keyForLabel(field.onDeck.label, eventKey) : null;
  const fieldIdx = matches.findIndex((m) => m.key === onFieldKey);
  if (fieldIdx > 0) for (const m of matches.slice(0, fieldIdx)) m.played = true;
  const nowQueuingKey = nexus?.nowQueuing ? keyForLabel(nexus.nowQueuing, eventKey) : null;

  const ours = matches.filter((m) => m.ours);
  const live = !!nexus && !stale;
  return {
    eventKey,
    name: tba?.name ?? eventKey,
    matches,
    ours,
    // a match of ours already on the field is under way, so the next is the one after
    next: ours.find((m) => !m.played && !(live && m.key === onFieldKey)) ?? null,
    onField: live ? matches.find((m) => m.key === onFieldKey) ?? null : matches.find((m) => !m.played) ?? null,
    onDeck: live ? matches.find((m) => m.key === onDeckKey) ?? null : null,
    nowQueuing: live ? matches.find((m) => m.key === nowQueuingKey) ?? null : null,
    rankings: tba?.rankings ?? [],
    hasTimes: (!!tba && tba.matches.some((m) => m.time !== null)) || live,
    hasForecast: !!m13,
    stale,
    hasQueue: live,
    paused: live && !nexus!.nowQueuing,
    breakName: live ? activeBreak(nexus!) : null,
    notStarted: live && eventNotStarted(nexus!),
    announcements: nexus?.announcements ?? [],
    partsRequests: nexus?.partsRequests ?? [],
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
