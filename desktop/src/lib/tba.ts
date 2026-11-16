// The Blue Alliance (thebluealliance.com): real schedule times, results and
// rankings. Like Match13, the desktop shell makes the calls and holds the key.
import { EVENT_KEY, M13Bridge, M13Error, M13Reply, sampleEvent, SAMPLE_EVENT } from './match13';
import { Stream, streamsFromWebcasts } from './streams';

export interface TbaMatch {
  key: string;
  red: number[];
  blue: number[];
  redScore: number | null;   // null until played
  blueScore: number | null;
  winner: 'red' | 'blue' | 'tie' | null; // null until played
  time: number | null;       // ms: when it was played, else TBA's prediction, else the schedule
  played: boolean;
  actualTime: number | null; // ms, when it was played
}

export interface TbaRank {
  rank: number;
  team: number;
  wins: number;
  losses: number;
  ties: number;
  rp: number | null;         // the event's first sort order, ranking score
}

export interface TbaEvent {
  eventKey: string;
  name: string;
  matches: TbaMatch[];
  rankings: TbaRank[];
  streams: Stream[];         // the event's listed webcasts
  firstCode: string | null;  // FIRST's own event code, for finding the event on Nexus
}

function explain(r: M13Reply): string {
  switch (r.status) {
    case 0: return `Could not reach The Blue Alliance. ${r.error ?? 'Check the internet connection.'}`;
    case 401: return 'The Blue Alliance did not accept the read key. Make one on your thebluealliance.com account page.';
    case 404: return 'The Blue Alliance has nothing for that event.';
    default: return `The Blue Alliance answered ${r.status}.`;
  }
}

const teamNum = (k: unknown) => (typeof k === 'string' && /^frc\d{1,5}[a-z]?$/.test(k) ? parseInt(k.slice(3), 10) : NaN);
const sec = (x: unknown) => (typeof x === 'number' && x > 0 ? x * 1000 : null);

export function readTbaMatches(body: unknown): TbaMatch[] {
  if (!Array.isArray(body)) throw new M13Error('The Blue Alliance sent something that is not a list of matches.');
  const out: TbaMatch[] = [];
  for (const raw of body) {
    const m = raw as {
      key?: unknown; winning_alliance?: unknown; time?: unknown; predicted_time?: unknown; actual_time?: unknown;
      alliances?: { red?: { team_keys?: unknown; score?: unknown }; blue?: { team_keys?: unknown; score?: unknown } };
    };
    if (!m || typeof m.key !== 'string' || !m.alliances?.red || !m.alliances?.blue) continue;
    const side = (a: { team_keys?: unknown }) => (Array.isArray(a.team_keys) ? a.team_keys.map(teamNum).filter((n) => !Number.isNaN(n)) : []);
    const score = (a: { score?: unknown }) => (typeof a.score === 'number' && a.score >= 0 ? a.score : null);
    const redScore = score(m.alliances.red);
    const blueScore = score(m.alliances.blue);
    const played = redScore !== null && blueScore !== null;
    const w = m.winning_alliance;
    out.push({
      key: m.key,
      red: side(m.alliances.red),
      blue: side(m.alliances.blue),
      redScore,
      blueScore,
      winner: !played ? null : w === 'red' || w === 'blue' ? w : 'tie',
      time: sec(m.actual_time) ?? sec(m.predicted_time) ?? sec(m.time),
      played,
      actualTime: sec(m.actual_time),
    });
  }
  return out;
}

