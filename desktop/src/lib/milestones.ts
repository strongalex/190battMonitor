// Little moments worth a cheer: charge counts, lifetime charge, first match,
// first win, a new tier. Each one is shown once, ever. Nothing here needs a
// battery to have run a match; those milestones simply wait until it does.
import { BatteryCard, Tier, TIER_LABEL } from './cards';

export interface Milestone {
  id: string;   // unique and stable, so it is only celebrated once
  batt: number;
  kind: 'charges' | 'ah' | 'match' | 'win' | 'tier';
  title: string;
  detail: string;
}

const CHARGES = [10, 25, 50, 100, 200];
const AH = [100, 250, 500, 1000];
const TIER_ORDER: Tier[] = ['bronze', 'silver', 'gold', 'diamond'];

export function milestonesFor(card: BatteryCard): Milestone[] {
  const b = card.battery;
  const out: Milestone[] = [];
  for (const n of CHARGES) {
    if (card.stats.charges >= n) out.push({ id: `charges${n}:${b.id}`, batt: b.id, kind: 'charges', title: `${n} charges`, detail: `${b.name} has been through the rack ${n} times.` });
  }
  for (const n of AH) {
    if (card.lifetimeAh >= n) out.push({ id: `ah${n}:${b.id}`, batt: b.id, kind: 'ah', title: `${n} Ah`, detail: `${b.name} has taken in ${n} amp hours of charge.` });
  }
  if (card.matches >= 1) out.push({ id: `match:${b.id}`, batt: b.id, kind: 'match', title: 'First match', detail: `${b.name} powered a match.` });
  if (card.wins >= 1) out.push({ id: `win:${b.id}`, batt: b.id, kind: 'win', title: 'First win', detail: `${b.name} powered a win.` });
  // a tier counts once there is history to rate; reaching gold also means silver and bronze were passed
  if (card.stats.level !== 'new' && !b.retired) {
    for (const t of TIER_ORDER.slice(1, TIER_ORDER.indexOf(card.tier) + 1)) {
      out.push({ id: `tier-${t}:${b.id}`, batt: b.id, kind: 'tier', title: `Reached ${TIER_LABEL[t]}`, detail: `${b.name} is rated ${card.overall}, ${TIER_LABEL[t]} tier.` });
    }
  }
  return out;
}

export function allMilestones(cards: BatteryCard[]): Milestone[] {
  return cards.flatMap(milestonesFor);
}

/**
 * Which milestones are new since last time. The first time it runs nothing
 * is new: everything already earned is just recorded, so opening the app
 * with a season of history does not set off a flood.
 */
export function newMilestones(all: Milestone[], seen: string[] | null): { fresh: Milestone[]; seen: string[] } {
  const ids = all.map((m) => m.id);
  if (seen === null) return { fresh: [], seen: ids };
  const had = new Set(seen);
  const fresh = all.filter((m) => !had.has(m.id));
  // only the best of a kind per battery, so 25 and 50 charges on the same day show as 50
  const best = new Map<string, Milestone>();
  for (const m of fresh) best.set(`${m.kind}:${m.batt}`, m);
  return { fresh: [...best.values()], seen: [...new Set([...seen, ...ids])] };
}
