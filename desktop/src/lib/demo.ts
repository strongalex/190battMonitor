// Sets the scene for demo mode: a rack mid-competition and a season of
// made-up history, so every screen has something to show.
import { Battery, sessionKey, sortSessions, StoredSession } from './health';
import { SimRack } from './simulator';

const NAMES = ['24-A', '24-B', '24-C', '24-D', '25-A', '25-B', '25-C', '25-D', '26-A', '26-B', '26-C', '26-D', '23-A', '23-B'];

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// small repeatable random numbers so the demo looks the same every time
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export function seedDemo(sim: SimRack, makeLibrary: boolean): { catalog: Battery[]; sessions: StoredSession[] } | null {
  // batteries 1 to 12 sit in bays 1 to 12, 13 and 14 are out of the rack
  for (let bay = 1; bay <= 12; bay++) sim.batt[bay - 1] = bay;

  // each battery reads about what its history says, so the wrong-battery check stays quiet
  sim.bays.forEach((b, k) => (b.irOhm = 0.0165 + (((k + 1) * 7) % 9) * 0.0015));
  sim.bays[11].irOhm = 0.034;
  sim.plug(1, 12.9, 0);
  sim.plug(2, 12.9, 0);
  sim.plug(3, 12.2, 3.2);
  sim.plug(4, 12.9, 0);
  sim.plug(6, 12.1, 3.6);
  sim.plug(7, 12.9, 0);
  sim.plug(8, 12.0, 1.5);
  sim.plug(9, 12.9, 0);
  sim.plug(11, 12.3, 2.4);
  sim.plug(12, 11.9, 3.0);
  sim.bays[11].charger = false; // one bank that is not charging, to show red
  sim.skip(95 * 60);
  sim.plug(5, 12.1, 3.4);
  sim.plug(10, 11.8, 4.2);
  sim.skip(9 * 60);

  // match order across the ready batteries, two already used today
  const order = [8, 3, 1, 2, 4, 7, 9];
  order.forEach((bay, k) => (sim.rank[bay - 1] = k + 1));
  sim.used[7] = true;
  sim.used[2] = true;
  sim.flags = 1;
  sim.skip(2);

  if (!makeLibrary) return null;

  const year = new Date().getFullYear();
  const catalog: Battery[] = NAMES.map((name, k) => ({
    id: k + 1,
    name,
    year: 2000 + parseInt(name.slice(0, 2), 10),
    notes: k === 12 ? 'Practice only' : '',
    retired: false,
    created: new Date(year, 0, 8).toISOString(),
  }));

  const rand = rng(190);
  const sessions: StoredSession[] = [];
  let seq = 0;
  const start = Date.now() - 70 * 86400000;
  for (let n = 0; n < 16; n++) {
    for (const b of catalog) {
      if (rand() < 0.35) continue;
      const end = new Date(start + n * 4.2 * 86400000 + rand() * 30000000);
      // battery 23-A is fading and 24-C gets run hard
      const fading = b.id === 13 ? n * 0.028 : 0;
      const hard = b.id === 3 ? 0.55 : 0;
      const v0 = 12.35 - rand() * 0.35 - hard - fading * 0.6;
      const ah = 2.2 + rand() * 1.6 + hard * 1.8 - fading * 1.5;
      const record = {
        seq: ++seq,
        end: iso(end),
        batt: b.id,
        bay: ((b.id - 1) % 15) + 1,
        full: true,
        ah: Math.round(ah * 1000) / 1000,
        chargeMin: Math.round(ah * 17 + rand() * 12),
        v0: Math.round(v0 * 100) / 100,
        restV: rand() < 0.75 ? Math.round((13.18 - rand() * 0.05 - fading) * 100) / 100 : 0,
        ir: Math.round(16 + ((b.id * 7) % 9) * 1.5 + rand() * 2 + fading * 60),
      };
      sessions.push({ ...record, key: sessionKey(record), source: 'monitor' });
    }
  }
  return { catalog, sessions: sortSessions(sessions) };
}
