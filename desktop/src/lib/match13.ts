// Match13 (match13.com) gives a forecast for every FRC match. Its API sends
// no browser CORS headers, and its key must stay private, so the desktop
// shell makes the calls and holds the key. This file only shapes the data.

export interface M13TeamInMatch {
  alliance: 'red' | 'blue';
  position: number;
  xpPre: number | null;
  xpPost: number | null;
}

export interface M13Match {
  key: string;
  bye?: boolean;
  unplayed?: boolean;
  pred: { winProb: number; redScore: number; blueScore: number };
  teams: Record<string, M13TeamInMatch>;
}

export interface M13EventMatches {
  eventKey: string;
  matches: M13Match[];
}

export interface M13Reply {
  status: number;          // HTTP status, 0 when the request never got an answer
  body: unknown;
  remaining?: string | null; // X-RateLimit-Remaining, "per minute, per hour, per week"
  retryAfter?: string | null;
  error?: string;
}

export interface M13Bridge {
  hasKey(): Promise<boolean>;
  setKey(key: string): Promise<boolean>;
  clearKey(): Promise<void>;
  get(route: string): Promise<M13Reply>;
}

export class M13Error extends Error {}

export const EVENT_KEY = /^\d{4}[a-z0-9_-]+$/;

/** Turn a failed reply into a sentence a person can act on. */
function explain(r: M13Reply): string {
  const problem = (r.body && typeof r.body === 'object' ? r.body : {}) as { title?: string; detail?: string };
  switch (r.status) {
    case 0: return `Could not reach Match13. ${r.error ?? 'Check the internet connection.'}`;
    case 401: return 'Match13 did not accept the API key. Make a new key on your match13.com account page and save it here.';
    case 404: return 'Match13 has nothing for that event yet. Check the event key, or try again once the schedule is out.';
    case 422: return `Match13 refused that request. ${problem.detail ?? ''}`.trim();
    case 429: return `Too many requests to Match13. Try again in ${r.retryAfter ?? 'a minute'} seconds.`;
    default: return `Match13 answered ${r.status}. ${problem.detail ?? problem.title ?? ''}`.trim();
  }
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isNumOrNull = (x: unknown) => x === null || x === undefined || isNum(x);

/** Check the shape before trusting it. Bad matches are dropped, not guessed at. */
export function readEventMatches(body: unknown): M13EventMatches {
  const b = body as { eventKey?: unknown; matches?: unknown };
  if (!b || typeof b !== 'object' || typeof b.eventKey !== 'string' || !Array.isArray(b.matches)) {
    throw new M13Error('Match13 sent something that is not a list of matches.');
  }
  const matches: M13Match[] = [];
  for (const raw of b.matches as unknown[]) {
    const m = raw as Partial<M13Match>;
    if (!m || typeof m.key !== 'string' || !m.pred || !m.teams || typeof m.teams !== 'object') continue;
    if (!isNum(m.pred.winProb) || !isNum(m.pred.redScore) || !isNum(m.pred.blueScore)) continue;
    const teams: Record<string, M13TeamInMatch> = {};
    let ok = true;
    for (const [n, t] of Object.entries(m.teams)) {
      if (!/^\d{1,5}$/.test(n) || !t || (t.alliance !== 'red' && t.alliance !== 'blue') || !isNumOrNull(t.xpPre) || !isNumOrNull(t.xpPost)) {
        ok = false;
        break;
      }
      teams[n] = { alliance: t.alliance, position: t.position, xpPre: t.xpPre ?? null, xpPost: t.xpPost ?? null };
    }
    if (!ok) continue;
    matches.push({ key: m.key, bye: m.bye === true, unplayed: m.unplayed === true, pred: m.pred, teams });
  }
  return { eventKey: b.eventKey, matches };
}

export async function fetchEventMatches(bridge: M13Bridge, eventKey: string): Promise<M13EventMatches> {
  if (!EVENT_KEY.test(eventKey)) throw new M13Error('An event key looks like 2026mabos: the year, then the event code.');
  const r = await bridge.get(`/v1/events/${eventKey}/matches`);
  if (r.status !== 200) throw new M13Error(explain(r));
  return readEventMatches(r.body);
}

/** The event keys a team played or is entered in for a season, newest last. */
export async function fetchTeamEvents(bridge: M13Bridge, team: number, year: number): Promise<string[]> {
  const r = await bridge.get(`/v1/teams/${team}/years/${year}/events`);
  if (r.status !== 200) throw new M13Error(explain(r));
  const events = (r.body as { events?: { eventKey?: unknown }[] })?.events;
  if (!Array.isArray(events)) throw new M13Error('Match13 sent something that is not a list of events.');
  return events.map((e) => e.eventKey).filter((k): k is string => typeof k === 'string' && EVENT_KEY.test(k));
}

// ---------- sample event ----------
// A made-up event for trying the planner without a key. It looks like the
// real thing: quals with forecasts, the first part already played, then
// playoffs with our alliance in them.

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export const SAMPLE_EVENT = '2026demo';

export function sampleEvent(team = 190, playedQuals = 26): M13EventMatches {
  const rand = rng(1900);
  const teams = [team, ...Array.from({ length: 35 }, (_, k) => 100 + Math.floor(rand() * 9800) + k)];
  const rating = new Map(teams.map((t) => [t, t === team ? 62 : 15 + rand() * 70]));
  const matches: M13Match[] = [];

  const make = (key: string, red: number[], blue: number[], played: boolean): M13Match => {
    const redX = red.reduce((a, t) => a + rating.get(t)!, 0);
    const blueX = blue.reduce((a, t) => a + rating.get(t)!, 0);
    const winProb = 1 / (1 + Math.exp(-(redX - blueX) / 28));
    const entry = (t: number, alliance: 'red' | 'blue', position: number): [string, M13TeamInMatch] =>
      [String(t), { alliance, position, xpPre: Math.round(rating.get(t)! * 100) / 100, xpPost: played ? Math.round(rating.get(t)! * 100) / 100 : null }];
    return {
      key,
      pred: { winProb: Math.round(winProb * 1e4) / 1e4, redScore: Math.round(redX * 10) / 10, blueScore: Math.round(blueX * 10) / 10 },
      teams: Object.fromEntries([...red.map((t, k) => entry(t, 'red', k + 1)), ...blue.map((t, k) => entry(t, 'blue', k + 1))]),
    };
  };

  // 72 quals, every team plays 12, ours spread through the schedule
  const ourQuals = new Set([3, 9, 15, 20, 27, 33, 38, 44, 50, 55, 61, 68]);
  for (let q = 1; q <= 72; q++) {
    const pool = teams.slice(1).sort(() => rand() - 0.5).slice(0, 6);
    if (ourQuals.has(q)) pool[Math.floor(rand() * 6)] = team;
    matches.push(make(`${SAMPLE_EVENT}_qm${q}`, pool.slice(0, 3), pool.slice(3), q <= playedQuals));
  }

  // double elimination playoffs, our alliance through to the finals
  const alliance = [team, teams[5], teams[9]];
  const others = () => teams.slice(10).sort(() => rand() - 0.5).slice(0, 3);
  const ourSets = new Set([2, 7, 11, 13]);
  for (let set = 1; set <= 13; set++) {
    const ours = ourSets.has(set);
    matches.push(make(`${SAMPLE_EVENT}_sf${set}m1`, ours ? alliance : others(), others(), false));
  }
  for (let n = 1; n <= 3; n++) matches.push(make(`${SAMPLE_EVENT}_f1m${n}`, others(), alliance, false));
  matches[matches.length - 1].unplayed = true; // finals often end in two
  return { eventKey: SAMPLE_EVENT, matches };
}

/** A bridge over the sample event, so the screen works the same both ways. */
export const sampleBridge: M13Bridge = {
  hasKey: async () => true,
  setKey: async () => true,
  clearKey: async () => {},
  get: async (route) =>
    route === `/v1/events/${SAMPLE_EVENT}/matches`
      ? { status: 200, body: sampleEvent() }
      : route.startsWith('/v1/teams/')
        ? { status: 200, body: { events: [{ eventKey: SAMPLE_EVENT }] } }
        : { status: 404, body: { title: 'Not found' } },
};