export function readTbaRankings(body: unknown): TbaRank[] {
  // TBA answers null before rankings exist
  const list = (body as { rankings?: unknown } | null)?.rankings;
  if (!Array.isArray(list)) return [];
  const out: TbaRank[] = [];
  for (const raw of list) {
    const r = raw as { rank?: unknown; team_key?: unknown; record?: { wins?: unknown; losses?: unknown; ties?: unknown }; sort_orders?: unknown };
    const team = teamNum(r?.team_key);
    if (!r || typeof r.rank !== 'number' || Number.isNaN(team)) continue;
    const n = (x: unknown) => (typeof x === 'number' ? x : 0);
    out.push({
      rank: r.rank,
      team,
      wins: n(r.record?.wins),
      losses: n(r.record?.losses),
      ties: n(r.record?.ties),
      rp: Array.isArray(r.sort_orders) && typeof r.sort_orders[0] === 'number' ? r.sort_orders[0] : null,
    });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

export async function fetchTbaEvent(bridge: M13Bridge, eventKey: string): Promise<TbaEvent> {
  if (!EVENT_KEY.test(eventKey)) throw new M13Error('An event key looks like 2026mabos: the year, then the event code.');
  const [info, matches, ranks] = await Promise.all([
    bridge.get(`/api/v3/event/${eventKey}`),
    bridge.get(`/api/v3/event/${eventKey}/matches/simple`),
    bridge.get(`/api/v3/event/${eventKey}/rankings`),
  ]);
  for (const r of [info, matches]) if (r.status !== 200) throw new M13Error(explain(r));
  const name = (info.body as { short_name?: unknown; name?: unknown; webcasts?: unknown; first_event_code?: unknown } | null);
  return {
    eventKey,
    name: typeof name?.name === 'string' ? name.name : eventKey,
    streams: streamsFromWebcasts(name?.webcasts),
    firstCode: typeof name?.first_event_code === 'string' ? name.first_event_code : null,
    matches: readTbaMatches(matches.body),
    rankings: ranks.status === 200 ? readTbaRankings(ranks.body) : [],
  };
}

export async function fetchTbaTeamEvents(bridge: M13Bridge, team: number, year: number): Promise<string[]> {
  const r = await bridge.get(`/api/v3/team/frc${team}/events/${year}/keys`);
  if (r.status !== 200) throw new M13Error(explain(r));
  return Array.isArray(r.body) ? r.body.filter((k): k is string => typeof k === 'string' && EVENT_KEY.test(k)) : [];
}

// ---------- sample ----------
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** The sample event as The Blue Alliance would show it, timed around now. */
export function sampleTba(now = Date.now(), team = 190): TbaEvent {
  const rand = rng(88);
  const ev = sampleEvent(team);
  const minute = 60000;
  const nextQual = 27;
  const matches: TbaMatch[] = [];
  const record = new Map<number, { w: number; l: number; t: number; rp: number; played: number }>();
  for (const m of ev.matches) {
    if (m.unplayed) continue;
    const red = Object.entries(m.teams).filter(([, t]) => t.alliance === 'red').map(([n]) => parseInt(n, 10));
    const blue = Object.entries(m.teams).filter(([, t]) => t.alliance === 'blue').map(([n]) => parseInt(n, 10));
    const qual = /_qm(\d+)$/.exec(m.key);
    const n = qual ? parseInt(qual[1], 10) : 0;
    const playoffIndex = qual ? 0 : matches.filter((x) => !/_qm/.test(x.key)).length;
    const time = qual ? now + ((n - nextQual) * 7 + 4) * minute : now + ((72 - nextQual) * 7 + 64 + playoffIndex * 11) * minute;
    const played = !!m.teams[String(red[0])].xpPost;
    let redScore: number | null = null, blueScore: number | null = null;
    if (played) {
      redScore = Math.round(m.pred.redScore + (rand() - 0.5) * 40);
      blueScore = Math.round(m.pred.blueScore + (rand() - 0.5) * 40);
      if (qual) {
        for (const [side, mine, theirs] of [[red, redScore, blueScore], [blue, blueScore, redScore]] as const) {
          for (const t of side) {
            const r = record.get(t) ?? { w: 0, l: 0, t: 0, rp: 0, played: 0 };
            r.played++;
            if (mine > theirs) { r.w++; r.rp += 3; } else if (mine < theirs) r.l++; else { r.t++; r.rp += 1; }
            r.rp += Math.round(rand() * 2);
            record.set(t, r);
          }
        }
      }
    }
    matches.push({
      key: m.key, red, blue, redScore, blueScore,
      winner: !played ? null : redScore! > blueScore! ? 'red' : redScore! < blueScore! ? 'blue' : 'tie',
      time, played, actualTime: played ? time : null,
    });
  }
  const rankings = [...record.entries()]
    .map(([t, r]) => ({ team: t, wins: r.w, losses: r.l, ties: r.t, rp: Math.round((r.rp / Math.max(1, r.played)) * 100) / 100 }))
    .sort((a, b) => (b.rp ?? 0) - (a.rp ?? 0) || b.wins - a.wins)
    .map((r, k) => ({ rank: k + 1, ...r }));
  return { eventKey: SAMPLE_EVENT, name: 'Sample District Event', matches, rankings, streams: [], firstCode: null };
}
