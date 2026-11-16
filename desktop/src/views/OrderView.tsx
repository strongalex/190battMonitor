import { useState } from 'react';
import { barInput, Icon, LedBar, Switch } from '../components/ui';
import { batteryStats } from '../lib/health';
import { describeState } from '../lib/lights';
import { batteryIn, batteryLabel, nextBay, pit, PitState } from '../lib/pit';
import { FLAG_ORDER, FLAG_RECYCLE, FLAG_SKIP, NUM_BAYS, OrderItem } from '../lib/protocol';
import { planStore, usePlan } from '../lib/planStore';
import { PlanView } from './PlanView';
import { BackupsCard } from '../components/EventSetup';

/** Rested, full batteries first, then whatever is closest to done. Suspect batteries go last. Cart backups stay out. */
function suggestOrder(state: PitState): OrderItem[] {
  const backups = planStore.getState().settings.backups;
  const score = (bay: number): number => {
    const v = state.bays[bay - 1]!;
    const b = batteryIn(state, bay);
    const suspect = b && batteryStats(b, state.sessions).level === 'check' ? -10000 : 0;
    if (v.state === 'FULL') return suspect + 1000 + Math.min(v.fullMin, 900);
    if (v.state === 'TAPER' || v.state === 'CHARGING') return suspect + v.pct;
    return suspect - 100;
  };
  return state.bays
    .filter((v) => v && v.state !== 'EMPTY' && v.state !== 'FAULT' && !backups.includes(state.ids[v.bay - 1]))
    .map((v) => v!.bay)
    .sort((a, b) => score(b) - score(a))
    .map((bay) => ({ bay, used: false }));
}

export function OrderView({ state }: { state: PitState }) {
  const { mode } = usePlan();
  return (
    <>
      <div className="view-head">
        <div>
          <h1>Match Order</h1>
          <div className="sub">
            {mode === 'list'
              ? 'Line up the batteries for the day. The rack shows which one to grab.'
              : "Plan from Match13's forecasts: the strongest batteries go to the hardest matches."}
          </div>
        </div>
        <span className="grow" />
        <div className="segmented mode-switch" role="radiogroup" aria-label="How to set the order">
          <button type="button" role="radio" aria-checked={mode === 'list'} className={mode === 'list' ? 'on' : ''} onClick={() => planStore.setMode('list')}>List</button>
          <button type="button" role="radio" aria-checked={mode === 'plan'} className={mode === 'plan' ? 'on' : ''} onClick={() => planStore.setMode('plan')}>Match plan</button>
        </div>
      </div>
      {mode === 'list' ? <OrderList state={state} /> : <PlanView state={state} />}
    </>
  );
}

