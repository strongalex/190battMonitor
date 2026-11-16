import { describe, expect, it } from 'vitest';
import { pit } from '../src/lib/pit';
import { planFor, planStore } from '../src/lib/planStore';

const bays = () => pit.state.order.items.map((i) => i.bay).join(',');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Match Order modes', () => {
  it('starts in list mode, where the planner never touches the rack', async () => {
    expect(planStore.state.mode).toBe('list');
    await pit.connectDemo();
    await wait(300);
    const handMade = bays();
    expect(handMade).toBe('8,3,1,2,4,7,9'); // the demo rack's own order

    // a plan is loaded and "keep the rack in step" is on, but the mode is list
    await planStore.openSample();
    planStore.update({ follow: true });
    await planStore.putOnRack();
    await wait(300);
    expect(bays()).toBe(handMade);

    // switching to the plan hands the rack to the planner
    planStore.setMode('plan');
    await wait(1500);
    const plan = planFor(planStore.state, pit.state)!;
    expect(plan.rack.length).toBeGreaterThan(0);
    expect(bays()).toBe(plan.rack.map((i) => i.bay).join(','));
    expect(pit.state.order.flags & 1).toBe(1);

    // and back to the list: the rack keeps that order, and the planner lets go
    planStore.setMode('list');
    await pit.setOrder([{ bay: 2, used: false }]);
    planStore.update({ cycleMin: 9 }); // a plan change that would normally resend
    await wait(300);
    expect(bays()).toBe('2');
    // the cart backups picked in the app go to the rack
    const ids = pit.state.ids.filter((x) => x > 0).slice(0, 2);
    planStore.update({ backups: ids });
    await wait(500);
    expect(pit.state.backups).toEqual(ids);
    planStore.update({ backups: [] });
    await wait(500);
    expect(pit.state.backups).toEqual([0, 0]);

    planStore.closeSample();
    await pit.disconnect();
  }, 20000);
});
