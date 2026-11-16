// Each battery reads a fairly steady resistance at the start of a charge.
// When a bay reads far from what its assigned battery usually does, the
// battery in it may not be the one the app thinks it is.
import { Battery, StoredSession } from './health';

export interface Fingerprint {
  median: number; // milliohms
  n: number;
}

export interface Mismatch {
  bay: number;
  battery: Battery;       // the battery the bay is set to
  ir: number;             // what the bay read this time
  expected: number;       // what that battery usually reads
  likely: Battery | null; // a battery out of the rack that fits the reading better
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A battery's usual reading, from its last six. Needs three to say anything. */
export function fingerprint(batt: number, sessions: StoredSession[]): Fingerprint | null {
  const irs = sessions.filter((s) => s.batt === batt && s.ir && s.ir > 0).map((s) => s.ir!).slice(-6);
  return irs.length >= 3 ? { median: median(irs), n: irs.length } : null;
}

/** Far enough off to ask: 8 milliohms and 40 percent both. Readings at charge start are rough. */
export function farOff(ir: number, expected: number): boolean {
  const off = Math.abs(ir - expected);
  return off >= 8 && off >= expected * 0.4;
}

/**
 * Bays whose reading does not fit the battery set to them. `sessions` should
 * be in time order, as the app keeps them.
 */
export function findMismatches(
  bays: { bay: number; batt: number; ir: number }[],
  catalog: Battery[],
  sessions: StoredSession[],
): Mismatch[] {
  const inRack = new Set(bays.map((b) => b.batt).filter(Boolean));
  const out: Mismatch[] = [];
  for (const b of bays) {
    if (!b.batt || !b.ir) continue;
    const battery = catalog.find((x) => x.id === b.batt);
    const fp = fingerprint(b.batt, sessions);
    if (!battery || !fp || !farOff(b.ir, fp.median)) continue;
    // the closest fit among batteries not already in a bay
    let likely: Battery | null = null;
    let best = Infinity;
    for (const other of catalog) {
      if (other.retired || inRack.has(other.id)) continue;
      const f = fingerprint(other.id, sessions);
      if (!f) continue;
      const off = Math.abs(b.ir - f.median);
      if (off <= Math.max(4, f.median * 0.2) && off < best) {
        best = off;
        likely = other;
      }
    }
    out.push({ bay: b.bay, battery, ir: b.ir, expected: Math.round(fp.median), likely });
  }
  return out;
}

/** The rack's bays as the check needs them: battery set, and this stay's reading. */
export function rackMismatches(state: { bays: ({ state: string; ir: number } | null)[]; ids: number[]; catalog: Battery[]; sessions: StoredSession[] }): Mismatch[] {
  const bays = state.bays.map((v, k) => ({
    bay: k + 1,
    batt: state.ids[k] ?? 0,
    ir: v && v.state !== 'EMPTY' && v.state !== 'FAULT' ? v.ir : 0,
  }));
  return findMismatches(bays, state.catalog, state.sessions);
}

/** Identifies one warning, so "that is right" quiets it until something changes. */
export const mismatchKey = (m: Mismatch) => `${m.bay}:${m.battery.id}:${m.ir}`;
