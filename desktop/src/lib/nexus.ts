// Nexus (frc.nexus): live queuing at FRC events, the same feed PitFUSION is
// built on. The rules for reading it follow PitFUSION's notes, learned at
// real events:
//   - A played match stays "On field" forever. Stale ones are always earlier
//     in play order, so the LAST "On field" is the one really on the field.
//   - With nothing queuing (nowQueuing absent) nothing is live: a break, the
//     event not started, a playoff bracket gap, or end of day.
//   - Nexus never publishes an estimate in the past. When one comes due it is
//     replaced with the feed's own clock (dataAsOfTime), which means
//     "expected soon", not a real time.
//   - The Nexus event key can differ from The Blue Alliance's; then it is the
//     year plus FIRST's event code.
import { EVENT_KEY, M13Bridge, M13Error, M13Reply, sampleEvent, SAMPLE_EVENT } from './match13';

export type NexusStatus = 'Queuing soon' | 'Now queuing' | 'On deck' | 'On field' | 'Completed' | string;

export interface NexusTimes {
  estimatedQueueTime?: number;
  estimatedOnDeckTime?: number;
  estimatedOnFieldTime?: number;
  estimatedStartTime?: number;
  actualQueueTime?: number;
  actualOnDeckTime?: number;
  actualOnFieldTime?: number;
}

export interface NexusMatch {
  label: string;                // "Qualification 12", "Playoff 5", "Final 1", "Practice 3"
  status: NexusStatus;
  redTeams: number[];
  blueTeams: number[];
  times: NexusTimes;
  breakAfter: string | null;    // a scheduled break after this match, by name
}

export interface NexusNote {
  id: string;
  text: string;
  team: number | null;          // parts requests: who needs it
  postedTime: number | null;
}

