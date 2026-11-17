// End-of-season report: one summary table, then a page per battery.
// Shown full screen, printed or saved as a PDF from here.
import { Logo } from '../components/Logo';
import { useState } from 'react';
import { formatWhen, LineChart } from '../components/ui';
import { Battery, batteryStats, BatteryStats, LEVEL_LABEL, LoadTest, StoredSession } from '../lib/health';
import { MatchRun } from '../lib/matchLog';
import { PitState } from '../lib/pit';
import { runsFor, usePlan } from '../lib/planStore';

interface Row {
  b: Battery;
  stats: BatteryStats;
  runs: MatchRun[];
  restEarly: number | null;
  restLate: number | null;
  irEarly: number | null;
  irLate: number | null;
  perMatch: number | null;
  verdict: 'Keep' | 'Watch' | 'Load test' | 'Retire?';
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function halves(xs: number[]): [number | null, number | null] {
  if (xs.length < 2) return [null, xs.length ? xs[0] : null];
  const half = Math.floor(xs.length / 2);
  return [mean(xs.slice(0, half)), mean(xs.slice(-Math.min(3, xs.length - half)))];
}

/** The latest CBA test in a few characters: capacity, else start voltage, and when. */
function cba(t: LoadTest | null): string {
  if (!t) return '–';
  const what = t.ah != null ? `${t.ah} Ah` : t.startV != null ? `${t.startV.toFixed(2)} V start` : '';
  return `${what}, ${t.date}`;
}

function rowFor(b: Battery, sessions: StoredSession[], runs: MatchRun[], year: number): Row {
  const stats = batteryStats(b, sessions, year);
  const [restEarly, restLate] = halves(stats.sessions.filter((s) => s.restV > 0).map((s) => s.restV));
  const [irEarly, irLate] = halves(stats.sessions.filter((s) => s.ir).map((s) => s.ir!));
  const mine = runs.filter((r) => r.batt === b.id);
  const used = mine.filter((r) => r.usedAh !== null && !r.inProgress).map((r) => r.usedAh!);
  const age = b.year ? year - b.year : 0;
  const verdict = stats.level === 'check' ? (age >= 4 ? 'Retire?' : 'Load test') : stats.level === 'watch' || age >= 4 ? 'Watch' : 'Keep';
  return { b, stats, runs: mine, restEarly, restLate, irEarly, irLate, perMatch: mean(used), verdict };
}

const v2 = (x: number | null) => (x === null ? '–' : x.toFixed(2));
const trend = (a: number | null, b: number | null, digits: number, unit: string) =>
  a === null || b === null ? (b === null ? '–' : `${b.toFixed(digits)} ${unit}`) : `${a.toFixed(digits)} → ${b.toFixed(digits)} ${unit}`;

export function ReportView({ state, onClose }: { state: PitState; onClose: () => void }) {
  const plan = usePlan();
  const [note, setNote] = useState<string | null>(null);
  const year = new Date().getFullYear();
  const runs = runsFor(plan, state);
  const rows = state.catalog.map((b) => rowFor(b, state.sessions, runs, year));
  const active = rows.filter((r) => !r.b.retired);
  const order: Record<Row['verdict'], number> = { 'Retire?': 0, 'Load test': 1, Watch: 2, Keep: 3 };
  active.sort((a, b) => order[a.verdict] - order[b.verdict] || a.b.name.localeCompare(b.b.name));
  const totalAh = state.sessions.reduce((a, s) => a + s.ah, 0);
  const dated = state.sessions.filter((s) => s.end).map((s) => s.end).sort();
  const name = `Team ${plan.settings.team} battery report ${new Date().toISOString().slice(0, 10)}`;

  const savePdf = async () => {
    const shell = window.pitShell;
    if (!shell?.savePdf) {
      window.print();
      return;
    }
    const path = await shell.savePdf(name);
    setNote(path ? `Saved to ${path}` : null);
  };

  const points = (sessions: StoredSession[], pick: (s: StoredSession) => number) =>
    sessions.filter((s) => pick(s) > 0).map((s, k) => ({ x: s.end ? new Date(s.end).getTime() : k, y: pick(s), label: formatWhen(s.end) }));

  return (
    <div className="report">
      <div className="report-bar no-print">
        <b>Season report</b>
        <span className="muted">{note ?? 'Check it over, then save it as a PDF or print it.'}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn primary" onClick={() => void savePdf()}>Save as PDF</button>
        <button type="button" className="btn" onClick={() => window.print()}>Print</button>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>

      <div className="report-page">
        <header className="report-head">
          <Logo size={52} title="Gompei Power" />
          <div>
            <h1>Gompei Power season report</h1>
            <div className="report-sub">
              Team {plan.settings.team} · {new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
              {dated.length > 0 && ` · charge logs from ${formatWhen(dated[0]).split(' · ')[0]} to ${formatWhen(dated[dated.length - 1]).split(' · ')[0]}`}
            </div>
          </div>
        </header>

        <div className="report-tiles">
          <div><span>Batteries in service</span><b>{active.length}</b></div>
          <div><span>Charges logged</span><b>{state.sessions.length}</b></div>
          <div><span>Charge put in</span><b>{totalAh.toFixed(0)} Ah</b></div>
          <div><span>Matches tracked</span><b>{runs.length}</b></div>
          <div><span>Need a look</span><b>{active.filter((r) => r.verdict !== 'Keep').length}</b></div>
        </div>

        <h2>Every battery</h2>
        <table className="report-table">
          <thead>
            <tr>
              <th>Battery</th><th>Since</th><th className="r">Charges</th><th className="r">Charge put in</th><th className="r">Used per match</th>
              <th>Resting voltage</th><th>Resistance</th><th>CBA test</th><th>Health</th><th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {active.map((r) => (
              <tr key={r.b.id}>
                <td><b>{r.b.name}</b></td>
                <td>{r.b.year ?? '–'}</td>
                <td className="r">{r.stats.charges}</td>
                <td className="r">{r.stats.totalAh.toFixed(1)} Ah</td>
                <td className="r">{r.perMatch === null ? '–' : `${v2(r.perMatch)} Ah`}</td>
                <td>{trend(r.restEarly, r.restLate, 2, 'V')}</td>
                <td>{trend(r.irEarly, r.irLate, 0, 'mΩ')}</td>
                <td>{cba(r.stats.lastTest)}</td>
                <td>{LEVEL_LABEL[r.stats.level]}</td>
                <td><span className={`verdict v-${r.verdict.replace(/[^a-z]/gi, '').toLowerCase()}`}>{r.verdict}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="report-note">
          Verdicts come from the charge logs (falling resting voltage, rising resistance, coming back low, never finishing, age) and the latest
          CBA test entered for each battery. The monitor never loads a battery, so run a CBA test before retiring one. Resistance is measured roughly, at the start
          of each charge, and includes the leads; compare a battery with its own past.
        </p>
      </div>

      {active.map((r) => (
        <div className="report-page" key={r.b.id}>
          <header className="report-bhead">
            <h2>{r.b.name}</h2>
            <span className={`verdict v-${r.verdict.replace(/[^a-z]/gi, '').toLowerCase()}`}>{r.verdict}</span>
            <span style={{ flex: 1 }} />
            <span className="report-sub">ID {r.b.id}{r.b.year ? ` · in service since ${r.b.year}` : ''}</span>
          </header>
          {r.b.notes && <p className="report-notes">{r.b.notes}</p>}
          <div className="report-tiles">
            <div><span>Charges</span><b>{r.stats.charges}</b></div>
            <div><span>Charge put in</span><b>{r.stats.totalAh.toFixed(1)} Ah</b></div>
            <div><span>Matches tracked</span><b>{r.runs.length}</b></div>
            <div><span>Used per match</span><b>{r.perMatch === null ? '–' : `${v2(r.perMatch)} Ah`}</b></div>
            <div><span>Last rested at</span><b>{v2(r.stats.lastRestV)} V</b></div>
            <div><span>Last CBA test</span><b>{cba(r.stats.lastTest)}</b></div>
          </div>
          <div className="report-signals">
            <b>{LEVEL_LABEL[r.stats.level]}</b>
            {r.stats.signals.length ? r.stats.signals.map((s) => <div key={s.title}>• {s.title}: {s.detail}</div>) : <div>Nothing in the logs stands out.</div>}
          </div>
          {(r.b.tests?.length ?? 0) > 0 && (
            <table className="report-table report-cba">
              <thead><tr><th>CBA test</th><th className="r">Capacity</th><th className="r">Start</th><th className="r">End</th><th>Note</th></tr></thead>
              <tbody>
                {[...r.b.tests!].sort((a, b) => (a.date < b.date ? 1 : -1)).map((t, k) => (
                  <tr key={k}>
                    <td>{t.date}</td>
                    <td className="r">{t.ah != null ? `${t.ah} Ah` : '–'}</td>
                    <td className="r">{t.startV != null ? `${t.startV.toFixed(2)} V` : '–'}</td>
                    <td className="r">{t.endV != null ? `${t.endV.toFixed(2)} V` : '–'}</td>
                    <td>{t.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="report-charts">
            <div><div className="t">Resting voltage, an hour after full</div><LineChart points={points(r.stats.sessions, (s) => s.restV)} unit="V" height={130} empty="Not measured" /></div>
            <div><div className="t">Resistance at the start of charging</div><LineChart points={points(r.stats.sessions, (s) => s.ir ?? 0)} unit="mΩ" digits={0} height={130} empty="Not measured" /></div>
            <div><div className="t">Voltage when it came back</div><LineChart points={points(r.stats.sessions, (s) => s.v0)} unit="V" height={130} empty="Not measured" /></div>
            <div><div className="t">Charge put in per charge</div><LineChart points={points(r.stats.sessions.filter((s) => s.chargeMin >= 5), (s) => s.ah)} unit="Ah" zero height={130} empty="No charges logged" /></div>
          </div>
        </div>
      ))}
    </div>
  );
}
