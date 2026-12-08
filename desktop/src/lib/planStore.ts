// The event, and what the app does with it. Holds the data from Match13
// (forecasts) and The Blue Alliance (times, results, rankings), refreshed
// while an event is loaded, and runs three things from it:
//   - Match plan mode: the rack's match order follows the plan. Only in that
//     mode; List mode leaves the order to people.
//   - The match alert: the rack points at the battery for our next match.
//   - The win celebration.
import { useSyncExternalStore } from 'react';
import { buildEventInfo, EventInfo, minutesUntil } from './eventInfo';
import { fetchEventMatches, fetchTeamEvents, M13Bridge, M13EventMatches, M13Reply, SAMPLE_EVENT, sampleBridge } from './match13';
import { linkRuns, MatchRun, PlayedMatch } from './matchLog';
import { buildPlan, DEFAULT_SETTINGS, LiveRack, Plan, PlanSettings } from './plan';
import { pit, PitState } from './pit';
import { FLAG_ORDER } from './protocol';
import { load, save } from './storage';
import { fetchTbaEvent, fetchTbaTeamEvents, sampleTba, TbaEvent } from './tba';
import { fetchNexus, NexusEvent, sampleNexus } from './nexus';

export type OrderMode = 'list' | 'plan';

/** When each service last answered with data, ms. */
export interface ServiceTimes {
  match13: number | null;
  tba: number | null;
  nexus: number | null;
}
const NO_TIMES: ServiceTimes = { match13: null, tba: null, nexus: null };

export interface PlanState {
  mode: OrderMode;              // 'list' is the plain hand-built order, the default
  settings: PlanSettings;
  keySaved: boolean | null;     // Match13 key; null until the desktop shell has answered
  tbaKeySaved: boolean | null;
  nexusKeySaved: boolean | null;
  busy: boolean;
  error: string | null;
  data: M13EventMatches | null; // Match13
  tba: TbaEvent | null;
  nexus: NexusEvent | null;     // live queuing
  nexusAt: number | null;       // when the queue was last fetched
  okAt: ServiceTimes;
  loadedAt: number | null;
  sample: boolean;              // showing the made-up event
  events: string[];             // the team's events this season
  remaining: string | null;     // Match13 requests left, per minute
  seenPlayed: Record<string, number>; // match key → when the app first saw it played
  lastOk: number | null;        // last time fresh data arrived
  offline: boolean;             // the last refresh failed; working from saved data
}

/** What is saved so an event picks up again after a restart, with or without internet. */
interface EventCache {
  eventKey: string;
  data: M13EventMatches | null;
  tba: TbaEvent | null;
  nexus?: NexusEvent | null;
  lastOk: number;
}

const TICK_MS = 15 * 1000;  // also how often the Nexus queue refreshes, as PitFUSION does
const REFRESH_EVERY = 4;     // ticks: forecasts, times and results refresh once a minute
const WIN_WINDOW_MS = 20 * 60000; // only celebrate a win this fresh

export function liveRack(state: PitState): LiveRack | null {
  return state.conn === 'on' ? { ids: state.ids, bays: state.bays } : null;
}

export function eventFor(plan: PlanState, now = Date.now()): EventInfo | null {
  const age = plan.lastOk && !plan.sample ? now - Math.max(plan.lastOk, plan.nexusAt ?? 0) : 0;
  return buildEventInfo(plan.settings.team, plan.data, plan.tba, plan.settings.cycleMin, now, age, plan.nexus);
}

export function planFor(plan: PlanState, state: PitState, now = Date.now()): Plan | null {
  if (!plan.data) return null;
  const info = eventFor(plan, now);
  const real = info?.hasTimes ? minutesUntil(info, now) : undefined;
  const played = info ? new Set(info.ours.filter((m) => m.played).map((m) => m.key)) : undefined;
  return buildPlan(plan.data, plan.settings, state.catalog, state.sessions, liveRack(state), real, played);
}

