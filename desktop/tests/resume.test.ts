import { describe, expect, it } from 'vitest';
import { buildEventInfo, STALE_MS } from '../src/lib/eventInfo';
import { sampleEvent } from '../src/lib/match13';
import { pickRememberedPort } from '../src/lib/pit';
import { buildPlan, DEFAULT_SETTINGS } from '../src/lib/plan';
import { eventFor, planStore } from '../src/lib/planStore';
import { save } from '../src/lib/storage';
import { sampleTba } from '../src/lib/tba';

const port = (vendor?: number, product?: number) => ({ getInfo: () => ({ usbVendorId: vendor, usbProductId: product }) });

describe('reconnecting to the monitor', () => {
  it('picks the remembered USB adapter, or the only one, and never guesses', () => {
    const com1 = port();                 // built-in serial port, no USB ids
    const ch340 = port(0x1a86, 0x7523);  // the Nano clone
    const ftdi = port(0x0403, 0x6001);
    expect(pickRememberedPort([com1, ch340], null)).toBe(ch340);
    expect(pickRememberedPort([com1, ch340, ftdi], { vendor: 0x1a86, product: 0x7523 })).toBe(ch340);
    expect(pickRememberedPort([com1, ch340, ftdi], null)).toBeUndefined();
    expect(pickRememberedPort([com1], null)).toBeUndefined();
    expect(pickRememberedPort([com1, ftdi], { vendor: 0x1a86, product: 0x7523 })).toBe(ftdi); // only USB one left
  });
});

describe('working offline', () => {
  it('takes matches long past their time as played when the data is stale', () => {
    const now = Date.now();
    const tba = sampleTba(now - 40 * 60000); // fetched 40 minutes ago
    const fresh = buildEventInfo(190, sampleEvent(), tba, 7, now, 0);
    const stale = buildEventInfo(190, sampleEvent(), tba, 7, now, 40 * 60000)!;
    expect(fresh!.next?.label).toBe('Qual 27'); // fresh data is trusted as it is
    expect(stale.stale).toBe(true);
    // qual 27 and 33 were due 36 and 6+ minutes ago; 33 is within the grace, so it is next
    expect(stale.ours.find((m) => m.label === 'Qual 27')).toMatchObject({ played: true, assumed: true });
    expect(stale.next?.label).toBe('Qual 33');
    expect(STALE_MS).toBe(5 * 60000);
  });

  it('picks the event back up from saved data after a restart with no internet', async () => {
    const lastOk = Date.now() - 20 * 60000;
    planStore.update({ eventKey: '2026demo', team: 190 });
    save('pit190.eventCache', { eventKey: '2026demo', data: sampleEvent(), tba: sampleTba(lastOk), lastOk });
    await planStore.resume(); // no desktop shell here, so no keys and no network
    expect(planStore.state.data?.eventKey).toBe('2026demo');
    expect(planStore.state.offline).toBe(true);
    const info = eventFor(planStore.state)!;
    expect(info.stale).toBe(true);
    expect(info.next?.label).toBe('Qual 33');
  });
});

describe('cart backups', () => {
  it('stay out of the plan', () => {
    const catalog = [1, 2, 3, 4].map((id) => ({ id, name: `B${id}`, year: 2026, notes: '', retired: false, created: '' }));
    const plan = buildPlan(sampleEvent(), { ...DEFAULT_SETTINGS, backups: [1, 2] }, catalog, [], null);
    const used = new Set([...plan.picks.values()].map((p) => p.battery));
    expect(used.has(1) || used.has(2)).toBe(false);
    expect(plan.backups.map((b) => b.id)).toEqual([1, 2]);
  });
});
