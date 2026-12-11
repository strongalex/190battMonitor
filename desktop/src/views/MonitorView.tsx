import { CSSProperties, useEffect, useRef, useState } from 'react';
import { EventCard, KeysCard } from '../components/EventSetup';
import { formatWhen, LedBar, Switch } from '../components/ui';
import { BarInput, Pixel } from '../lib/lights';
import { MARK_COLORS } from '../lib/protocol';
import { localNow, moveSensor, pit, PitState } from '../lib/pit';
import { eventFor, planStore, usePlan } from '../lib/planStore';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });

// what the monitor's power-up check found
const CLOCK_HW: Record<string, string> = {
  OK: 'Working',
  'NO ANSWER': 'Not answering. Check its wires.',
  'LOST TIME': 'Lost its time. Check the coin cell.',
  STOPPED: 'Not ticking. Check the coin cell.',
};
const SD_HW: Record<string, string> = {
  OK: 'Card ready',
  'CARD FAILED': 'Card failed. Reseat it or format it FAT32.',
  'NO REPLY': 'No reply. Wire OpenLog TXO to D4 to check it.',
  OFF: 'Not checked',
  SKIPPED: 'Not checked yet',
};

// what usually answers at each address in this build
const I2C_NAMES: Record<number, string> = {
  0x40: 'Bank 1 sensor',
  0x41: 'Bank 2 sensor',
  0x44: 'Bank 3 sensor',
  0x57: 'Clock module memory',
  0x68: 'Clock',
};
const SENSOR_ADDRS = [0x40, 0x41, 0x44];
const hexAddr = (a: number) => '0x' + a.toString(16).toUpperCase().padStart(2, '0');

function I2cRow({ label, addrs, fails, expect }: { label: string; addrs: number[]; fails?: Record<number, number>; expect?: number[] }) {
  const missing = (expect ?? []).filter((a) => !addrs.includes(a));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: 10, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
      <div className="k">{label}</div>
      <div className="row" style={{ gap: 6 }}>
        {addrs.map((a) => {
          const pct = fails?.[a] ?? 0;
          if (!pct) return <span key={a} className="chip" title={I2C_NAMES[a] ?? 'Unknown device'}>{hexAddr(a)} {I2C_NAMES[a] ?? 'unknown'}</span>;
          return (
            <span key={a} className="chip warn" title="It answers its address but some reads fail. Check its 5 V, ground and data wires.">
              {hexAddr(a)} {pct >= 100 ? 'answers, every read failed' : `answers, ${pct}% of reads failed`}
            </span>
          );
        })}
        {missing.map((a) => <span key={a} className="chip" style={{ color: 'var(--bad)' }}>{hexAddr(a)} missing</span>)}
        {!addrs.length && !missing.length && <span className="faint">Nothing</span>}
      </div>
    </div>
  );
}

// each pod covers a row of the rack, bank 1 in column 1 to bank 3 in column 3
const POD_BAYS = [1, 2, 3, 4, 5].map((r) => [r, r + 5, r + 10]);