/** Matches we played, and which battery ran each. */
export function runsFor(plan: PlanState, state: PitState): MatchRun[] {
  const info = eventFor(plan);
  if (!info) return [];
  const played: PlayedMatch[] = info.ours
    .filter((m) => m.played)
    .map((m) => ({ key: m.key, label: m.label, at: m.actualTime ?? plan.seenPlayed[m.key] ?? 0 }))
    .filter((m) => m.at > 0);
  const p = planFor(plan, state);
  const live = state.bays.filter((b) => b && b.batt).map((b) => ({ batt: b!.batt, ah: b!.ah, v0: b!.v0, ir: b!.ir, state: b!.state }));
  return linkRuns(played, state.pulls, state.sessions, live, (k) => p?.picks.get(k)?.battery ?? null);
}

class PlanStore {
  state: PlanState = {
    mode: load<OrderMode>('pit190.orderMode', 'list') === 'plan' ? 'plan' : 'list',
    settings: { ...DEFAULT_SETTINGS, ...load<Partial<PlanSettings>>('pit190.plan', {}) },
    keySaved: null,
    tbaKeySaved: null,
    nexusKeySaved: null,
    busy: false,
    error: null,
    data: null,
    tba: null,
    nexus: null,
    nexusAt: null,
    okAt: NO_TIMES,
    loadedAt: null,
    sample: false,
    events: [],
    remaining: null,
    seenPlayed: load<Record<string, number>>('pit190.seenPlayed', {}),
    lastOk: null,
    offline: false,
  };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticks = 0;
  private alerted: Record<string, number> = load<Record<string, number>>('pit190.alerted', {}); // match key → bay
  private celebrated = new Set<string>(load<string[]>('pit190.celebrated', []));

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  private set(patch: Partial<PlanState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  // ---------- the data services ----------
  private bridge(svc: 'match13' | 'tba' | 'nexus'): M13Bridge | null {
    if (this.state.sample) return svc === 'match13' ? sampleBridge : null;
    const real = typeof window !== 'undefined' ? window.pitShell?.[svc] : undefined;
    if (!real) return null;
    if (svc !== 'match13') return real;
    return {
      ...real,
      get: async (route: string): Promise<M13Reply> => {
        const r = await real.get(route);
        if (r.remaining) this.set({ remaining: r.remaining.split(',')[0].trim() });
        return r;
      },
    };
  }

  get canCallMatch13(): boolean {
    return typeof window !== 'undefined' && !!window.pitShell?.match13;
  }

  async checkKey() {
    const shell = typeof window !== 'undefined' ? window.pitShell : undefined;
    this.set({
      keySaved: shell?.match13 ? await shell.match13.hasKey() : false,
      tbaKeySaved: shell?.tba ? await shell.tba.hasKey() : false,
      nexusKeySaved: shell?.nexus ? await shell.nexus.hasKey() : false,
    });
  }

  async saveKey(key: string, svc: 'match13' | 'tba' | 'nexus' = 'match13'): Promise<boolean> {
    const real = window.pitShell?.[svc];
    if (!real) return false;
    const ok = await real.setKey(key);
    const which = svc === 'match13' ? 'keySaved' : svc === 'tba' ? 'tbaKeySaved' : 'nexusKeySaved';
    const bad = {
      match13: 'That does not look like a Match13 key. Keys start with m13_live_.',
      tba: 'That does not look like a Blue Alliance read key. It is a long string of letters and numbers.',
      nexus: 'That does not look like a Nexus API key.',
    };
    this.set({ [which]: ok || this.state[which], error: ok ? null : bad[svc] });
    return ok;
  }

  async removeKey(svc: 'match13' | 'tba' | 'nexus' = 'match13') {
    await window.pitShell?.[svc]?.clearKey();
    this.set(svc === 'match13' ? { keySaved: false } : svc === 'tba' ? { tbaKeySaved: false, tba: null } : { nexusKeySaved: false, nexus: null, nexusAt: null });
  }

  // ---------- settings ----------
  /** List mode leaves the rack's order alone; plan mode lets the planner run it. */
  setMode(mode: OrderMode) {
    save('pit190.orderMode', mode);
    this.set({ mode });
    if (mode === 'plan') void this.follow();
  }

  update(patch: Partial<PlanSettings>) {
    const settings = { ...this.state.settings, ...patch };
    if (!this.state.sample) save('pit190.plan', settings);
    this.set({ settings });
    if (patch.backups) void this.syncBackups();
    void this.follow();
  }

  /** The monitor lights the cart backups and keeps them out of the order, so it has to know them. */
  async syncBackups() {
    if (pit.state.conn !== 'on') return;
    const want = [this.state.settings.backups[0] ?? 0, this.state.settings.backups[1] ?? 0];
    const have = pit.state.backups;
    if (have[0] !== want[0] || have[1] !== want[1]) await pit.setBackups(want);
  }

  setLock(matchKey: string, battery: number | null) {
    const locks = { ...this.state.settings.locks };
    if (battery) locks[matchKey] = battery;
    else delete locks[matchKey];
    this.update({ locks });
  }

  toggleExcluded(id: number) {
    const ex = this.state.settings.excluded;
    this.update({ excluded: ex.includes(id) ? ex.filter((x) => x !== id) : [...ex, id] });
  }

  // ---------- loading ----------
  /** Load an event from whichever services have keys. */
  async load(eventKey = this.state.settings.eventKey, quiet = false) {
    const m13 = this.bridge('match13');
    const tba = this.bridge('tba');
    const key = eventKey.trim().toLowerCase();
    if (!m13 && !tba && !this.bridge('nexus') && !this.state.sample) return;
    if (!quiet) this.set({ busy: true, error: null });
    const useM13 = m13 && (this.state.sample || this.state.keySaved);
    const useTba = this.state.sample || (tba && this.state.tbaKeySaved);
    const [a, b] = await Promise.allSettled([
      useM13 ? fetchEventMatches(m13!, key) : Promise.resolve(null),
      this.state.sample ? Promise.resolve(sampleTba()) : useTba ? fetchTbaEvent(tba!, key) : Promise.resolve(null),
    ]);
    const data = a.status === 'fulfilled' ? a.value : null;
    const tbaData = b.status === 'fulfilled' ? b.value : null;
    // Nexus after The Blue Alliance, which knows FIRST's code if Nexus files the event under it
    const [c] = await Promise.allSettled([this.fetchQueue(key, tbaData?.firstCode ?? this.state.tba?.firstCode ?? null)]);
    const nexusData = c.status === 'fulfilled' ? c.value : null;
    const failures = [a, b, c].filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => (r.reason as Error).message);
    const team = String(this.state.settings.team);
    const inEvent = !!data?.matches.some((m) => m.teams[team]) || !!tbaData?.matches.some((m) => m.red.includes(+team) || m.blue.includes(+team))
      || !!nexusData?.matches.some((m) => m.redTeams.includes(+team) || m.blueTeams.includes(+team));

    if (!data && !tbaData && !nexusData) {
      // no internet: keep working from what we have
      this.set({ busy: false, offline: true, error: quiet ? this.state.error : failures[0] ?? 'Save a Match13, Blue Alliance or Nexus key first.' });
      if (quiet) await this.drive();
      return;
    }
    if (!inEvent && !quiet) {
      this.set({ busy: false, error: `Team ${team} has no matches at ${key} yet.` });
      return;
    }
    if (!this.state.sample && key !== this.state.settings.eventKey) this.update({ eventKey: key, locks: {} });
    const now = Date.now();
    this.set({
      // a quiet refresh that fails keeps what we had
      data: data ?? (quiet ? this.state.data : null),
      tba: tbaData ?? (quiet ? this.state.tba : null),
      nexus: nexusData ?? (quiet ? this.state.nexus : null),
      nexusAt: nexusData ? now : quiet ? this.state.nexusAt : null,
      okAt: { match13: data ? now : this.state.okAt.match13, tba: tbaData ? now : this.state.okAt.tba, nexus: nexusData ? now : this.state.okAt.nexus },
      loadedAt: now,
      lastOk: now,
      offline: failures.length > 0,
      busy: false,
      error: quiet ? this.state.error : failures.length ? failures.join(' ') : null,
    });
    if (!this.state.sample) {
      save('pit190.eventCache', { eventKey: key, data: this.state.data, tba: this.state.tba, nexus: this.state.nexus, lastOk: now } satisfies EventCache);
    }
    this.notePlayed();
    this.start();
    await this.follow();
    await this.drive();
  }

