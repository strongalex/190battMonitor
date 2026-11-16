// State for Match Order's match plan mode: its settings, the event data from
// Match13, and keeping the rack's match order in step with the plan.
import { useSyncExternalStore } from 'react';
import { fetchEventMatches, fetchTeamEvents, M13Bridge, M13EventMatches, M13Reply, SAMPLE_EVENT, sampleBridge } from './match13';
import { buildPlan, DEFAULT_SETTINGS, LiveRack, Plan, PlanSettings } from './plan';
import { pit, PitState } from './pit';
import { FLAG_ORDER } from './protocol';
import { load, save } from './storage';

export type OrderMode = 'list' | 'plan';

export interface PlanState {
  mode: OrderMode;              // 'list' is the plain hand-built order, the default
  settings: PlanSettings;
  keySaved: boolean | null;     // null until the desktop shell has answered
  busy: boolean;
  error: string | null;
  data: M13EventMatches | null;
  loadedAt: number | null;
  sample: boolean;              // showing the made-up event
  events: string[];             // the team's events this season
  remaining: string | null;     // Match13 requests left, per minute
}

const REFRESH_MS = 2 * 60 * 1000;

export function liveRack(state: PitState): LiveRack | null {
  return state.conn === 'on' ? { ids: state.ids, bays: state.bays } : null;
}

export function planFor(plan: PlanState, state: PitState): Plan | null {
  return plan.data ? buildPlan(plan.data, plan.settings, state.catalog, state.sessions, liveRack(state)) : null;
}

class PlanStore {
  state: PlanState = {
    mode: load<OrderMode>('pit190.orderMode', 'list') === 'plan' ? 'plan' : 'list',
    settings: { ...DEFAULT_SETTINGS, ...load<Partial<PlanSettings>>('pit190.plan', {}) },
    keySaved: null,
    busy: false,
    error: null,
    data: null,
    loadedAt: null,
    sample: false,
    events: [],
    remaining: null,
  };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  private set(patch: Partial<PlanState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /** The desktop shell's Match13 bridge, counting what is left of the rate limit. */
  private bridge(): M13Bridge | null {
    if (this.state.sample) return sampleBridge;
    const real = typeof window !== 'undefined' ? window.pitShell?.match13 : undefined;
    if (!real) return null;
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
    const real = window.pitShell?.match13;
    this.set({ keySaved: real ? await real.hasKey() : false });
  }

  async saveKey(key: string): Promise<boolean> {
    const real = window.pitShell?.match13;
    if (!real) return false;
    const ok = await real.setKey(key);
    this.set({ keySaved: ok || this.state.keySaved, error: ok ? null : 'That does not look like a Match13 key. Keys start with m13_live_.' });
    return ok;
  }

  async removeKey() {
    await window.pitShell?.match13?.clearKey();
    this.set({ keySaved: false });
  }

  /** List mode leaves the rack's order alone; plan mode lets the planner run it. */
  setMode(mode: OrderMode) {
    save('pit190.orderMode', mode);
    this.set({ mode });
    if (mode === 'list') {
      this.stopRefresh();
    } else if (this.state.data) {
      this.startRefresh();
      void this.follow();
    }
  }

  update(patch: Partial<PlanSettings>) {
    const settings = { ...this.state.settings, ...patch };
    if (!this.state.sample) save('pit190.plan', settings);
    this.set({ settings });
    void this.follow();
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

  async load(eventKey = this.state.settings.eventKey) {
    const bridge = this.bridge();
    if (!bridge) return;
    this.set({ busy: true, error: null });
    try {
      const data = await fetchEventMatches(bridge, eventKey.trim().toLowerCase());
      if (!data.matches.some((m) => m.teams[String(this.state.settings.team)])) {
        throw new Error(`Team ${this.state.settings.team} has no matches at ${data.eventKey} yet.`);
      }
      if (!this.state.sample && data.eventKey !== this.state.settings.eventKey) this.update({ eventKey: data.eventKey, locks: {} });
      this.set({ data, loadedAt: Date.now(), busy: false });
      this.startRefresh();
      await this.follow();
    } catch (err) {
      this.set({ busy: false, error: (err as Error).message });
    }
  }

  async findEvents(year = new Date().getFullYear()) {
    const bridge = this.bridge();
    if (!bridge) return;
    this.set({ busy: true, error: null });
    try {
      const events = await fetchTeamEvents(bridge, this.state.settings.team, year);
      this.set({ events, busy: false, error: events.length ? null : `Match13 has no ${year} events for team ${this.state.settings.team} yet.` });
    } catch (err) {
      this.set({ busy: false, error: (err as Error).message });
    }
  }

  async openSample() {
    this.stopRefresh();
    this.set({ sample: true, data: null, events: [] });
    await this.load(SAMPLE_EVENT);
  }

  closeSample() {
    this.stopRefresh();
    this.set({
      sample: false,
      data: null,
      loadedAt: null,
      settings: { ...DEFAULT_SETTINGS, ...load<Partial<PlanSettings>>('pit190.plan', {}) },
    });
  }

  private startRefresh() {
    if (this.timer || this.state.sample || this.state.mode !== 'plan') return;
    this.timer = setInterval(() => void this.load(), REFRESH_MS);
  }

  private stopRefresh() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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
}

export const planStore = new PlanStore();

export function usePlan(): PlanState {
  return useSyncExternalStore(planStore.subscribe, planStore.getState);
}
