// The cards as the app sees them right now: catalog, logs, the matches of
// the loaded event and who won them.
import { buildCards, BatteryCard, WinLookup } from './cards';
import type { MatchRun } from './matchLog';
import type { PitState } from './pit';
import { eventFor, PlanState, runsFor } from './planStore';

export function winLookup(plan: PlanState): WinLookup {
  const info = eventFor(plan);
  return (key: string) => {
    const m = info?.matches.find((x) => x.key === key);
    if (!m || !m.played || !m.winner || !m.ours) return null;
    return m.winner === m.ours;
  };
}

export function deckFor(plan: PlanState, state: PitState): { cards: BatteryCard[]; runs: MatchRun[]; won: WinLookup } {
  const runs = runsFor(plan, state);
  const won = winLookup(plan);
  return { cards: buildCards(state.catalog, state.sessions, runs, won, plan.settings.backups), runs, won };
}
