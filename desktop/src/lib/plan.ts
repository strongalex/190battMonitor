// Battery planning: which battery goes in the robot for which match.
// Pure functions only, so every rule here can be tested without a network.
import { Battery, batteryStats, Level, StoredSession, testAgeDays, testScore } from './health';
import type { OrderItem } from './protocol';
import type { M13EventMatches, M13Match } from './match13';

// ---------- matches ----------
export type CompLevel = 'qm' | 'ef' | 'qf' | 'sf' | 'f';
const LEVEL_RANK: Record<CompLevel, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 };

export interface MatchId {
  level: CompLevel;
  set: number;
  num: number;
}

/** "2025casj_qm42" → qual 42. "2025casj_sf3m1" → semifinal set 3 match 1. */
export function parseMatchKey(key: string): MatchId | null {
  const m = /^\d{4}[a-z0-9_-]+?_(qm|ef|qf|sf|f)(\d+)(?:m(\d+))?$/.exec(key);
  if (!m) return null;
  const level = m[1] as CompLevel;
  if (level === 'qm') return m[3] ? null : { level, set: 0, num: parseInt(m[2], 10) };
  if (!m[3]) return null;
  return { level, set: parseInt(m[2], 10), num: parseInt(m[3], 10) };
}

export function matchLabel(id: MatchId): string {
  switch (id.level) {
    case 'qm': return `Qual ${id.num}`;
    case 'ef': return `Eighthfinal ${id.set}-${id.num}`;
    case 'qf': return `Quarterfinal ${id.set}-${id.num}`;
    case 'sf': return `Playoff ${id.set}${id.num > 1 ? `-${id.num}` : ''}`;
    case 'f': return `Final ${id.num}`;
  }
}

function compareIds(a: MatchId, b: MatchId): number {
  return LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.set - b.set || a.num - b.num;
}

export interface OurMatch {
  key: string;
  id: MatchId;
  label: string;
  index: number;          // place in the event's running order
  alliance: 'red' | 'blue';
  partners: number[];
  opponents: number[];
  winChance: number;      // our alliance's chance to win, 0 to 1
  ourScore: number;
  theirScore: number;
  played: boolean;
  playoff: boolean;
}

export interface EventView {
  eventKey: string;
  ours: OurMatch[];       // our matches in running order, played ones included
  nextIndex: number;      // running-order place of the first unplayed match, or -1
  total: number;
}

function isPlayed(m: M13Match): boolean {
  return Object.values(m.teams).some((t) => t.xpPost !== null && t.xpPost !== undefined);
}

/** Pull our team's matches out of an event, in the order they are played. */
export function readEvent(data: M13EventMatches, team: number): EventView {
  const live = data.matches
    .filter((m) => !m.unplayed)
    .map((m) => ({ m, id: parseMatchKey(m.key) }))
    .filter((x): x is { m: M13Match; id: MatchId } => x.id !== null)
    .sort((a, b) => compareIds(a.id, b.id));

  const nextIndex = live.findIndex((x) => !isPlayed(x.m));
  const ours: OurMatch[] = [];
  live.forEach(({ m, id }, index) => {
    const me = m.teams[String(team)];
    if (!me || m.bye) return;
    const side = (a: 'red' | 'blue') => Object.entries(m.teams).filter(([, t]) => t.alliance === a).map(([n]) => parseInt(n, 10));
    const them = me.alliance === 'red' ? 'blue' : 'red';
    const redWins = m.pred.winProb;
    ours.push({
      key: m.key,
      id,
      label: matchLabel(id),
      index,
      alliance: me.alliance,
      partners: side(me.alliance).filter((n) => n !== team),
      opponents: side(them),
      winChance: me.alliance === 'red' ? redWins : 1 - redWins,
      ourScore: me.alliance === 'red' ? m.pred.redScore : m.pred.blueScore,
      theirScore: me.alliance === 'red' ? m.pred.blueScore : m.pred.redScore,
      played: isPlayed(m),
      playoff: id.level !== 'qm',
    });
  });
  return { eventKey: data.eventKey, ours, nextIndex, total: live.length };
}

