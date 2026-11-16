// Trading card stats for each battery. Every stat is read from the charge
// logs and the matches the battery ran, scaled to a bar of eight, the same
// as a lightbar. A stat with too little data to say anything stays empty.
import { Battery, batteryStats, BatteryStats, StoredSession, testAgeDays } from './health';
import type { MatchRun } from './matchLog';
import { batteryStrength, Strength } from './plan';

export type Tier = 'diamond' | 'gold' | 'silver' | 'bronze';
export type Role = 'ACE' | 'BKP' | 'VET' | 'RKE' | 'STR' | 'RET';

export interface CardStat {
  id: string;
  label: string;
  value: number | null;  // 0 to 1, null when there is not enough data
  text: string;          // the measurement behind it
  about: string;         // what it means
}

export interface BatteryCard {
  battery: Battery;
  strength: Strength;
  stats: BatteryStats;
  overall: number;       // 0 to 99
  tier: Tier;
  role: Role;
  lifetimeAh: number;
  matches: number;
  wins: number;
  stat: CardStat[];
}

export const SEGMENTS = 8;
export const TIER_LABEL: Record<Tier, string> = { diamond: 'Diamond', gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
export const ROLE_LABEL: Record<Role, string> = {
  ACE: 'Ace, one of our three strongest',
  BKP: 'Cart backup',
  VET: 'Veteran, three seasons or more',
  RKE: 'Rookie, no history yet',
  STR: 'Starter',
  RET: 'Retired',
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** 0 at `bad`, 1 at `good`, either way round. */
const scale = (x: number, bad: number, good: number) => clamp01((x - bad) / (good - bad));

/** How many of the eight segments a stat lights. Anything above zero shows at least one. */
export function segments(value: number | null): number {
  if (value === null) return 0;
  return value <= 0 ? 0 : Math.max(1, Math.round(value * SEGMENTS));
}

export function tierOf(overall: number): Tier {
  return overall >= 85 ? 'diamond' : overall >= 72 ? 'gold' : overall >= 55 ? 'silver' : 'bronze';
}

export interface WinLookup {
  (matchKey: string): boolean | null; // true won, false lost or tied, null not known
}

export function cardStats(b: Battery, sessions: StoredSession[], runs: MatchRun[], won: WinLookup, thisYear = new Date().getFullYear()): CardStat[] {
  const stats = batteryStats(b, sessions, thisYear);
  const ss = stats.sessions;
  const last3 = <T,>(xs: T[]) => xs.slice(-3);

  const rests = last3(ss.filter((s) => s.restV > 0).map((s) => s.restV));
  const irs = last3(ss.filter((s) => s.ir && s.ir > 0).map((s) => s.ir!));
  const backs = last3(ss.filter((s) => s.v0 > 0).map((s) => s.v0));
  const toFull = ss.filter((s) => s.full && s.chargeMin >= 5).map((s) => s.chargeMin).slice(-5);
  const charged = ss.filter((s) => s.chargeMin >= 5);
  const mine = runs.filter((r) => r.batt === b.id);
  const known = mine.map((r) => won(r.key)).filter((w): w is boolean => w !== null);
  const age = b.year ? Math.max(0, thisYear - b.year) : null;

  const test = stats.lastTest && stats.lastTest.ah !== null && testAgeDays(stats.lastTest) <= 365 ? stats.lastTest : null;
  const restV = rests.length ? mean(rests) : null;
  const ir = irs.length ? mean(irs) : null;
  const back = backs.length ? mean(backs) : null;
  const full = toFull.length ? mean(toFull) : null;

  return [
    test ? {
      id: 'power', label: 'Power',
      value: scale(test.ah!, 12, 17),
      text: `Load tested at ${test.ah} Ah`,
      about: 'Capacity from its latest load test. The real measure, so it is used over resting voltage when there is one.',
    } : {
      id: 'power', label: 'Power',
      value: restV === null ? null : scale(restV, 12.6, 13.3),
      text: restV === null ? 'No resting voltage yet' : `Rests at ${restV.toFixed(2)} V`,
      about: 'Resting voltage an hour after full. Higher holds up better under load. A load test with a capacity replaces it.',
    },
    {
      id: 'punch', label: 'Punch',
      value: ir === null ? null : scale(ir, 30, 8),
      text: ir === null ? 'No resistance reading yet' : `${Math.round(ir)} mΩ`,
      about: 'Internal resistance, read at the start of each charge. Lower delivers more current.',
    },
    {
      id: 'stamina', label: 'Stamina',
      value: back === null ? null : scale(back, 11.4, 12.6),
      text: back === null ? 'Not back from use yet' : `Comes back at ${back.toFixed(2)} V`,
      about: 'Voltage when it returns to the rack. Higher means it had more left.',
    },
    {
      id: 'recharge', label: 'Recharge',
      value: full === null ? null : scale(full, 240, 60),
      text: full === null ? 'Not charged to full yet' : `Full in ${Math.round(full)} min`,
      about: 'Average time on the charger to full. Quicker is ready again sooner.',
    },
    {
      id: 'reliability', label: 'Reliability',
      value: charged.length < 2 ? null : charged.filter((s) => s.full).length / charged.length,
      text: charged.length < 2 ? 'Needs two charges' : `${charged.filter((s) => s.full).length} of ${charged.length} charges reached full`,
      about: 'How often the charger finishes. Misses point to a tired battery or a bad lead.',
    },
    {
      id: 'experience', label: 'Experience',
      value: ss.length ? clamp01(stats.charges / 60) : null,
      text: `${stats.charges} charge${stats.charges === 1 ? '' : 's'}, ${stats.totalAh.toFixed(1)} Ah in`,
      about: 'Charges logged. Fills at 60.',
    },
    {
      id: 'clutch', label: 'Clutch',
      value: known.length ? known.filter(Boolean).length / known.length : null,
      text: known.length ? `Won ${known.filter(Boolean).length} of ${known.length} matches it ran` : 'No matches tied to it yet',
      about: 'Win rate in the matches it powered. Stays empty for a battery that sat out, and never counts against it. For fun: the drive team gets the credit.',
    },
    {
      id: 'youth', label: 'Youth',
      value: age === null ? null : clamp01(1 - age / 4),
      text: age === null ? 'Year not set' : age === 0 ? 'New this season' : `${age} season${age === 1 ? '' : 's'} old`,
      about: 'Seasons in service. Batteries are usually retired after about four.',
    },
  ];
}

/** Cards for every battery in the catalog, strongest first. */
export function buildCards(
  catalog: Battery[],
  sessions: StoredSession[],
  runs: MatchRun[],
  won: WinLookup,
  backups: number[],
  thisYear = new Date().getFullYear(),
): BatteryCard[] {
  const base = catalog.map((battery) => {
    const strength = batteryStrength(battery, sessions, thisYear);
    const stats = batteryStats(battery, sessions, thisYear);
    const mine = runs.filter((r) => r.batt === battery.id);
    const overall = Math.min(99, strength.score);
    return {
      battery, strength, stats, overall,
      tier: tierOf(overall),
      role: 'STR' as Role,
      lifetimeAh: stats.totalAh,
      matches: mine.length,
      wins: mine.filter((r) => won(r.key) === true).length,
      stat: cardStats(battery, sessions, runs, won, thisYear),
    };
  });

  const active = base.filter((c) => !c.battery.retired && c.stats.level !== 'new' && !backups.includes(c.battery.id)).sort((a, b) => b.overall - a.overall);
  const aces = new Set(active.slice(0, 3).map((c) => c.battery.id));
  for (const c of base) {
    const age = c.battery.year ? thisYear - c.battery.year : 0;
    c.role = c.battery.retired ? 'RET'
      : backups.includes(c.battery.id) ? 'BKP'
      : c.stats.level === 'new' ? 'RKE'
      : aces.has(c.battery.id) ? 'ACE'
      : age >= 3 ? 'VET'
      : 'STR';
  }
  return base.sort((a, b) => Number(a.battery.retired) - Number(b.battery.retired) || b.overall - a.overall || a.battery.id - b.battery.id);
}