// Which bays each mux channel's three sensors feed. Picking a bay that
// another sensor feeds swaps the two.
function SensorMapCard({ state }: { state: PitState }) {
  const on = state.conn === 'on';
  const map = state.map;
  const pick = (n: number, bay: number) => { if (map) void pit.setMap(moveSensor(map, n, bay)); };
  const pickPod = (ch: number, g: number) => {
    if (!map) return;
    let next = map;
    POD_BAYS[g].forEach((bay, k) => { next = moveSensor(next, ch * 3 + k, bay); });
    void pit.setMap(next);
  };
  return (
    <div className="card pad">
      <h2>Sensor map <small>which bays each mux channel feeds</small></h2>
      {!map ? (
        <div className="muted">{on ? 'This monitor needs firmware 2.4 or later to change the map from here.' : 'Connect the monitor to see its map.'}</div>
      ) : (
        <>
          <div style={{ fontSize: 13 }}>
            {[0, 1, 2, 3, 4].map((ch) => {
              const bays = [0, 1, 2].map((k) => map[ch * 3 + k]);
              const g = POD_BAYS.findIndex((pod) => pod.every((b, k) => b === bays[k]));
              return (
                <div key={ch} style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 10, padding: '8px 0', borderTop: '1px solid var(--line)', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>Channel {ch}</div>
                    <div className="faint" style={{ fontSize: 11 }}>SD{ch} and SC{ch}</div>
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <label className="field" style={{ minWidth: 120 }}>
                      <span>Feeds</span>
                      <select className="select" value={g} disabled={!on} onChange={(e) => pickPod(ch, parseInt(e.target.value, 10))}>
                        {g < 0 && <option value={-1}>Mixed bays</option>}
                        {POD_BAYS.map((pod, i) => <option key={i} value={i}>Row {i + 1}, bays {pod.join(', ')}</option>)}
                      </select>
                    </label>
                    {[0, 1, 2].map((k) => {
                      const addr = [0x40, 0x41, 0x44][k];
                      // the same reading the rack and the light bar show
                      const live = on ? state.bays[bays[k] - 1] : null;
                      const reading = live ? live.state !== 'FAULT' : null;
                      return (
                        <label key={k} className="field" style={{ minWidth: 92 }}>
                          <span>
                            {reading !== null && <span className={`dot ${reading ? 'tone-ready' : 'tone-bad'}`} title={reading ? `Reading bay ${bays[k]}` : `Not reading. Bay ${bays[k]} shows a sensor fault.`} style={{ marginRight: 5 }} />}
                            Bank {k + 1}, 0x{addr.toString(16).toUpperCase()}
                          </span>
                          <select className="select" value={bays[k]} disabled={!on} onChange={(e) => pick(ch * 3 + k, parseInt(e.target.value, 10))}>
                            {Array.from({ length: 15 }, (_, b) => <option key={b} value={b + 1}>Bay {b + 1}</option>)}
                          </select>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" className="btn" disabled={!on} onClick={() => void pit.resetMap()}>Back to the map in config.h</button>
          </div>
          <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>The monitor keeps this map through restarts. Picking a bay another sensor feeds swaps the two. A green dot means that sensor is reading right now. A red one matches the fault on the rack and the light bar.</div>
        </>
      )}
    </div>
  );
}

function I2cCard({ state }: { state: PitState }) {
  const on = state.conn === 'on';
  const [scanning, setScanning] = useState(false);
  const scan = state.i2c;
  const jams = state.jams;
  const jammed = jams.ch.map((n, ch) => ({ n: n ?? 0, ch })).filter((j) => j.n > 0);
  return (
    <div className="card pad">
      <h2>I2C devices <small>every chip the Nano can reach</small></h2>
      <div className="row">
        <button type="button" className="btn" disabled={!on || scanning}
          onClick={() => { setScanning(true); void pit.scanI2c().finally(() => setScanning(false)); }}>
          {scanning ? 'Scanning…' : 'Scan the I2C bus'}
        </button>
      </div>
      {(jammed.length > 0 || jams.main > 0) && (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <div className="row" style={{ gap: 6 }}>
            <span className="k" style={{ marginRight: 4 }}>Bus held since connecting</span>
            {jammed.map((j) => <span key={j.ch} className="chip warn">Channel {j.ch}, {j.n} {j.n === 1 ? 'time' : 'times'}</span>)}
            {jams.main > 0 && <span className="chip warn">Main bus, {jams.main} {jams.main === 1 ? 'time' : 'times'}</span>}
          </div>
          <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>
            A chip on that channel held the data line low and the monitor freed it. A pod that keeps doing it stays off the bus and gets another try every 20 seconds.
          </div>
        </div>
      )}
      {scan && (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>
            {scan.done ? `Scanned at ${new Date(scan.at).toLocaleTimeString()}. Each sensor was set up and read 20 times, the way the monitor reads it. The Sensor map dots show what is reading now.` : 'Scanning…'}
          </div>
          <I2cRow label="Main bus" addrs={scan.main} fails={scan.mainFails} />
          <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: 10, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
            <div className="k">Mux at 0x70</div>
            <div style={{ color: scan.mux ? undefined : 'var(--bad)' }}>{scan.mux ? 'Answers' : 'Not answering. No sensor behind it can be reached.'}</div>
          </div>
          {scan.mux && Array.from({ length: 8 }, (_, ch) => {
            const addrs = scan.ch[ch] ?? [];
            if (ch >= 5 && !addrs.length) return null;
            return <I2cRow key={ch} label={ch < 5 ? `Channel ${ch}, charger ${ch + 1}` : `Channel ${ch}`} addrs={addrs} fails={scan.fails[ch]} expect={ch < 5 ? SENSOR_ADDRS : undefined} />;
          })}
        </div>
      )}
    </div>
  );
}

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
      { title: 'A dot sweeping up and down', detail: 'A battery just went in. Waiting for its charger to push current, which a working charger does even into a full battery.', input: bar('CHECK') },
      { title: 'All red', detail: 'Battery is in but not charging, or its charger never started. Check the charger.', input: bar('IDLE') },
      { title: 'Red, blinking', detail: 'Not charging for over five minutes. Go and look.', input: bar('IDLE', { escalated: true }) },
      { title: 'Yellow meter, top light blinking', detail: 'Charging. The bar fills as it goes.', input: bar('CHARGING', { pct: 45 }) },
      { title: 'Slow orange blink', detail: 'Nearly done. The current is tapering off.', input: bar('TAPER', { pct: 90 }) },
      { title: 'Solid green', detail: 'Full and ready.', input: bar('FULL', { pct: 100 }) },
      { title: 'One dim light', detail: 'Empty bay with no battery set to it. The monitor is on and the bay is working.', input: bar('EMPTY') },
      { title: 'Red and white pattern', detail: 'Empty bay whose battery is out. The pattern is that battery\'s own, and its sticker shows the same.', input: bar('EMPTY', { batt: 1 }) },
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

  const [checking, setChecking] = useState(false);
  useEffect(() => setBrightness(state.brightness), [state.brightness]);
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.log.length]);

  // the monitor's clock, carried forward from when it was read
  const st = state.status;
  const clockSkew = st?.clock ? Math.round((new Date(st.clock).getTime() - st.clockAt) / 1000) : null;
  const clockNow = st?.clock ? localNow(new Date(new Date(st.clock).getTime() + Date.now() - st.clockAt)) : null;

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
                    {clockNow ? formatWhen(clockNow) : 'Not set'}
                    {!state.demo && clockSkew !== null && Math.abs(clockSkew) > 20 && <small> off by {Math.abs(clockSkew)} s</small>}
                  </div>
                </div>
                {state.hw && (
                  <>
                    <div><div className="k">Clock chip</div><div className="v" style={{ fontSize: 13 }}>{CLOCK_HW[state.hw.clock] ?? state.hw.clock}</div></div>
                    <div><div className="k">SD card</div><div className="v" style={{ fontSize: 13 }}>{SD_HW[state.hw.sd] ?? state.hw.sd}</div></div>
                  </>
                )}
              </div>
            ) : (
              <div className="muted">{state.conn === 'connecting' ? 'Connecting…' : 'Not connected. Plug the monitor into this computer with a USB cable, then press Connect in the sidebar.'}</div>
            )}
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn" disabled={!on || state.demo} onClick={() => void pit.setClock()}>Set its clock from this computer</button>
              <button type="button" className="btn" disabled={!on || state.demo || checking}
                onClick={() => { setChecking(true); void pit.checkHardware().finally(() => setChecking(false)); }}>
                {checking ? 'Checking…' : 'Check the clock and SD card'}
              </button>
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>The clock is set for you each time the app connects.</div>
          </div>

          <I2cCard state={state} />

          <SensorMapCard state={state} />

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