export interface NexusEvent {
  eventKey: string;             // the key Nexus answered to
  dataAsOfTime: number;
  nowQueuing: string | null;
  matches: NexusMatch[];
  announcements: NexusNote[];
  partsRequests: NexusNote[];
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const team = (x: unknown) => {
  const n = typeof x === 'number' ? x : typeof x === 'string' && /^\d{1,5}$/.test(x) ? parseInt(x, 10) : NaN;
  return Number.isNaN(n) ? null : n;
};

function readNote(raw: unknown, kind: 'announcement' | 'parts'): NexusNote | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  // the field names have varied; take the first that is text, as PitFUSION does
  const textKeys = kind === 'parts' ? ['parts', 'request', 'body', 'text', 'message', 'part', 'item'] : ['announcement', 'body', 'text', 'message', 'content'];
  const text = textKeys.map((k) => o[k]).find((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (!text) return null;
  const id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id) : `${kind}:${text}:${String(o.postedTime ?? '')}`;
  return {
    id,
    text: text.trim(),
    team: kind === 'parts' ? team(o.requestedByTeam ?? o.teamNumber ?? o.team) : null,
    postedTime: num(o.postedTime) ?? num(o.time) ?? null,
  };
}

/** Check the shape before trusting it. Bad matches and notes are dropped. */
export function readNexus(body: unknown, eventKey: string): NexusEvent {
  const b = body as Record<string, unknown>;
  if (!b || typeof b !== 'object' || !Array.isArray(b.matches)) throw new M13Error('Nexus sent something that is not an event.');
  const matches: NexusMatch[] = [];
  for (const raw of b.matches) {
    const m = raw as Record<string, unknown>;
    if (!m || typeof m.label !== 'string' || typeof m.status !== 'string') continue;
    const teams = (x: unknown) => (Array.isArray(x) ? x.map(team).filter((t): t is number => t !== null) : []);
    const t = (m.times ?? {}) as Record<string, unknown>;
    const times: NexusTimes = {};
    for (const k of ['estimatedQueueTime', 'estimatedOnDeckTime', 'estimatedOnFieldTime', 'estimatedStartTime', 'actualQueueTime', 'actualOnDeckTime', 'actualOnFieldTime'] as const) {
      const v = num(t[k]);
      if (v) times[k] = v;
    }
    matches.push({
      label: m.label,
      status: m.status,
      redTeams: teams(m.redTeams),
      blueTeams: teams(m.blueTeams),
      times,
      breakAfter: typeof m.breakAfter === 'string' && m.breakAfter ? m.breakAfter : null,
    });
  }
  const notes = (x: unknown, kind: 'announcement' | 'parts') =>
    (Array.isArray(x) ? x.map((n) => readNote(n, kind)).filter((n): n is NexusNote => !!n) : []);
  return {
    eventKey,
    dataAsOfTime: num(b.dataAsOfTime) ?? Date.now(),
    nowQueuing: typeof b.nowQueuing === 'string' && b.nowQueuing ? b.nowQueuing : null,
    matches,
    announcements: notes(b.announcements, 'announcement'),
    partsRequests: notes(b.partsRequests, 'parts'),
  };
}

function explain(r: M13Reply): string {
  switch (r.status) {
    case 0: return `Could not reach Nexus. ${r.error ?? 'Check the internet connection.'}`;
    case 401:
    case 403: return 'Nexus did not accept the API key. Get one at frc.nexus.';
    case 404: return 'Nexus has nothing for that event.';
    default: return `Nexus answered ${r.status}.`;
  }
}

/**
 * The event's live queue. Tries the event key, then, if Nexus does not know
 * it, the year plus FIRST's event code (The Blue Alliance has it).
 */
export async function fetchNexus(bridge: M13Bridge, eventKey: string, firstCode?: string | null): Promise<NexusEvent> {
  if (!EVENT_KEY.test(eventKey)) throw new M13Error('An event key looks like 2026mabos: the year, then the event code.');
  const r = await bridge.get(`/api/v1/event/${eventKey}`);
  if (r.status === 200) return readNexus(r.body, eventKey);
  if ((r.status === 404 || r.status === 400) && firstCode) {
    const alias = eventKey.slice(0, 4) + firstCode.toLowerCase();
    if (alias !== eventKey && EVENT_KEY.test(alias)) {
      const r2 = await bridge.get(`/api/v1/event/${alias}`);
      if (r2.status === 200) return readNexus(r2.body, alias);
    }
  }
  throw new M13Error(explain(r));
}

// ---------- reading the feed ----------
const PLAYED: ReadonlySet<string> = new Set(['Completed', 'On field']);

/** The match on the field and on deck. Nothing is live while nothing is queuing. */
export function fieldState(n: NexusEvent): { onField: NexusMatch | null; onDeck: NexusMatch | null } {
  if (!n.nowQueuing) return { onField: null, onDeck: null };
  let onField: NexusMatch | null = null;
  for (const m of n.matches) if (m.status === 'On field') onField = m; // the last one is the real one
  return { onField, onDeck: n.matches.find((m) => m.status === 'On deck') ?? null };
}

/** The break play stopped for, by name, or null. */
export function activeBreak(n: NexusEvent): string | null {
  if (n.nowQueuing) return null;
  let last: NexusMatch | null = null;
  for (const m of n.matches) if (m.status === 'On field') last = m;
  return last?.breakAfter ?? null;
}

export function eventNotStarted(n: NexusEvent): boolean {
  return !n.nowQueuing && !n.matches.some((m) => m.status === 'On field');
}

const CLAMP_SLACK_MS = 2000;

/**
 * When a match queues, or null when Nexus has stopped projecting a real time
 * (its estimate was clamped to the feed's own clock: "expected soon").
 */
export function queueTimeOf(n: NexusEvent, m: NexusMatch | null | undefined): number | null {
  const t = m?.times.estimatedQueueTime ?? m?.times.actualQueueTime ?? null;
  if (!t || n.nowQueuing) return t;
  return t - n.dataAsOfTime > CLAMP_SLACK_MS ? t : null;
}

/** Our next match by the feed: the first with our team that is not played or on the field. */
export function nextFor(n: NexusEvent, ourTeam: number, includePractice = false): NexusMatch | null {
  return n.matches.find((m) =>
    (includePractice || !/^practice/i.test(m.label)) &&
    !PLAYED.has(m.status) &&
    (m.redTeams.includes(ourTeam) || m.blueTeams.includes(ourTeam))) ?? null;
}

/** "Qualification 12" → "2026mabos_qm12". Practice matches have no key. */
export function keyForLabel(label: string, eventKey: string): string | null {
  const q = /^(?:qualification|qual)\s+(\d+)$/i.exec(label);
  if (q) return `${eventKey}_qm${q[1]}`;
  const p = /^playoff\s+(\d+)$/i.exec(label);
  if (p) return `${eventKey}_sf${p[1]}m1`;
  const f = /^final\s+(\d+)$/i.exec(label);
  if (f) return `${eventKey}_f1m${f[1]}`;
  return null;
}

// ---------- sample ----------
/** The sample event as Nexus would show it: qual 26 on the field, ours on deck. */
export function sampleNexus(now = Date.now(), team = 190): NexusEvent {
  const ev = sampleEvent(team);
  const min = 60000;
  const matches: NexusMatch[] = [];
  for (const m of ev.matches) {
    const q = /_qm(\d+)$/.exec(m.key);
    if (!q) continue;
    const n = parseInt(q[1], 10);
    const red = Object.entries(m.teams).filter(([, t]) => t.alliance === 'red').map(([k]) => parseInt(k, 10));
    const blue = Object.entries(m.teams).filter(([, t]) => t.alliance === 'blue').map(([k]) => parseInt(k, 10));
    const start = now + ((n - 27) * 7 + 4) * min;
    const status = n <= 26 ? 'On field' : n === 27 ? 'On deck' : n === 28 ? 'Now queuing' : 'Queuing soon';
    const times: NexusTimes = n <= 28
      ? { actualQueueTime: start - 18 * min, estimatedStartTime: start }
      : { estimatedQueueTime: start - 18 * min, estimatedOnDeckTime: start - 11 * min, estimatedOnFieldTime: start - 4 * min, estimatedStartTime: start };
    matches.push({ label: `Qualification ${n}`, status, redTeams: red, blueTeams: blue, times, breakAfter: n === 40 ? 'Lunch' : null });
  }
  return {
    eventKey: SAMPLE_EVENT,
    dataAsOfTime: now,
    nowQueuing: 'Qualification 28',
    matches,
    announcements: [
      { id: 'a1', text: 'Robots on the queue line need bumpers on and batteries in.', team: null, postedTime: now - 25 * min },
      { id: 'a2', text: 'Lunch break after Qualification 40.', team: null, postedTime: now - 70 * min },
    ],
    partsRequests: [{ id: 'p1', text: '#25 chain master links', team: 2775, postedTime: now - 9 * min }],
  };
}
