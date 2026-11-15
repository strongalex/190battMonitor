import { useRef, useState } from 'react';
import { SessionTable } from './BatteriesView';
import { pit, PitState } from '../lib/pit';

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function HistoryView({ state, notify }: { state: PitState; notify: (text: string) => void }) {
  const [filter, setFilter] = useState(-1); // -1 = everything, 0 = unassigned
  const logInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const sessions = state.sessions.filter((s) => filter < 0 || s.batt === filter);
  const totalAh = sessions.reduce((a, s) => a + s.ah, 0);
  const name = (id: number) => (id ? state.catalog.find((b) => b.id === id)?.name ?? `Battery #${id}` : 'Unassigned');
  const ids = [...new Set(state.sessions.map((s) => s.batt))].sort((a, b) => a - b);

  const importLogs = async (files: FileList | null) => {
    if (!files?.length) return;
    let found = 0, added = 0;
    for (const f of Array.from(files)) {
      const r = pit.importLogText(await f.text());
      found += r.found;
      added += r.added;
    }
    notify(found ? `Found ${found} session${found === 1 ? '' : 's'} on the card, ${added} new.` : 'No finished sessions in those files.');
    if (logInput.current) logInput.current.value = '';
  };

  const restore = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      const r = pit.importLibrary(await files[0].text());
      notify(`Added ${r.batteries} batter${r.batteries === 1 ? 'y' : 'ies'} and ${r.sessions} session${r.sessions === 1 ? '' : 's'}.`);
    } catch (err) {
      notify((err as Error).message);
    }
    if (backupInput.current) backupInput.current.value = '';
  };

  const exportCsv = () => {
    const rows = [['left_rack', 'battery_id', 'battery', 'bay', 'ah', 'charge_min', 'came_back_v', 'rested_v', 'full', 'source']];
    for (const s of sessions) {
      rows.push([s.end, String(s.batt), name(s.batt), String(s.bay), s.ah.toFixed(3), String(s.chargeMin), s.v0 ? s.v0.toFixed(2) : '', s.restV ? s.restV.toFixed(2) : '', s.full ? '1' : '0', s.source]);
    }
    download('pit-battery-sessions.csv', rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n', 'text/csv');
  };

  return (
    <>
      <div className="view-head">
        <div>
          <h1>History</h1>
          <div className="sub">Every time a battery left the rack after charging. The monitor keeps the last 20 on its own and the SD card keeps everything.</div>
        </div>
      </div>

      <div className="row" style={{ marginBottom: 14 }}>
        <select className="select" style={{ width: 220 }} value={filter} onChange={(e) => setFilter(parseInt(e.target.value, 10))} aria-label="Battery">
          <option value={-1}>All batteries</option>
          {ids.map((id) => <option key={id} value={id}>{name(id)}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        <input ref={logInput} type="file" multiple accept=".txt,.TXT,.csv,.log" hidden onChange={(e) => void importLogs(e.target.files)} />
        <input ref={backupInput} type="file" accept=".json" hidden onChange={(e) => void restore(e.target.files)} />
        <button type="button" className="btn primary" onClick={() => logInput.current?.click()}>Import SD card logs…</button>
        <button type="button" className="btn" disabled={!sessions.length} onClick={exportCsv}>Export CSV</button>
        <button type="button" className="btn" onClick={() => download('pit-batteries-backup.json', pit.exportLibrary(), 'application/json')}>Back up…</button>
        <button type="button" className="btn" onClick={() => backupInput.current?.click()}>Restore…</button>
      </div>

      <div className="tiles" style={{ marginBottom: 14 }}>
        <div className="card tile"><div className="k">Sessions</div><div className="v">{sessions.length}</div></div>
        <div className="card tile"><div className="k">Charge put in</div><div className="v">{totalAh.toFixed(0)}<small>Ah</small></div></div>
        <div className="card tile"><div className="k">Average per session</div><div className="v">{sessions.length ? (totalAh / sessions.length).toFixed(2) : '–'}<small>Ah</small></div></div>
        <div className="card tile"><div className="k">Batteries seen</div><div className="v">{new Set(sessions.map((s) => s.batt)).size}</div></div>
      </div>

      <div className="card">
        {sessions.length ? (
          <SessionTable sessions={sessions} state={state} showBattery tall onDelete={(key) => pit.deleteSession(key)} />
        ) : (
          <div className="empty-note">
            <b>No sessions yet</b><br />
            They appear here when a battery is pulled while the app is connected, when the app reconnects and collects what it missed, or when you import the log files from the monitor's SD card.
          </div>
        )}
      </div>
    </>
  );
}
