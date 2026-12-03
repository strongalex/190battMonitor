import { useState } from 'react';
import { barInput, Icon, LedBar, LineChart, volts } from '../components/ui';
import { BayDetails, HoverCard } from '../components/BayDetails';
import { describeState, duration } from '../lib/lights';
import { batteryIn, batteryLabel, bayOf, nextBay, pit, PitState, sensorOf } from '../lib/pit';
import { MARK_COLORS, NUM_BAYS } from '../lib/protocol';
import { Mismatch, mismatchKey, rackMismatches } from '../lib/fingerprint';
import { load, save } from '../lib/storage';

function queueChip(state: PitState, bay: number) {
  const view = state.bays[bay - 1];
  const place = state.order.items.findIndex((i) => i.bay === bay);
  if (place < 0) return null;
  if (state.order.items[place].used) return <span className="chip used">Used</span>;
  if (nextBay(state) === bay && view?.state !== 'EMPTY') return <span className="chip next">Use next</span>;
  return <span className="chip">#{place + 1}</span>;
}

function BayCard({ state, bay, selected, onSelect }: { state: PitState; bay: number; selected: boolean; onSelect: () => void }) {
  const view = state.bays[bay - 1];
  const text = describeState(view?.state ?? null, view?.pct ?? 0, view?.fullMin ?? 0);
  const assigned = state.ids[bay - 1] > 0;
  const occupied = view && view.state !== 'EMPTY' && view.state !== 'FAULT';
  return (
    <HoverCard className="bay-wrap" content={() => <BayDetails state={state} bay={bay} />}>
    <button type="button" className={`bay${selected ? ' selected' : ''}${view?.state === 'EMPTY' ? ' is-empty' : ''}${state.conn !== 'on' ? ' stale' : ''}`} onClick={onSelect}>
      <LedBar input={barInput(state, bay)} />
      <div className="bay-body">
        <div className="bay-top">Bay {bay}{queueChip(state, bay)}</div>
        <div className={`bay-name${assigned ? '' : ' none'}`}>{batteryLabel(state, bay)}</div>
        <div className="bay-state"><span className={`dot tone-${text.tone}`} />{text.label}</div>
        <div className="bay-nums num">
          {occupied ? <><span>{view.volts.toFixed(2)} V</span><span>{view.amps.toFixed(2)} A</span><span>{view.ah.toFixed(2)} Ah</span></> : <span>&nbsp;</span>}
        </div>
      </div>
    </button>
    </HoverCard>
  );
}

