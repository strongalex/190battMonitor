import { CSSProperties, useEffect, useRef, useState } from 'react';
import { EventCard, KeysCard } from '../components/EventSetup';
import { formatWhen, LedBar, Switch } from '../components/ui';
import { BarInput, Pixel } from '../lib/lights';
import { MARK_COLORS } from '../lib/protocol';
import { pit, PitState } from '../lib/pit';
import { eventFor, planStore, usePlan } from '../lib/planStore';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });

function EventSection() {
  const plan = usePlan();
  return (
    <>
      {!plan.sample && <KeysCard plan={plan} />}
      <EventCard plan={plan} />
    </>
  );
}

function EffectsCard({ state }: { state: PitState }) {
  const plan = usePlan();
  const s = plan.settings;
  const on = state.conn === 'on';
  const info = eventFor(plan);
  const quietOn = state.quietFrom !== state.quietTo;
  const next = info?.next;
  const mins = next?.time ? Math.round((next.time - Date.now()) / 60000) : null;
  return (
    <div className="card pad">
      <h2>Rack effects</h2>
      <div className="switch-row">
        <div className="text">
          <div className="title">Match alert</div>
          <div className="hint">
            A white light climbs the bar of the battery for our next match, starting {s.alertLeadMin} minutes before, until it is pulled.
            {' '}{info ? (next ? `Next: ${next.label}${mins !== null ? `, ${mins > 0 ? `in about ${mins} min` : 'now'}` : ''}.` : 'No matches left.') : 'Needs an event loaded.'}
          </div>
        </div>
        <Switch label="Match alert" on={s.alerts} onChange={(v) => planStore.update({ alerts: v })} />
      </div>
      {s.alerts && (
        <div className="row" style={{ paddingBottom: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>Start</span>
          <select className="select" style={{ width: 120 }} value={s.alertLeadMin} onChange={(e) => planStore.update({ alertLeadMin: parseInt(e.target.value, 10) })} aria-label="Minutes before the match">
            {[5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} min before</option>)}
          </select>
          <button type="button" className="btn small" disabled={!on || !state.order.next} onClick={() => void pit.alert(state.alertBay ? 0 : state.order.next, 60)}>
            {state.alertBay ? 'Stop the alert' : 'Try it for a minute'}
          </button>
        </div>
      )}
      <div className="switch-row">
        <div className="text">
          <div className="title">Win celebration</div>
          <div className="hint">The rack lights up crimson when we win. Needs The Blue Alliance for results.</div>
        </div>
        <button type="button" className="btn small" disabled={!on} onClick={() => void pit.celebrate()}>Play it</button>
        <Switch label="Win celebration" on={s.wins} onChange={(v) => planStore.update({ wins: v })} />
      </div>
      <div className="switch-row">
        <div className="text">
          <div className="title">Quiet hours {state.quietNow && <span className="chip" style={{ marginLeft: 6 }}>Dimmed now</span>}</div>
          <div className="hint">The rack dims overnight. It also dims after three hours with nothing charging, and wakes the moment anything changes.</div>
        </div>
        <Switch label="Quiet hours" on={quietOn} disabled={!on} onChange={(v) => void pit.setQuiet(v ? 22 : 0, v ? 6 : 0)} />
      </div>
      {quietOn && (
        <div className="row" style={{ paddingBottom: 4 }}>
          <span className="muted" style={{ fontSize: 12 }}>From</span>
          <select className="select" style={{ width: 100 }} value={state.quietFrom} disabled={!on} aria-label="Quiet from" onChange={(e) => void pit.setQuiet(parseInt(e.target.value, 10), state.quietTo)}>
            {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
          <span className="muted" style={{ fontSize: 12 }}>to</span>
          <select className="select" style={{ width: 100 }} value={state.quietTo} disabled={!on} aria-label="Quiet until" onChange={(e) => void pit.setQuiet(state.quietFrom, parseInt(e.target.value, 10))}>
            {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </div>
      )}
    </div>
  );
}

// The light key: every pattern the rack can show, grouped by what it is about.
type KeyRow = { title: string; detail: string; input?: BarInput; pixels?: Pixel[]; dim?: boolean; swatches?: boolean };
const bar = (state: BarInput['state'], more: Partial<BarInput> = {}): BarInput =>
  ({ state, pct: 0, q: '-', orderOn: false, mark: 0, identify: false, ...more });
const CRIMSON = '#ff1428';
const KEY: { group: string; rows: KeyRow[] }[] = [
  {
    group: 'Charging',
    rows: [
      { title: 'All red', detail: 'Battery is in but not charging. Check the charger.', input: bar('IDLE') },
      { title: 'Red, blinking', detail: 'Not charging for over five minutes. Go and look.', input: bar('IDLE', { escalated: true }) },
      { title: 'Yellow meter, top light blinking', detail: 'Charging. The bar fills as it goes.', input: bar('CHARGING', { pct: 45 }) },
      { title: 'Slow orange blink', detail: 'Nearly done. The current is tapering off.', input: bar('TAPER', { pct: 90 }) },
      { title: 'Solid green', detail: 'Full and ready.', input: bar('FULL', { pct: 100 }) },
      { title: 'One dim light', detail: 'Empty bay. The monitor is on and the bay is working.', input: bar('EMPTY') },
      { title: 'One blinking magenta light', detail: 'The sensor for this bay is not answering. Check its wiring.', input: bar('FAULT') },
    ],
  },
  {
    group: 'Top light, on match day',
    rows: [
      { title: 'Light blue, pulsing', detail: 'Use this battery next. Pull it and the light moves on.', input: bar('FULL', { pct: 100, orderOn: true, q: 'N' }) },
      { title: 'Purple', detail: 'Already used this event. Counts once it has been out of the bay for a minute.', input: bar('CHARGING', { pct: 30, orderOn: true, q: 'U' }) },
      { title: 'Dark', detail: 'In the match order, waiting its turn. The bar below is one light shorter.', input: bar('FULL', { pct: 100, orderOn: true, q: 'Q' }) },
      { title: 'Steady white', detail: 'A cart backup, charging in the rack. Never picked as next.', input: bar('FULL', { pct: 100, backup: true }) },
      { title: 'Any other color', detail: 'A manual mark set from the Rack screen. It wins over every other top light. A purple mark looks the same as used.', input: bar('FULL', { pct: 100, mark: 9 }), swatches: true },
    ],
  },
  {
    group: 'Whole bar or whole rack',
    rows: [
      { title: 'White light climbing the bar', detail: 'Match alert: take this battery to the robot. Stops when it is pulled.', input: bar('FULL', { pct: 100, alert: true }) },
      { title: 'Whole bar flashing white', detail: 'Someone pressed Blink this bay. Stops after 15 seconds.', input: bar('FULL', { identify: true }) },
      { title: 'Crimson wave across the rack', detail: 'Startup animation, when the monitor powers on or restarts.', pixels: Array.from({ length: 8 }, (_, k) => ({ color: CRIMSON, anim: 'chase' as const, delay: k * 0.08 })) },
      { title: 'Crimson fountains, then a white flash', detail: 'We won a match. Every bar at once, for a few seconds.', pixels: Array.from({ length: 8 }, (_, k) => ({ color: CRIMSON, anim: 'chase' as const, delay: (k % 4) * 0.1 })) },
      { title: 'Everything dimmer than usual', detail: 'Quiet hours, or three hours with nothing happening. Any change brightens it again.', input: bar('FULL', { pct: 100 }), dim: true },
      { title: 'All dark', detail: 'The monitor has no power or is starting up. The chargers keep charging regardless.', pixels: Array.from({ length: 8 }, () => ({ color: null })) },
    ],
  },
];

export function MonitorView({ state }: { state: PitState }) {
  const on = state.conn === 'on';
  const [brightness, setBrightness] = useState(state.brightness);
  const [command, setCommand] = useState('');
  const consoleRef = useRef<HTMLDivElement>(null);

  useEffect(() => setBrightness(state.brightness), [state.brightness]);
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.log.length]);

  const clockSkew = state.status?.clock ? Math.round((new Date(state.status.clock).getTime() - Date.now()) / 1000) : null;

  return (
    <>
      <div className="view-head">
        <div>
          <h1>Monitor</h1>
          <div className="sub">The box on the rack. It keeps running the lights and the log with this computer unplugged.</div>
        </div>
      </div>

      <div className="cols-2">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card pad">
            <h2>Connection</h2>
            {on && state.status ? (
              <div className="kv">
                <div><div className="k">Connected through</div><div className="v" style={{ fontSize: 13 }}>{state.portLabel}</div></div>
                <div><div className="k">Firmware</div><div className="v" style={{ fontSize: 13 }}>{state.status.fw}</div></div>
                <div><div className="k">Times powered up</div><div className="v" style={{ fontSize: 13 }}>{state.status.boot}</div></div>
                <div><div className="k">Sessions stored</div><div className="v" style={{ fontSize: 13 }}>{state.status.sess}</div></div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <div className="k">Its clock</div>
                  <div className="v" style={{ fontSize: 13 }}>
                    {state.status.clock ? formatWhen(state.status.clock) : 'Not set'}
                    {!state.demo && clockSkew !== null && Math.abs(clockSkew) > 20 && <small> off by {Math.abs(clockSkew)} s</small>}
                  </div>
                </div>
              </div>
            ) : (
              <div className="muted">{state.conn === 'connecting' ? 'Connecting…' : 'Not connected. Plug the monitor into this computer with a USB cable, then press Connect in the sidebar.'}</div>
            )}
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn" disabled={!on || state.demo} onClick={() => void pit.setClock()}>Set its clock from this computer</button>
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>The clock is set for you each time the app connects.</div>
          </div>

          <div className="card pad">
            <h2>Lights</h2>
            <label className="field">
              <span>Brightness · {Math.round((brightness / 255) * 100)}%</span>
              <input className="range" type="range" min={5} max={255} value={brightness} disabled={!on}
                onChange={(e) => setBrightness(parseInt(e.target.value, 10))}
                onPointerUp={() => void pit.setBrightness(brightness)} onKeyUp={() => void pit.setBrightness(brightness)} />
            </label>
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn" disabled={!on} onClick={() => void pit.playAnimation()}>Play the startup animation</button>
              <button type="button" className="btn" disabled={!on || !state.marks.some((m) => m)} onClick={() => void pit.setMark(0, 0)}>Clear all marks</button>
            </div>
          </div>

          <div className="card pad">
            <h2>Serial log <small>what the monitor is saying</small></h2>
            <div className="console" ref={consoleRef}>
              {state.log.length ? state.log.map((l, k) => <div key={k} className={l.dir}>{l.dir === 'out' ? '> ' : ''}{l.text}</div>) : 'Nothing yet.'}
            </div>
            <form className="row" style={{ marginTop: 8, flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (command.trim()) void pit.sendRaw(command.trim()); setCommand(''); }}>
              <input className="input" placeholder="Send a command, for example ?" value={command} disabled={!on} onChange={(e) => setCommand(e.target.value)} />
              <button type="submit" className="btn" disabled={!on || !command.trim()}>Send</button>
            </form>
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <EventSection />
          <EffectsCard state={state} />
          <div className="card pad">
            <h2>What the lightbars mean</h2>
            <div className="legend">
              {KEY.map((g) => (
                <div key={g.group} style={{ display: 'contents' }}>
                  <h3>{g.group}</h3>
                  {g.rows.map((k) => (
                    <div key={k.title} style={{ display: 'contents' }}>
                      <LedBar small input={k.input} pixels={k.pixels} dim={k.dim} />
                      <div>
                        <div className="t">{k.title}</div>
                        <div className="d">{k.detail}</div>
                        {k.swatches && (
                          <div className="swatches" aria-label="Mark colors">
                            {MARK_COLORS.slice(1).map((c) => <span key={c.name} title={c.name} style={{ '--c': c.css } as CSSProperties} />)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="card pad">
            <h2>Demo rack</h2>
            <div className="muted" style={{ marginBottom: 10 }}>
              A pretend rack for trying the app with nothing plugged in. It runs sixty times faster than real life and keeps its own separate catalog and history.
            </div>
            <div className="row">
              {state.demo && state.conn !== 'off'
                ? <button type="button" className="btn" onClick={() => void pit.disconnect()}>Leave the demo</button>
                : <button type="button" className="btn" onClick={() => void pit.connectDemo()}>Open the demo rack</button>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