  async findEvents(year = new Date().getFullYear()) {
    const m13 = this.state.keySaved ? this.bridge('match13') : null;
    const tba = this.state.tbaKeySaved ? this.bridge('tba') : null;
    if (!m13 && !tba) return;
    this.set({ busy: true, error: null });
    try {
      const events = m13 ? await fetchTeamEvents(m13, this.state.settings.team, year) : await fetchTbaTeamEvents(tba!, this.state.settings.team, year);
      this.set({ events, busy: false, error: events.length ? null : `No ${year} events for team ${this.state.settings.team} yet.` });
    } catch (err) {
      this.set({ busy: false, error: (err as Error).message });
    }
  }

  /**
   * Pick the event back up after the app starts: the saved data first, so
   * everything works at once even with no internet, then fresh data.
   */
  async resume() {
    await this.checkKey();
    const cache = load<EventCache | null>('pit190.eventCache', null);
    const key = this.state.settings.eventKey;
    if (cache && key && cache.eventKey === key && (cache.data || cache.tba || cache.nexus) && !this.state.data && !this.state.tba) {
      this.set({ data: cache.data, tba: cache.tba, nexus: cache.nexus ?? null, nexusAt: cache.nexus ? cache.lastOk : null, lastOk: cache.lastOk, loadedAt: cache.lastOk, offline: true });
      this.start();
    }
    if (key && (this.state.keySaved || this.state.tbaKeySaved || this.state.nexusKeySaved)) await this.load(key, true);
  }