function Inspector({ state, bay, onClose }: { state: PitState; bay: number; onClose: () => void }) {
  const view = state.bays[bay - 1];
  const on = state.conn === 'on';
  const battery = batteryIn(state, bay);
  const id = state.ids[bay - 1];
  const text = describeState(view?.state ?? null, view?.pct ?? 0, view?.fullMin ?? 0);
  const place = state.order.items.findIndex((i) => i.bay === bay);
  const trace = pit.traces.get(bay) ?? [];
  const label = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const present = view && view.state !== 'EMPTY' && view.state !== 'FAULT';

  const pick = async (value: string) => {
    if (value === 'new') {
      const made = pit.addBattery();
      if (made) await pit.assign(bay, made.id);
    } else {
      await pit.assign(bay, parseInt(value, 10));
    }
  };

  const toggleOrder = () => {
    const items = place >= 0 ? state.order.items.filter((i) => i.bay !== bay) : [...state.order.items, { bay, used: false }];
    void pit.setOrder(items);
  };

  const toggleUsed = () => {
    void pit.setOrder(state.order.items.map((i) => (i.bay === bay ? { ...i, used: !i.used } : i)));
  };

  return (
    <aside className="inspector">
      <div className="card pad stack">
        <div className="insp-head">
          <LedBar input={barInput(state, bay)} />
          <div>
            <div className="muted" style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Bay {bay} · charger {sensorOf(state, bay).ch + 1}</div>
            <div className="title">{batteryLabel(state, bay)}</div>
          </div>
          <span className="grow" />
          <button type="button" className="btn icon quiet" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="bay-state"><span className={`dot tone-${text.tone}`} />{text.label}</div>

        <label className="field">
          <span>Battery in this bay</span>
          <select className="select" value={id} disabled={!on} onChange={(e) => void pick(e.target.value)}>
            <option value={0}>Unassigned</option>
            {id > 0 && !battery && <option value={id}>Battery #{id} (not in catalog)</option>}
            {state.catalog.filter((b) => !b.retired || b.id === id).map((b) => {
              const where = bayOf(state, b.id);
              return <option key={b.id} value={b.id}>{b.name}{where && where !== bay ? ` — moves from bay ${where}` : ''}</option>;
            })}
            <option value="new">New battery…</option>
          </select>
        </label>
        {!on && <div className="muted" style={{ fontSize: 12 }}>Connect to the monitor to change what is in this bay.</div>}
      </div>

      {present && (
        <div className="card pad">
          <div className="kv">
            <div><div className="k">Voltage</div><div className="v">{view.volts.toFixed(2)}<small>V</small></div></div>
            <div><div className="k">Current</div><div className="v">{view.amps.toFixed(2)}<small>A</small></div></div>
            <div><div className="k">Charge put in</div><div className="v">{view.ah.toFixed(2)}<small>Ah</small></div></div>
            <div><div className="k">Time charging</div><div className="v">{duration(view.chargeMin)}</div></div>
            <div><div className="k">Came back at</div><div className="v">{volts(view.v0)}<small>V</small></div></div>
            <div><div className="k">Estimated charge</div><div className="v">{view.pct}<small>%</small></div></div>
            <div><div className="k">Resistance, rough</div><div className="v">{view.ir || '–'}<small>mΩ</small></div></div>
          </div>
        </div>
      )}

      {present && (
        <div className="card chart-card">
          <div className="t">Voltage</div>
          <div className="s">Since this battery went in</div>
          <LineChart points={trace.map((p) => ({ x: p.t, y: p.v, label: label(p.t) }))} unit="V" height={96} empty="Collecting readings…" />
          <div className="t" style={{ marginTop: 8 }}>Current</div>
          <LineChart points={trace.map((p) => ({ x: p.t, y: p.i, label: label(p.t) }))} unit="A" height={96} zero empty="Collecting readings…" />
        </div>
      )}

      <div className="card pad stack">
        <h2 style={{ margin: 0 }}>Lights</h2>
        <div className="row">
          <button type="button" className="btn" disabled={!on} onClick={() => void pit.identify(state.identifyBay === bay ? 0 : bay)}>
            {state.identifyBay === bay ? 'Stop blinking' : 'Blink this bay'}
          </button>
          <span className="muted" style={{ fontSize: 12 }}>Flashes white for 15 seconds</span>
        </div>
        <div className="field">
          <span>Mark light (top pixel)</span>
          <div className="swatches">
            {MARK_COLORS.map((c, k) => (
              <button key={k} type="button" disabled={!on} title={c.name} aria-label={`Mark ${c.name}`} aria-pressed={state.marks[bay - 1] === k}
                className={`swatch${k === 0 ? ' off' : ''}${state.marks[bay - 1] === k ? ' on' : ''}`} style={{ ['--c' as string]: c.css }} onClick={() => void pit.setMark(bay, k)}>
                {k === 0 ? '∅' : ''}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="card pad stack">
        <h2 style={{ margin: 0 }}>Match order</h2>
        <div className="row">
          <button type="button" className="btn" disabled={!on} onClick={toggleOrder}>{place >= 0 ? 'Remove from order' : 'Add to order'}</button>
          {place >= 0 && <button type="button" className="btn" disabled={!on} onClick={toggleUsed}>{state.order.items[place].used ? 'Mark not used' : 'Mark used'}</button>}
        </div>
        {place >= 0 && <div className="muted" style={{ fontSize: 12 }}>Number {place + 1} of {state.order.items.length} in the order.</div>}
      </div>

      {state.demo && pit.sim && (
        <div className="card pad stack">
          <h2 style={{ margin: 0 }}>Demo rack <small>pretend to be in the pit</small></h2>
          <div className="row">
            {present
              ? <button type="button" className="btn" onClick={() => pit.sim?.pull(bay)}>Pull battery</button>
              : <>
                  <button type="button" className="btn" onClick={() => pit.sim?.plug(bay, 12.1, 3.2)}>Plug in a used battery</button>
                  <button type="button" className="btn" onClick={() => pit.sim?.plug(bay, 12.9, 0)}>Plug in a charged one</button>
                </>}
          </div>
        </div>
      )}
    </aside>
  );
}

export function RackView({ state }: { state: PitState }) {
  const [selected, setSelected] = useState(0);
  const views = state.bays;
  const count = (states: string[]) => views.filter((b) => b && states.includes(b.state)).length;
  const next = nextBay(state);
  const orderOn = (state.order.flags & 1) === 1 && state.order.items.length > 0;
  const nextView = next ? views[next - 1] : null;
  const left = state.order.items.filter((i) => !i.used).length;
  const [okd, setOkd] = useState<string[]>(() => load<string[]>('pit190.irOk', []));
  const mismatches = rackMismatches(state).filter((m) => !okd.includes(mismatchKey(m)));
  const confirm = (m: Mismatch) => {
    const list = [...okd, mismatchKey(m)].slice(-50);
    setOkd(list);
    save('pit190.irOk', list);
  };

  return (
    <>
      <div className="view-head">
        <div>
          <h1>Rack</h1>
          <div className="sub">{state.conn === 'on' ? 'Live from the monitor' : 'Last known state. Connect to see it live.'}</div>
        </div>
        <span className="grow" />
        <div className="summary">
          <span className="chip"><span className="dot tone-ready" />{count(['FULL'])} ready</span>
          <span className="chip"><span className="dot tone-charging" />{count(['CHARGING', 'TAPER'])} charging</span>
          {count(['IDLE']) > 0 && <span className="chip"><span className="dot tone-bad" />{count(['IDLE'])} not charging</span>}
          {count(['FAULT']) > 0 && <span className="chip"><span className="dot tone-fault" />{count(['FAULT'])} sensor fault</span>}
          <span className="chip"><span className="dot tone-empty" />{count(['EMPTY'])} empty</span>
        </div>
      </div>

      {mismatches.map((m) => (
        <div className="card banner mismatch" key={mismatchKey(m)} role="alert">
          <Icon name="alert" />
          <div>
            <div className="big">Is that really {m.battery.name} in bay {m.bay}?</div>
            <div className="muted">
              It read {m.ir} mΩ when it started charging, and {m.battery.name} usually reads about {m.expected}.
              {m.likely ? ` That fits ${m.likely.name} better.` : ' It may be another battery, a loose connection, or a battery wearing out.'}
            </div>
          </div>
          <span style={{ flex: 1 }} />
          {m.likely && state.conn === 'on' && (
            <button type="button" className="btn" onClick={() => void pit.assign(m.bay, m.likely!.id)}>It's {m.likely.name}</button>
          )}
          <button type="button" className="btn" onClick={() => confirm(m)}>It's {m.battery.name}</button>
        </div>
      ))}

      {orderOn && (
        <div className="card banner">
          {next ? (
            <>
              <LedBar input={barInput(state, next)} small />
              <div>
                <div className="muted" style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Use next</div>
                <div className="big">{batteryLabel(state, next)} · bay {next}</div>
              </div>
              {nextView && nextView.state !== 'FULL' && <span className="chip warn">Not full yet · {nextView.pct}%</span>}
            </>
          ) : (
            <div>
              <div className="big">{left ? 'The next batteries are out of the rack' : 'Every battery in the order has been used'}</div>
              <div className="muted">{left ? 'The light moves on when one comes back.' : 'Reset the order on the Match Order page.'}</div>
            </div>
          )}
          <span style={{ flex: 1 }} />
          <span className="muted num">{left} of {state.order.items.length} left</span>
        </div>
      )}

      <div className={`rack-layout${selected ? '' : ' solo'}`}>
        <div className="rack">
          {Array.from({ length: NUM_BAYS }, (_, k) => k + 1).map((bay) => (
            <BayCard key={bay} state={state} bay={bay} selected={selected === bay} onSelect={() => setSelected(selected === bay ? 0 : bay)} />
          ))}
        </div>
        {selected > 0 && <Inspector state={state} bay={selected} onClose={() => setSelected(0)} />}
      </div>
    </>
  );
}