// ---------- settings ----------
export type Ranking = 'hardest' | 'closest';

export interface PlanSettings {
  eventKey: string;
  team: number;
  cycleMin: number;       // minutes from one match to the next at the event
  rechargeMin: number;    // shortest gap between two uses of one battery
  ranking: Ranking;
  playoffsFirst: boolean; // playoff matches outrank every qual
  excluded: number[];     // battery ids kept out of the plan
  backups: number[];      // up to two cart backups, kept out of the rotation for the event
  locks: Record<string, number>; // match key → battery id chosen by hand
  follow: boolean;        // keep the rack's match order in step with the plan
  alerts: boolean;        // point the rack at the battery for our next match
  alertLeadMin: number;   // how long before the match
  wins: boolean;          // celebrate on the rack when we win
}

export const DEFAULT_SETTINGS: PlanSettings = {
  eventKey: '',
  team: 190,
  cycleMin: 7,
  rechargeMin: 75,
  ranking: 'hardest',
  playoffsFirst: true,
  excluded: [],
  backups: [],
  locks: {},
  follow: false,
  alerts: true,
  alertLeadMin: 15,
  wins: true,
};

/** Quals end with alliance selection and usually a meal before playoffs. */
export const PLAYOFF_BREAK_MIN = 60;

/** Rough minutes from now until a match, counted in matches. */
export function minutesAway(view: EventView, m: OurMatch, cycleMin: number): number {
  if (m.played || view.nextIndex < 0) return 0;
  let min = (m.index - view.nextIndex) * cycleMin;
  const nextIsQual = view.ours.length === 0 || !isPlayoffIndex(view, view.nextIndex);
  if (m.playoff && nextIsQual) min += PLAYOFF_BREAK_MIN;
  return Math.max(0, min);
}

function isPlayoffIndex(view: EventView, index: number): boolean {
  // the first playoff match in our list tells us where playoffs start
  const firstPlayoff = view.ours.find((o) => o.playoff);
  return firstPlayoff ? index >= firstPlayoff.index : false;
}

/** How much a match matters, higher first. */
export function importance(m: OurMatch, s: Pick<PlanSettings, 'ranking' | 'playoffsFirst'>): number {
  const base = s.ranking === 'hardest' ? 1 - m.winChance : 1 - 2 * Math.abs(m.winChance - 0.5);
  return base + (s.playoffsFirst && m.playoff ? 1 : 0);
}

// ---------- batteries ----------
export interface Strength {
  id: number;
  name: string;
  score: number;          // 0 to 100
  level: Level;
  restV: number | null;   // average of the last three resting voltages
  age: number | null;     // years in service
  why: string;
}

const HEALTH_PART: Record<Level, number> = { good: 1, new: 0.8, watch: 0.55, check: 0.15 };
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * A battery's strength from what the logs can tell: its health signals,
 * how high it rests after charging, and its age. Load testing is still the
 * real measure, so this ranks batteries against each other and nothing more.
 */
export function batteryStrength(b: Battery, sessions: StoredSession[], thisYear = new Date().getFullYear()): Strength {
  const stats = batteryStats(b, sessions, thisYear);
  const rests = stats.sessions.filter((s) => s.restV > 0).map((s) => s.restV).slice(-3);
  const restV = rests.length ? rests.reduce((a, v) => a + v, 0) / rests.length : null;
  const age = b.year ? Math.max(0, thisYear - b.year) : null;

  const health = HEALTH_PART[stats.level];
  const rest = restV === null ? 0.6 : clamp01((restV - 12.7) / (13.3 - 12.7));
  const young = age === null ? 0.6 : clamp01(1 - age / 4);
  // a load test from the last year, when there is one, counts for nearly a third
  const test = stats.lastTest && testAgeDays(stats.lastTest) <= 365 ? stats.lastTest : null;
  const load = test ? testScore(test) : null;
  const score = Math.round(100 * (load === null
    ? 0.5 * health + 0.3 * rest + 0.2 * young
    : 0.35 * health + 0.2 * rest + 0.15 * young + 0.3 * load));

  const why = [
    stats.level === 'new' ? 'no history yet' : stats.level === 'good' ? 'healthy' : stats.signals.map((s) => s.title.toLowerCase()).join(', '),
    restV !== null ? `rests at ${restV.toFixed(2)} V` : null,
    age !== null ? (age === 0 ? 'new this year' : `${age} year${age === 1 ? '' : 's'} old`) : null,
    test && load !== null ? `load tested ${test.date}` : null,
  ].filter(Boolean).join(' · ');

  return { id: b.id, name: b.name, score, level: stats.level, restV, age, why };
}