  /** The live queue from Nexus, when its key is saved (or the sample's). */
  private async fetchQueue(key: string, firstCode: string | null): Promise<NexusEvent | null> {
    if (this.state.sample) return sampleNexus();
    const nexus = this.state.nexusKeySaved ? this.bridge('nexus') : null;
    return nexus ? fetchNexus(nexus, key, firstCode) : null;
  }

  async openSample() {
    this.set({ sample: true, data: null, tba: null, nexus: null, nexusAt: null, okAt: NO_TIMES, events: [] });
    await this.load(SAMPLE_EVENT);
  }

  closeSample() {
    this.set({
      sample: false,
      data: null,
      tba: null,
      nexus: null,
      nexusAt: null,
      okAt: NO_TIMES,
      loadedAt: null,
      lastOk: null,
      offline: false,
      settings: { ...DEFAULT_SETTINGS, ...load<Partial<PlanSettings>>('pit190.plan', {}) },
    });
  }

  /** Remember when each match was first seen played, for when there are no real times. */
  private notePlayed() {
    const info = eventFor(this.state);
    if (!info) return;
    const seen = { ...this.state.seenPlayed };
    let changed = false;
    for (const m of info.ours) {
      if (m.played && !seen[m.key]) {
        seen[m.key] = m.actualTime ?? Date.now();
        changed = true;
      }
    }
    if (!changed) return;
    if (!this.state.sample) save('pit190.seenPlayed', seen);
    this.set({ seenPlayed: seen });
  }

