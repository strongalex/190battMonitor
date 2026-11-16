// A small cheer in the corner when a battery reaches a milestone. Each one
// shows once, ever; click it to see the cards.
import { useEffect, useMemo, useState } from 'react';
import { deckFor } from '../lib/deck';
import { allMilestones, Milestone, newMilestones } from '../lib/milestones';
import { PitState } from '../lib/pit';
import { usePlan } from '../lib/planStore';
import { load, save } from '../lib/storage';

const SHOW_MS = 9000;

export function MilestoneToasts({ state, onOpen }: { state: PitState; onOpen: () => void }) {
  const plan = usePlan();
  const [shown, setShown] = useState<(Milestone & { at: number })[]>([]);
  const ready = state.catalog.length > 0 && state.sessions.length > 0;
  const all = useMemo(() => (ready ? allMilestones(deckFor(plan, state).cards) : null), [ready, state, plan]);
  const ids = all?.map((m) => m.id).join('|') ?? '';

  useEffect(() => {
    if (!all) return;
    // the demo keeps its own list, so trying it never uses up the real ones
    const key = state.demo ? 'pit190.milestones.demo' : 'pit190.milestones';
    const seen = load<string[] | null>(key, null);
    const { fresh, seen: next } = newMilestones(all, seen);
    if (seen === null || fresh.length) save(key, next);
    if (!fresh.length) return;
    const at = Date.now();
    const add = fresh.length > 3
      ? [{ id: `many-${at}`, batt: 0, kind: 'tier' as const, title: `${fresh.length} new milestones`, detail: 'See them on each battery\'s card.', at }]
      : fresh.map((m) => ({ ...m, at }));
    setShown((s) => [...s, ...add].slice(-4));
  }, [ids, state.demo]);

  useEffect(() => {
    if (!shown.length) return;
    const t = setTimeout(() => setShown((s) => s.filter((m) => Date.now() - m.at < SHOW_MS)), 1000);
    return () => clearTimeout(t);
  }, [shown]);

  if (!shown.length) return null;
  return (
    <div className="ms-stack" aria-live="polite">
      {shown.map((m) => (
        <div key={m.id} className="ms-toast" role="status" onClick={() => { onOpen(); setShown((s) => s.filter((x) => x.id !== m.id)); }}>
          <span className="ms-star" aria-hidden="true">★</span>
          <div>
            <div className="ms-title">{m.title}</div>
            <div className="ms-detail">{m.detail}</div>
          </div>
          <button type="button" className="ms-x" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); setShown((s) => s.filter((x) => x.id !== m.id)); }}>✕</button>
        </div>
      ))}
    </div>
  );
}
