import { useEffect, useState } from 'react';
import { ChartPoint, ConfirmButton, formatWhen, Icon, LineChart, volts } from '../components/ui';
import { Battery, batteryStats, LEVEL_LABEL, LoadTest, StoredSession } from '../lib/health';
import { describeState } from '../lib/lights';
import { bayOf, pit, PitState } from '../lib/pit';
import { NUM_BAYS } from '../lib/protocol';
import { runsFor, usePlan } from '../lib/planStore';
import { MatchRunsTable, SessionTable } from '../components/tables';
import { Sticker } from '../components/Sticker';
import { patternTwins } from '../lib/patterns';

function points(sessions: StoredSession[], pick: (s: StoredSession) => number): ChartPoint[] {
  const timed = sessions.every((s) => s.end);
  return sessions
    .map((s, k) => ({ s, k }))
    .filter(({ s }) => pick(s) > 0)
    .map(({ s, k }) => ({ x: timed ? new Date(s.end).getTime() : k, y: pick(s), label: formatWhen(s.end) }));
}


const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** Load tester results, typed in by hand. They count toward strength, the planner and the cards. */
function LoadTests({ battery }: { battery: Battery }) {
  const [date, setDate] = useState(today);
  const [ah, setAh] = useState('');
  const [startV, setStartV] = useState('');
  const [endV, setEndV] = useState('');
  const [note, setNote] = useState('');
  const tests = [...(battery.tests ?? [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const reading = { ah: num(ah), startV: num(startV), endV: num(endV) };
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(date) && (reading.ah !== null || reading.startV !== null);

  const add = () => {
    if (!ok) return;
    const t: LoadTest = { date, ...reading, note: note.trim() };
    pit.updateBattery(battery.id, { tests: [...(battery.tests ?? []), t] });
    setAh(''); setStartV(''); setEndV(''); setNote('');
  };
  const remove = (t: LoadTest) => pit.updateBattery(battery.id, { tests: (battery.tests ?? []).filter((x) => x !== t) });

  return (
    <div className="card pad stack">
      <div className="card-head" style={{ padding: 0 }}><h2>Load tests</h2></div>
      <div className="muted" style={{ fontSize: 12 }}>
        Type in the results from the CBA: tested capacity, and the voltage at the start and end of the test. Note the load and cutoff, and keep them the same
        from test to test so the numbers compare. The latest test counts toward strength, the match planner and the battery's card.
      </div>
      <div className="lt-form">
        <label className="field"><span>Date</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="field"><span>Capacity, Ah</span><input className="input num" inputMode="decimal" value={ah} placeholder="15.2" onChange={(e) => setAh(e.target.value)} /></label>
        <label className="field"><span>Start, V</span><input className="input num" inputMode="decimal" value={startV} placeholder="12.65" onChange={(e) => setStartV(e.target.value)} /></label>
        <label className="field"><span>End, V</span><input className="input num" inputMode="decimal" value={endV} placeholder="10.80" onChange={(e) => setEndV(e.target.value)} /></label>
        <label className="field lt-note"><span>Test note</span><input className="input" value={note} placeholder="e.g. 7.5 A to 10.8 V" onChange={(e) => setNote(e.target.value)} /></label>
        <button type="button" className="btn primary" disabled={!ok} onClick={add}>Add test</button>
      </div>
      {tests.length > 0 && (
        <div className="table-wrap"><table className="t lt-table">
          <thead><tr><th>Date</th><th>Capacity</th><th>Start</th><th>End</th><th>Note</th><th /></tr></thead>
          <tbody>
            {tests.map((t, k) => (
              <tr key={`${t.date}-${k}`}>
                <td>{t.date}</td>
                <td className="num">{t.ah !== null ? `${t.ah} Ah` : '–'}</td>
                <td className="num">{t.startV != null ? `${t.startV.toFixed(2)} V` : '–'}</td>
                <td className="num">{t.endV != null ? `${t.endV.toFixed(2)} V` : '–'}</td>
                <td className="muted">{t.note}</td>
                <td><button type="button" className="btn small quiet" aria-label={`Remove the test from ${t.date}`} onClick={() => remove(t)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

// The battery's sticker, small, beside its fields
function StickerMini({ state, battery, onStickers }: { state: PitState; battery: Battery; onStickers: (ids: number[]) => void }) {
  const twins = patternTwins(battery.id, state.catalog.map((b) => b.id)).map((id) => state.catalog.find((b) => b.id === id)?.name ?? `No. ${id}`);
  return (
    <div className="sticker-mini">
      <div className="sticker-preview" title="While this battery is out, its bay shows this red and white pattern">
        <Sticker battery={battery} side="96px" />
      </div>
      <button type="button" className="btn small" onClick={() => onStickers([battery.id])}><Icon name="print" size={12} />Print sticker</button>
      <span className="faint">{battery.sticker ? `Printed ${battery.sticker}` : 'Not printed yet'}</span>
      {twins.length > 0 && <span className="warn-text" title="Patterns repeat after battery No. 112">Same pattern as {twins.join(', ')}</span>}
    </div>
  );
}

function Detail({ state, battery, onStickers }: { state: PitState; battery: Battery; onStickers: (ids: number[]) => void }) {
  const stats = batteryStats(battery, state.sessions);
  const plan = usePlan();
  const runs = runsFor(plan, state).filter((r) => r.batt === battery.id);
  const isBackup = plan.settings.backups.includes(battery.id);
  const bay = bayOf(state, battery.id);
  const view = bay ? state.bays[bay - 1] : null;
  const on = state.conn === 'on';

  return (
    <div className="detail">
      <div className="card pad stack">
        <div className="detail-head">
          <div className="stack">
            <div className="form-grid">
              <label className="field"><span>Name</span>
                <input className="input" value={battery.name} onChange={(e) => pit.updateBattery(battery.id, { name: e.target.value })} />
              </label>
              <label className="field"><span>In service since</span>
                <input className="input num" type="number" min={2000} max={2100} value={battery.year ?? ''}
                  onChange={(e) => pit.updateBattery(battery.id, { year: e.target.value ? parseInt(e.target.value, 10) : null })} />
              </label>
              <label className="field"><span>Where it is</span>
                <select className="select" value={bay} disabled={!on}
                  onChange={(e) => { const to = parseInt(e.target.value, 10); void (to ? pit.assign(to, battery.id) : pit.assign(bay, 0)); }}>
                  <option value={0}>Not in the rack</option>
                  {Array.from({ length: NUM_BAYS }, (_, k) => k + 1).map((b) => {
                    const other = state.ids[b - 1] && state.ids[b - 1] !== battery.id ? state.catalog.find((x) => x.id === state.ids[b - 1])?.name ?? `#${state.ids[b - 1]}` : '';
                    return <option key={b} value={b}>Bay {b}{other ? ` — replaces ${other}` : ''}</option>;
                  })}
                </select>
              </label>
            </div>
            <label className="field"><span>Notes</span>
              <textarea className="textarea" value={battery.notes} placeholder="Load test results, quirks, where it lives"
                onChange={(e) => pit.updateBattery(battery.id, { notes: e.target.value })} />
            </label>
          </div>
          <StickerMini state={state} battery={battery} onStickers={onStickers} />
        </div>
        <div className="row">
          <span className="chip accent">ID {battery.id}</span>
          {isBackup && <span className="chip">Cart backup</span>}
          {bay > 0 && view && <span className="chip"><span className={`dot tone-${describeState(view.state, view.pct, view.fullMin).tone}`} />Bay {bay} · {describeState(view.state, view.pct, view.fullMin).label}</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={() => pit.updateBattery(battery.id, { retired: !battery.retired })}>{battery.retired ? 'Bring back into service' : 'Retire'}</button>
          <ConfirmButton label="Delete" confirm="Delete for good?" onConfirm={() => void pit.deleteBattery(battery.id)} />
        </div>
      </div>

      <div className="card pad">
        <div className="level-line"><span className={`dot level-${stats.level}`} />{LEVEL_LABEL[stats.level]}</div>
        {stats.signals.length === 0 && <div className="muted">{stats.sessions.length ? 'Nothing in the charge logs stands out.' : 'Signals show up here once this battery has been through the rack a few times.'}</div>}
        {stats.signals.map((s) => (
          <div className="signal" key={s.title}>
            <span className={`dot level-${s.level}`} />
            <div><div className="title">{s.title}</div><div className="detail-text">{s.detail}</div></div>
          </div>
        ))}
        <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>From the charge logs and the latest CBA test below. The monitor never loads a battery, so the CBA is the real test.</div>
      </div>

      <LoadTests battery={battery} />

      <div className="tiles">
        <div className="card tile"><div className="k">Charges logged</div><div className="v">{stats.charges}</div></div>
        <div className="card tile"><div className="k">Charge put in, total</div><div className="v">{stats.totalAh.toFixed(1)}<small>Ah</small></div></div>
        <div className="card tile"><div className="k">Last came back at</div><div className="v">{volts(stats.lastReturnV)}<small>V</small></div></div>
        <div className="card tile"><div className="k">Last rested at</div><div className="v">{volts(stats.lastRestV)}<small>V</small></div></div>
        <div className="card tile"><div className="k">Resistance</div><div className="v">{stats.lastIr ?? '–'}<small>mΩ</small></div></div>
      </div>

      <div className="charts">
        <div className="card chart-card">
          <div className="t">Charge put in</div><div className="s">Amp-hours per charge</div>
          <LineChart points={points(stats.sessions.filter((s) => s.chargeMin >= 5), (s) => s.ah)} unit="Ah" zero />
        </div>
        <div className="card chart-card">
          <div className="t">Voltage coming back</div><div className="s">When it was plugged in</div>
          <LineChart points={points(stats.sessions, (s) => s.v0)} unit="V" />
        </div>
        <div className="card chart-card">
          <div className="t">Resting voltage</div><div className="s">An hour after full</div>
          <LineChart points={points(stats.sessions, (s) => s.restV)} unit="V" />
        </div>
        <div className="card chart-card">
          <div className="t">Resistance</div><div className="s">At the start of charging, rough</div>
          <LineChart points={points(stats.sessions, (s) => s.ir ?? 0)} unit="mΩ" digits={0} />
        </div>
      </div>

      {runs.length > 0 && (
        <div className="card">
          <div className="card-head"><h2>Matches run <small className="muted" style={{ fontWeight: 400 }}>{runs.length}</small></h2></div>
          <MatchRunsTable runs={runs} state={state} showBattery={false} />
        </div>
      )}

      <div className="card">
        <div className="card-head"><h2>Sessions <small className="muted" style={{ fontWeight: 400 }}>{stats.sessions.length}</small></h2></div>
        {stats.sessions.length ? <SessionTable sessions={stats.sessions} state={state} /> : <div className="empty-note">No sessions logged for this battery yet.</div>}
      </div>
    </div>
  );
}

export function BatteriesView({ state, onReport, onStickers }: { state: PitState; onReport: () => void; onStickers: (ids: number[]) => void }) {
  const [selected, setSelected] = useState<number>(0);
  const [showRetired, setShowRetired] = useState(false);
  const list = state.catalog.filter((b) => showRetired || !b.retired || b.id === selected);
  const current = state.catalog.find((b) => b.id === selected) ?? null;

  useEffect(() => {
    if (!current && list.length) setSelected(list[0].id);
  }, [current, list]);

  // batteries the monitor knows about that the catalog does not
  const strangers = [...new Set(state.ids.filter((id) => id && !state.catalog.some((b) => b.id === id)))];
  const inService = state.catalog.filter((b) => !b.retired);
  const unprinted = inService.filter((b) => !b.sticker);

  return (
    <>
      <div className="view-head">
        <div>
          <h1>Batteries</h1>
          <div className="sub">{state.catalog.filter((b) => !b.retired).length} in service · {state.ids.filter((id) => id).length} in the rack</div>
        </div>
        <span className="grow" />
        <div className="head-actions">
          {state.catalog.some((b) => b.retired) && (
            <button type="button" className="btn" onClick={() => setShowRetired(!showRetired)}>{showRetired ? 'Hide retired' : 'Show retired'}</button>
          )}
          <button type="button" className="btn" disabled={!state.catalog.length} onClick={onReport}><Icon name="print" size={14} />Season report</button>
          <button type="button" className="btn" disabled={!inService.length}
            onClick={() => onStickers((unprinted.length ? unprinted : inService).map((b) => b.id))}>
            <Icon name="print" size={14} />{unprinted.length ? `Print new stickers (${unprinted.length})` : 'Print all stickers'}
          </button>
          <button type="button" className="btn primary" onClick={() => { const b = pit.addBattery(); if (b) setSelected(b.id); }}><Icon name="plus" size={14} />New battery</button>
        </div>
      </div>

      {state.catalog.length === 0 && strangers.length === 0 ? (
        <div className="card empty-note">
          <b>No batteries yet</b><br />
          Add each of your batteries once. Then tell the app which bay it sits in, and its charge history follows it from bay to bay.
        </div>
      ) : (
        <div className="split">
          <div className="card batt-list">
            {strangers.map((id) => (
              <div className="item" key={`s${id}`}>
                <span className="dot level-new" />
                <div className="who"><div className="name">Battery #{id}</div><div className="where">In bay {state.ids.indexOf(id) + 1}, not in the catalog</div></div>
                <button type="button" className="btn small" onClick={() => { const b = pit.addBattery({ id }); if (b) setSelected(b.id); }}>Add</button>
              </div>
            ))}
            {list.map((b) => {
              const stats = batteryStats(b, state.sessions);
              const bay = bayOf(state, b.id);
              return (
                <button type="button" key={b.id} className={`item${b.id === selected ? ' active' : ''}${b.retired ? ' retired' : ''}`} onClick={() => setSelected(b.id)}>
                  <span className={`dot level-${stats.level}`} title={LEVEL_LABEL[stats.level]} />
                  <div className="who">
                    <div className="name">{b.name}</div>
                    <div className="where">{b.retired ? 'Retired' : bay ? `Bay ${bay}` : 'Not in the rack'} · {stats.charges} charge{stats.charges === 1 ? '' : 's'}</div>
                  </div>
                </button>
              );
            })}
          </div>
          {current ? <Detail state={state} battery={current} onStickers={onStickers} /> : <div className="card empty-note">Pick a battery.</div>}
        </div>
      )}
    </>
  );
}