  // ---------- running ----------
  private start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.onTick(), TICK_MS);
  }

  private async onTick() {
    this.ticks++;
    const live = !this.state.sample && (this.state.data || this.state.tba || this.state.nexus);
    if (live && this.ticks % REFRESH_EVERY === 0) {
      await this.load(this.state.settings.eventKey, true);
      return;
    }
    if (live && this.state.nexusKeySaved) {
      // the queue moves faster than anything else, so it refreshes every tick
      try {
        const q = await this.fetchQueue(this.state.nexus?.eventKey ?? this.state.settings.eventKey, this.state.tba?.firstCode ?? null);
        if (q) this.set({ nexus: q, nexusAt: Date.now(), okAt: { ...this.state.okAt, nexus: Date.now() } });
      } catch {
        // keep the last queue; it goes stale and the display says so
      }
    }
    await this.drive();
  }

  /** Send the plan's order to the rack and switch the order lights on. */
  async putOnRack() {
    const plan = planFor(this.state, pit.state);
    if (this.state.mode !== 'plan' || !plan || pit.state.conn !== 'on') return;
    await pit.setOrder(plan.rack);
    if (!(pit.state.order.flags & FLAG_ORDER)) await pit.setOrderLights(true);
  }

  /** With "keep in step" on, send the order again whenever the plan changes it. */
  private async follow() {
    if (this.state.mode !== 'plan' || !this.state.settings.follow || pit.state.conn !== 'on') return;
    const plan = planFor(this.state, pit.state);
    if (!plan) return;
    const now = pit.state.order.items.map((i) => i.bay).join(',');
    if (plan.rack.map((i) => i.bay).join(',') !== now) await this.putOnRack();
  }

  /**
   * The bay holding the battery for a match: the plan's choice in plan mode.
   * In list mode only the next match has one, the rack's next battery;
   * later matches are not known until then.
   */
  bayFor(matchKey: string): number {
    if (this.state.mode === 'plan') {
      const id = planFor(this.state, pit.state)?.picks.get(matchKey)?.battery;
      if (id) return pit.state.ids.indexOf(id) + 1;
    }
    const next = eventFor(this.state)?.next;
    return !next || next.key === matchKey ? pit.state.order.next : 0;
  }

  /** The match alert and the win celebration. */
  async drive(now = Date.now()) {
    if (pit.state.conn !== 'on') return;
    const info = eventFor(this.state, now);
    if (!info) return;
    const s = this.state.settings;

    const next = info.next;
    if (s.alerts && next && this.alerted[next.key] === undefined) {
      // with Nexus: ahead of the queue call, and at once when ours is queuing or on deck
      const due = next.queueTime ?? (next.queueSoon ? now : next.time);
      const live = next.status === 'Now queuing' || next.status === 'On deck';
      const minutes = live ? 0 : due ? (due - now) / 60000 : Infinity;
      const bay = this.bayFor(next.key);
      if (bay && minutes <= s.alertLeadMin && minutes > -10) {
        this.alerted[next.key] = bay;
        if (!this.state.sample) save('pit190.alerted', Object.fromEntries(Object.entries(this.alerted).slice(-100)));
        await pit.alert(bay, Math.min(3600, Math.max(120, (minutes + 10) * 60)));
      }
    }

    if (s.wins) {
      for (const m of info.ours) {
        if (!m.played || m.winner !== m.ours || this.celebrated.has(m.key)) continue;
        this.celebrated.add(m.key);
        if (!this.state.sample) save('pit190.celebrated', [...this.celebrated].slice(-200));
        // a win from earlier in the day, seen on first load, is not news
        if (m.actualTime && now - m.actualTime < WIN_WINDOW_MS) await pit.celebrate();
      }
    }
  }
}

export const planStore = new PlanStore();

// on every connect, make sure the rack has this computer's cart backups
let wasOn = false;
pit.subscribe(() => {
  const on = pit.state.conn === 'on';
  if (on && !wasOn) void planStore.syncBackups();
  wasOn = on;
});

export function usePlan(): PlanState {
  return useSyncExternalStore(planStore.subscribe, planStore.getState);
}
