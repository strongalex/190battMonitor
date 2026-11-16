import { describe, expect, it } from 'vitest';
import { pit } from '../src/lib/pit';
import { eventFor, planStore } from '../src/lib/planStore';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('match alert and win celebration', () => {
  it('points the rack at the next battery and celebrates a fresh win', async () => {
    await pit.connectDemo();
    await wait(300);
    expect(planStore.state.mode).toBe('list');
    // the sample event has our next match a few minutes out
    await planStore.openSample();
    await wait(300);
    const info = eventFor(planStore.state)!;
    expect(info.next?.label).toBe('Qual 27');
    expect(info.hasTimes).toBe(true);
    expect(info.rankings.length).toBeGreaterThan(30);
    // in List mode the alert goes to the rack's own next battery
    expect(pit.state.alertBay).toBe(pit.state.order.next);
    expect(pit.state.alertBay).toBeGreaterThan(0);
    // and only the next match has a battery; later ones wait for the plan or the day
    expect(planStore.bayFor(info.next!.key)).toBe(pit.state.order.next);
    expect(planStore.bayFor(info.ours.find((m) => !m.played && m.key !== info.next!.key)!.key)).toBe(0);

    // it is sent once per match, not every tick
    const sent = pit.state.log.filter((l) => l.dir === 'out' && l.text.startsWith('M ')).length;
    await planStore.drive();
    expect(pit.state.log.filter((l) => l.dir === 'out' && l.text.startsWith('M ')).length).toBe(sent);

    // our match is played and won just now
    const tba = planStore.state.tba!;
    const key = info.next!.key;
    const m = tba.matches.find((x) => x.key === key)!;
    const ours = m.red.includes(190) ? 'red' : 'blue';
    Object.assign(m, { played: true, redScore: 120, blueScore: 90, winner: ours, actualTime: Date.now() - 60000 });
    if (ours === 'blue') Object.assign(m, { redScore: 90, blueScore: 120 });
    await planStore.drive();
    await wait(300);
    expect(pit.state.log.some((l) => l.text === '# win')).toBe(true);
    // and only once
    const wins = pit.state.log.filter((l) => l.text === '# win').length;
    await planStore.drive();
    expect(pit.state.log.filter((l) => l.text === '# win').length).toBe(wins);

    planStore.closeSample();
    await pit.disconnect();
  }, 20000);
});