// ---------- assignment ----------
export interface Assignment {
  battery: number | null;
  locked: boolean;
  warning: string | null;
}

export interface PlanInput {
  matches: OurMatch[];               // upcoming matches only
  minutes: Map<string, number>;      // match key → minutes from now
  batteries: Strength[];             // the batteries allowed in the plan
  readyIn: Map<number, number>;      // battery id → minutes until it is charged, absent = ready
  rechargeMin: number;
  locks: Record<string, number>;
  rank: (m: OurMatch) => number;     // importance, higher first
}

/**
 * The most important match gets the strongest battery that can be charged
 * in time, then the next most important, and so on. A battery is free for a
 * match when every other match it is already down for is at least the
 * recharge time away, and it will be charged by then.
 *
 * Each battery gets a fair share of the matches and no more, so the strong
 * ones are saved for the hard matches instead of running every match.
 */
export function assignBatteries(input: PlanInput): Map<string, Assignment> {
  const out = new Map<string, Assignment>();
  const uses = new Map<number, number[]>(); // battery id → minutes of its matches
  const at = (m: OurMatch) => input.minutes.get(m.key) ?? 0;
  const use = (id: number, when: number) => uses.set(id, [...(uses.get(id) ?? []), when]);

  // how short of time a battery is for a match, 0 if it is fine
  const shortBy = (id: number, when: number): number => {
    let short = Math.max(0, (input.readyIn.get(id) ?? 0) - when);
    for (const other of uses.get(id) ?? []) short = Math.max(short, input.rechargeMin - Math.abs(other - when));
    return short;
  };

  // choices made by hand come first and are kept as they are
  for (const m of input.matches) {
    const id = input.locks[m.key];
    if (id === undefined) continue;
    const short = shortBy(id, at(m));
    out.set(m.key, { battery: id, locked: true, warning: short > 0 ? `About ${Math.ceil(short)} min short of a full charge` : null });
    use(id, at(m));
  }

  const order = input.matches
    .filter((m) => !out.has(m.key))
    .sort((a, b) => input.rank(b) - input.rank(a) || a.index - b.index);

  const byStrength = [...input.batteries].sort((a, b) => b.score - a.score || a.id - b.id);
  const share = Math.max(1, Math.ceil(input.matches.length / Math.max(1, byStrength.length)));
  const busy = (id: number) => (uses.get(id)?.length ?? 0) >= share;
  for (const m of order) {
    const when = at(m);
    const free = byStrength.find((b) => !busy(b.id) && shortBy(b.id, when) === 0)
      ?? byStrength.find((b) => shortBy(b.id, when) === 0); // everyone has had a turn
    if (free) {
      out.set(m.key, { battery: free.id, locked: false, warning: null });
      use(free.id, when);
      continue;
    }
    // nothing is fully charged in time: take the one closest to ready
    let best: Strength | null = null;
    for (const b of byStrength) {
      if (!best || shortBy(b.id, when) < shortBy(best.id, when)) best = b;
    }
    if (!best) {
      out.set(m.key, { battery: null, locked: false, warning: 'No batteries in the plan' });
      continue;
    }
    out.set(m.key, { battery: best.id, locked: false, warning: `About ${Math.ceil(shortBy(best.id, when))} min short of a full charge` });
    use(best.id, when);
  }
  return out;
}

