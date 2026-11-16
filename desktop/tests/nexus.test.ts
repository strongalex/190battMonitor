import { describe, expect, it } from 'vitest';
import { buildEventInfo } from '../src/lib/eventInfo';
import { M13Bridge } from '../src/lib/match13';
import { activeBreak, eventNotStarted, fetchNexus, fieldState, keyForLabel, nextFor, queueTimeOf, readNexus, sampleNexus } from '../src/lib/nexus';

const T = 1_800_000_000_000;
const match = (label: string, status: string, times: Record<string, number> = {}, red = ['1', '2', '3'], blue = ['4', '5', '6'], breakAfter?: string) =>
  ({ label, status, redTeams: red, blueTeams: blue, times, breakAfter });

describe('reading the Nexus feed', () => {
  it('reads matches, team numbers, announcements and parts requests, dropping junk', () => {
    const n = readNexus({
      dataAsOfTime: T,
      nowQueuing: 'Qualification 3',
      matches: [match('Qualification 1', 'On field'), { label: 7 }, match('Qualification 2', 'On deck', { estimatedQueueTime: T - 5 })],
      announcements: [{ id: 'a', announcement: 'Lunch at noon', postedTime: T }, { id: 'b' }],
      partsRequests: [{ id: 'p', parts: 'two 10-32 nuts', requestedByTeam: '190', postedTime: T }],
    }, '2026mabos');
    expect(n.matches.map((m) => m.label)).toEqual(['Qualification 1', 'Qualification 2']);
    expect(n.matches[0].redTeams).toEqual([1, 2, 3]);
    expect(n.announcements).toEqual([{ id: 'a', text: 'Lunch at noon', team: null, postedTime: T }]);
    expect(n.partsRequests[0]).toMatchObject({ text: 'two 10-32 nuts', team: 190 });
    expect(() => readNexus({ nope: 1 }, 'x')).toThrow();
  });

  it('takes the last "On field" as the live one, and nothing as live with nothing queuing', () => {
    const live = readNexus({ dataAsOfTime: T, nowQueuing: 'Qualification 5', matches: [
      match('Qualification 1', 'On field'), match('Qualification 2', 'On field'), match('Qualification 3', 'On field'),
      match('Qualification 4', 'On deck'), match('Qualification 5', 'Now queuing'),
    ] }, 'e');
    expect(fieldState(live).onField?.label).toBe('Qualification 3');
    expect(fieldState(live).onDeck?.label).toBe('Qualification 4');
    const paused = { ...live, nowQueuing: null };
    expect(fieldState(paused)).toEqual({ onField: null, onDeck: null });
  });

  it('names a break, and knows an event that has not started', () => {
    const onBreak = readNexus({ dataAsOfTime: T, matches: [match('Qualification 1', 'On field'), match('Qualification 2', 'On field', {}, undefined, undefined, 'Lunch'), match('Qualification 3', 'Queuing soon')] }, 'e');
    expect(activeBreak(onBreak)).toBe('Lunch');
    expect(eventNotStarted(onBreak)).toBe(false);
    const morning = readNexus({ dataAsOfTime: T, matches: [match('Practice 1', 'Queuing soon')] }, 'e');
    expect(eventNotStarted(morning)).toBe(true);
    expect(activeBreak(morning)).toBeNull();
  });

  it('treats a queue time clamped to the feed clock as "expected soon", not a time', () => {
    const m = match('Qualification 9', 'Queuing soon', { estimatedQueueTime: T });
    const paused = readNexus({ dataAsOfTime: T, matches: [m] }, 'e');
    expect(queueTimeOf(paused, paused.matches[0])).toBeNull();
    const ahead = readNexus({ dataAsOfTime: T, matches: [match('Qualification 9', 'Queuing soon', { estimatedQueueTime: T + 600000 })] }, 'e');
    expect(queueTimeOf(ahead, ahead.matches[0])).toBe(T + 600000);
    const running = readNexus({ dataAsOfTime: T, nowQueuing: 'Qualification 8', matches: [m] }, 'e');
    expect(queueTimeOf(running, running.matches[0])).toBe(T); // while queuing, times are trusted
  });

  it('finds our next match, skipping played, on-field and practice matches', () => {
    const n = readNexus({ dataAsOfTime: T, nowQueuing: 'Qualification 4', matches: [
      match('Practice 2', 'Queuing soon', {}, ['190', '2', '3']),
      match('Qualification 1', 'On field', {}, ['190', '2', '3']),
      match('Qualification 3', 'On field', {}, ['190', '2', '3']),
      match('Qualification 7', 'Queuing soon', {}, ['4', '5', '6'], ['190', '8', '9']),
    ] }, 'e');
    expect(nextFor(n, 190)?.label).toBe('Qualification 7');
    expect(nextFor(n, 190, true)?.label).toBe('Practice 2');
  });

  it('maps match names to The Blue Alliance keys', () => {
    expect(keyForLabel('Qualification 12', '2026mabos')).toBe('2026mabos_qm12');
    expect(keyForLabel('Playoff 5', '2026mabos')).toBe('2026mabos_sf5m1');
    expect(keyForLabel('Final 2', '2026mabos')).toBe('2026mabos_f1m2');
    expect(keyForLabel('Practice 3', '2026mabos')).toBeNull();
  });

  it('falls back to FIRST\'s event code when Nexus files the event under it', async () => {
    const asked: string[] = [];
    const bridge = { get: async (r: string) => { asked.push(r); return r.endsWith('2026mawor2') ? { status: 200, body: { dataAsOfTime: T, matches: [] } } : { status: 404, body: null }; } } as unknown as M13Bridge;
    const n = await fetchNexus(bridge, '2026bc2', 'MAWOR2');
    expect(n.eventKey).toBe('2026mawor2');
    expect(asked).toEqual(['/api/v1/event/2026bc2', '/api/v1/event/2026mawor2']);
    await expect(fetchNexus(bridge, '2026bc2', null)).rejects.toThrow(/nothing for that event/);
  });
});

describe('the event view with Nexus', () => {
  it('marks everything before the match on the field as played, and fills the strip', () => {
    const now = Date.now();
    const info = buildEventInfo(190, null, null, 7, now, 0, sampleNexus(now))!;
    expect(info.hasQueue).toBe(true);
    expect(info.onField?.label).toBe('Qual 26');
    expect(info.onDeck?.label).toBe('Qual 27');
    expect(info.nowQueuing?.label).toBe('Qual 28');
    expect(info.matches.filter((m) => m.played).length).toBe(25);
    expect(info.next?.label).toBe('Qual 27');
    expect(info.next?.status).toBe('On deck');
    expect(info.next?.queued).toBe(true);
    const q33 = info.ours.find((m) => m.label === 'Qual 33')!;
    expect(q33.queueTime).toBeGreaterThan(now);
    expect(info.partsRequests[0].team).toBe(2775);
  });

  it('does not treat stale queue data as live', () => {
    const now = Date.now();
    const info = buildEventInfo(190, null, null, 7, now, 10 * 60000, sampleNexus(now - 10 * 60000))!;
    expect(info.hasQueue).toBe(false);
    expect(info.onDeck).toBeNull();
  });
});
