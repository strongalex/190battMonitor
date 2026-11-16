// Tables shared by the Batteries and History screens.
import { formatWhen, volts } from './ui';
import type { StoredSession } from '../lib/health';
import type { MatchRun } from '../lib/matchLog';
import type { PitState } from '../lib/pit';

export function SessionTable({ sessions, state, showBattery, onDelete, tall }: { sessions: StoredSession[]; state: PitState; showBattery?: boolean; onDelete?: (key: string) => void; tall?: boolean }) {
  const name = (id: number) => (id ? state.catalog.find((b) => b.id === id)?.name ?? `Battery #${id}` : 'Unassigned');
  return (
    <div className={`table-wrap${tall ? ' tall' : ''}`}>
      <table className="t">
        <thead>
          <tr>
            <th>Left the rack</th>
            {showBattery && <th>Battery</th>}
            <th>Bay</th>
            <th className="r">Charge put in</th>
            <th className="r">Time charging</th>
            <th className="r">Came back at</th>
            <th className="r">Rested at</th>
            <th className="r">Resistance</th>
            <th>Finished</th>
            {onDelete && <th />}
          </tr>
        </thead>
        <tbody>
          {[...sessions].reverse().map((s) => (
            <tr key={s.key}>
              <td>{formatWhen(s.end)}</td>
              {showBattery && <td>{name(s.batt)}</td>}
              <td>{s.bay}</td>
              <td className="r">{s.ah.toFixed(2)} Ah</td>
              <td className="r">{s.chargeMin} min</td>
              <td className={`r${s.v0 > 0 ? '' : ' dim'}`}>{volts(s.v0)}{s.v0 > 0 ? ' V' : ''}</td>
              <td className={`r${s.restV > 0 ? '' : ' dim'}`}>{volts(s.restV)}{s.restV > 0 ? ' V' : ''}</td>
              <td className={`r${s.ir ? '' : ' dim'}`}>{s.ir ? `${s.ir} mΩ` : '–'}</td>
              <td>{s.full ? 'Full' : 'Pulled early'}</td>
              {onDelete && <td className="r"><button type="button" className="btn small quiet" onClick={() => onDelete(s.key)}>Remove</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Each match we played, the battery that ran it, and what it took out of it. */
export function MatchRunsTable({ runs, state, showBattery = true }: { runs: MatchRun[]; state: PitState; showBattery?: boolean }) {
  const name = (id: number) => state.catalog.find((b) => b.id === id)?.name ?? `Battery #${id}`;
  return (
    <div className="table-wrap tall">
      <table className="t">
        <thead>
          <tr>
            <th>Match</th>
            <th>Played</th>
            {showBattery && <th>Battery</th>}
            <th className="r">Charge used</th>
            <th className="r">Came back at</th>
            <th className="r">Resistance</th>
          </tr>
        </thead>
        <tbody>
          {[...runs].reverse().map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td>{formatWhen(localIso(r.at))}</td>
              {showBattery && <td>{name(r.batt)}</td>}
              <td className={`r${r.usedAh === null ? ' dim' : ''}`}>
                {r.usedAh === null ? 'Not back yet' : `${r.usedAh.toFixed(2)} Ah${r.inProgress ? ' so far' : ''}`}
              </td>
              <td className={`r${r.cameBackV ? '' : ' dim'}`}>{volts(r.cameBackV)}{r.cameBackV ? ' V' : ''}</td>
              <td className={`r${r.ir ? '' : ' dim'}`}>{r.ir ? `${r.ir} mΩ` : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function localIso(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => (n < 10 ? '0' + n : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}