/**
 * The rack's match order for a plan: each battery's bay once, in the order
 * the batteries are next needed. Batteries that are not in the rack are left
 * out, since the rack has no light for them.
 */
export function rackOrder(upcoming: OurMatch[], picks: Map<string, Assignment>, ids: number[]): OrderItem[] {
  const items: OrderItem[] = [];
  for (const m of [...upcoming].sort((a, b) => a.index - b.index)) {
    const id = picks.get(m.key)?.battery;
    const bay = id ? ids.indexOf(id) + 1 : 0;
    if (bay && !items.some((i) => i.bay === bay)) items.push({ bay, used: false });
  }
  return items;
}

// ---------- the whole plan ----------
export interface LiveRack {
  ids: number[];                                         // battery id in each bay
  bays: ({ state: string; pct: number } | null)[];       // what the monitor last said
}

export interface Plan {
  view: EventView;
  upcoming: OurMatch[];
  played: OurMatch[];
  minutes: Map<string, number>;
  strengths: Strength[];                                 // every battery, strongest first
  backups: Strength[];                                   // the cart backups
  picks: Map<string, Assignment>;
  rack: OrderItem[];                                     // match order for the rack
  uses: Map<number, number>;                             // battery id → matches it is down for
}

/**
 * Minutes until each battery is charged, from what the rack shows. With no
 * rack connected, every battery is taken as ready.
 */
export function readiness(live: LiveRack | null, catalog: Battery[], rechargeMin: number): Map<number, number> {
  const out = new Map<number, number>();
  if (!live) return out;
  for (const b of catalog) {
    const bay = live.ids.indexOf(b.id) + 1;
    const v = bay ? live.bays[bay - 1] : null;
    if (v?.state === 'FULL') continue;
    if (v && (v.state === 'CHARGING' || v.state === 'TAPER')) out.set(b.id, Math.round((1 - v.pct / 100) * rechargeMin));
    else out.set(b.id, rechargeMin); // out of the rack, so most likely just used
  }
  return out;
}

export function buildPlan(
  data: M13EventMatches,
  settings: PlanSettings,
  catalog: Battery[],
  sessions: StoredSession[],
  live: LiveRack | null,
  realMinutes?: Map<string, number>, // from The Blue Alliance's schedule, where there is one
  playedKeys?: Set<string>,          // matches known, or assumed while offline, to be over
): Plan {
  const view = readEvent(data, settings.team);
  if (playedKeys) for (const m of view.ours) if (playedKeys.has(m.key)) m.played = true;
  const upcoming = view.ours.filter((m) => !m.played);
  const minutes = new Map(view.ours.map((m) => [m.key, realMinutes?.get(m.key) ?? minutesAway(view, m, settings.cycleMin)]));
  const strengths = catalog
    .filter((b) => !b.retired)
    .map((b) => batteryStrength(b, sessions))
    .sort((a, b) => b.score - a.score || a.id - b.id);
  const backups = settings.backups.map((id) => strengths.find((s) => s.id === id)).filter((s): s is Strength => !!s);
  const allowed = strengths.filter((s) => !settings.excluded.includes(s.id) && !settings.backups.includes(s.id));
  const locks = Object.fromEntries(
    Object.entries(settings.locks).filter(([key, id]) => upcoming.some((m) => m.key === key) && catalog.some((b) => b.id === id)),
  );
  const picks = assignBatteries({
    matches: upcoming,
    minutes,
    batteries: allowed,
    readyIn: readiness(live, catalog, settings.rechargeMin),
    rechargeMin: settings.rechargeMin,
    locks,
    rank: (m) => importance(m, settings),
  });
  const uses = new Map<number, number>();
  for (const p of picks.values()) if (p.battery) uses.set(p.battery, (uses.get(p.battery) ?? 0) + 1);
  return {
    view,
    upcoming,
    played: view.ours.filter((m) => m.played),
    minutes,
    strengths,
    backups,
    picks,
    rack: live ? rackOrder(upcoming, picks, live.ids) : [],
    uses,
  };
}