/** The plain, hand-built order. */
function OrderList({ state }: { state: PitState }) {
  const planState = usePlan();
  const on = state.conn === 'on';
  const items = state.order.items;
  const next = nextBay(state);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const lightsOn = (state.order.flags & FLAG_ORDER) !== 0;
  const recycle = (state.order.flags & FLAG_RECYCLE) !== 0;
  const skip = (state.order.flags & FLAG_SKIP) !== 0;
  const setFlag = (flag: number, value: boolean) => void pit.setFlags(value ? state.order.flags | flag : state.order.flags & ~flag);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const list = [...items];
    const [it] = list.splice(from, 1);
    list.splice(to, 0, it);
    void pit.setOrder(list);
  };

  const inOrder = new Set(items.map((i) => i.bay));
  const available = Array.from({ length: NUM_BAYS }, (_, k) => k + 1).filter((bay) => {
    const v = state.bays[bay - 1];
    return !inOrder.has(bay) && (state.ids[bay - 1] > 0 || (v && v.state !== 'EMPTY' && v.state !== 'FAULT'));
  });

  const status = (item: OrderItem): string => {
    const v = state.bays[item.bay - 1];
    if (item.used) return v && v.state !== 'EMPTY' ? `Used · ${describeState(v.state, v.pct, v.fullMin).label.toLowerCase()}` : 'Used · out of the rack';
    if (!v) return 'Waiting for data';
    if (v.state === 'EMPTY') return 'Out of the rack · counts as used after a minute';
    return describeState(v.state, v.pct, v.fullMin).label;
  };

  return (
    <>
      <div className="row" style={{ marginBottom: 14 }}>
        <button type="button" className="btn" disabled={!on} onClick={() => void pit.setOrder(suggestOrder(state))}>Suggest an order</button>
        <button type="button" className="btn" disabled={!on || !items.some((i) => i.used)} onClick={() => void pit.setOrder(items.map((i) => ({ ...i, used: false })))}>Reset used</button>
        <button type="button" className="btn danger" disabled={!on || !items.length} onClick={() => void pit.setOrder([])}>Clear</button>
      </div>

      <div className="order-layout">
        <div className="card">
          <div className="card-head">
            <h2>Order <small className="muted" style={{ fontWeight: 400 }}>{items.filter((i) => !i.used).length} of {items.length} left</small></h2>
          </div>
          {items.length === 0 ? (
            <div className="empty-note">
              Nothing in the order yet.<br />Add batteries from the list on the right, or let the app suggest an order<br />with the longest-rested full batteries first.
            </div>
          ) : (
            <div className="list">
              {items.map((item, k) => {
                const isNext = !item.used && next === item.bay;
                return (
                  <div key={item.bay} draggable={on}
                    className={`item${item.used ? ' is-used' : ''}${isNext ? ' is-next' : ''}${drag === k ? ' dragging' : ''}${over === k && drag !== null && drag !== k ? ' over' : ''}`}
                    onDragStart={(e) => { setDrag(k); e.dataTransfer.effectAllowed = 'move'; }}
                    onDragOver={(e) => { e.preventDefault(); setOver(k); }}
                    onDragEnd={() => { setDrag(null); setOver(null); }}
                    onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, k); setDrag(null); setOver(null); }}>
                    <span className="grip"><Icon name="grip" /></span>
                    <span className="rank">{k + 1}</span>
                    <LedBar input={barInput(state, item.bay)} small />
                    <div className="who">
                      <div className="name">{batteryLabel(state, item.bay)}</div>
                      <div className="where">Bay {item.bay} · {status(item)}</div>
                    </div>
                    {isNext && <span className="chip next">Use next</span>}
                    {item.used && <span className="chip used">Used</span>}
                    <button type="button" className="btn small" disabled={!on} onClick={() => void pit.setOrder(items.map((i) => (i.bay === item.bay ? { ...i, used: !i.used } : i)))}>
                      {item.used ? 'Not used' : 'Used'}
                    </button>
                    <button type="button" className="btn small icon" disabled={!on || k === 0} aria-label="Move up" onClick={() => move(k, k - 1)}><Icon name="up" size={14} /></button>
                    <button type="button" className="btn small icon" disabled={!on || k === items.length - 1} aria-label="Move down" onClick={() => move(k, k + 1)}><Icon name="down" size={14} /></button>
                    <button type="button" className="btn small icon" disabled={!on} aria-label="Remove from order" onClick={() => void pit.setOrder(items.filter((i) => i.bay !== item.bay))}><Icon name="close" size={14} /></button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card pad" style={{ paddingTop: 6, paddingBottom: 6 }}>
            <div className="switch-row">
              <div className="text">
                <div className="title">Show the order on the rack</div>
                <div className="hint">The top light of each bar becomes the order light.</div>
              </div>
              <Switch label="Show the order on the rack" on={lightsOn} disabled={!on} onChange={(v) => void pit.setOrderLights(v)} />
            </div>
            <div className="switch-row">
              <div className="text">
                <div className="title">Skip batteries that are not full yet</div>
                <div className="hint">{skip
                  ? 'The light goes to the first full battery in the order. If none are full, it goes to the first one in the rack.'
                  : 'The light follows the order exactly, even when that battery is still charging.'}</div>
              </div>
              <Switch label="Skip batteries that are not full yet" on={skip} disabled={!on} onChange={(v) => setFlag(FLAG_SKIP, v)} />
            </div>
            <div className="switch-row">
              <div className="text">
                <div className="title">Reuse batteries once they are full again</div>
                <div className="hint">A used battery goes to the back of the line when it finishes charging.</div>
              </div>
              <Switch label="Reuse batteries once they are full again" on={recycle} disabled={!on} onChange={(v) => setFlag(FLAG_RECYCLE, v)} />
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h2>Not in the order</h2></div>
            {available.length === 0 ? (
              <div className="empty-note">Every battery in the rack is in the order.</div>
            ) : (
              <div className="list">
                {available.map((bay) => {
                  const v = state.bays[bay - 1];
                  return (
                    <div key={bay} className="item">
                      <LedBar input={barInput(state, bay)} small />
                      <div className="who">
                        <div className="name">{batteryLabel(state, bay)}</div>
                        <div className="where">Bay {bay} · {describeState(v?.state ?? null, v?.pct ?? 0, v?.fullMin ?? 0).label}</div>
                      </div>
                      <button type="button" className="btn small" disabled={!on} onClick={() => void pit.setOrder([...items, { bay, used: false }])}><Icon name="plus" size={13} />Add</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <BackupsCard plan={planState} state={state} />

          <div className="card pad">
            <h2>What the top light means</h2>
            <div className="legend">
              <LedBar small input={{ state: 'FULL', pct: 100, q: 'N', orderOn: true, mark: 0, identify: false }} />
              <div><div className="t">Light blue: use this one next</div><div className="d">It moves on by itself as soon as the battery is pulled.</div></div>
              <LedBar small input={{ state: 'CHARGING', pct: 40, q: 'U', orderOn: true, mark: 0, identify: false }} />
              <div><div className="t">Purple: already used</div><div className="d">A battery counts as used once it has been out for a minute, so reseating one does not count. Stays on while it recharges.</div></div>
              <LedBar small input={{ state: 'FULL', pct: 100, q: '-', orderOn: true, mark: 0, identify: false, backup: true }} />
              <div><div className="t">Steady white: a cart backup</div><div className="d">Kept out of the order. Shows while it charges in the rack.</div></div>
              <LedBar small input={{ state: 'FULL', pct: 100, q: 'Q', orderOn: true, mark: 0, identify: false }} />
              <div><div className="t">Dark: waiting its turn</div><div className="d">Bars not in the order keep all eight lights for charging. The order keeps working with this computer unplugged.</div></div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
