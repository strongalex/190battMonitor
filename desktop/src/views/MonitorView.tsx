import { useEffect, useRef, useState } from 'react';
import { formatWhen, LedBar } from '../components/ui';
import { pit, PitState } from '../lib/pit';

const KEY: { title: string; detail: string; input: Parameters<typeof LedBar>[0]['input'] }[] = [
  { title: 'All red', detail: 'Battery is in but not charging. Check the charger.', input: { state: 'IDLE', pct: 0, q: '-', orderOn: false, mark: 0, identify: false } },
  { title: 'Yellow meter, top light blinking', detail: 'Charging. The bar fills as it goes.', input: { state: 'CHARGING', pct: 45, q: '-', orderOn: false, mark: 0, identify: false } },
  { title: 'Slow orange blink', detail: 'Nearly done. The current is tapering off.', input: { state: 'TAPER', pct: 90, q: '-', orderOn: false, mark: 0, identify: false } },
  { title: 'Solid green', detail: 'Full and ready.', input: { state: 'FULL', pct: 100, q: '-', orderOn: false, mark: 0, identify: false } },
  { title: 'One dim light', detail: 'Empty bay.', input: { state: 'EMPTY', pct: 0, q: '-', orderOn: false, mark: 0, identify: false } },
  { title: 'One blinking magenta light', detail: 'The sensor for this bay is not answering.', input: { state: 'FAULT', pct: 0, q: '-', orderOn: false, mark: 0, identify: false } },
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
          <div className="card pad">
            <h2>What the lightbars mean</h2>
            <div className="legend">
              {KEY.map((k) => (
                <div key={k.title} style={{ display: 'contents' }}>
                  <LedBar small input={k.input} />
                  <div><div className="t">{k.title}</div><div className="d">{k.detail}</div></div>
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
