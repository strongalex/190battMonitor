// The event and its data services, shared by the Monitor screen and Match
// Order's plan mode: API keys, which event, and the cart backups.
import { useEffect, useState } from 'react';
import { batteryStats, LEVEL_LABEL } from '../lib/health';
import { describeState } from '../lib/lights';
import { bayOf, PitState } from '../lib/pit';
import { planStore, PlanState } from '../lib/planStore';

export function ago(t: number | null): string {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  return m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function KeyRow({ plan, svc }: { plan: PlanState; svc: 'match13' | 'tba' }) {
  const [key, setKey] = useState('');
  const saved = svc === 'match13' ? plan.keySaved : plan.tbaKeySaved;
  const name = svc === 'match13' ? 'Match13' : 'The Blue Alliance';
  const what = svc === 'match13' ? 'forecasts, for the match plan' : 'match times, results and rankings';
  const where = svc === 'match13'
    ? <a href="https://www.match13.com/account" target="_blank" rel="noreferrer">match13.com account page</a>
    : <a href="https://www.thebluealliance.com/account" target="_blank" rel="noreferrer">thebluealliance.com account page</a>;
  if (saved) {
    return (
      <div className="row key-row">
        <span className="dot tone-ready" />
        <span style={{ flex: 1 }}><b>{name}</b> <span className="muted">· {what} · key saved</span></span>
        <button type="button" className="btn small quiet" onClick={() => void planStore.removeKey(svc)}>Remove</button>
      </div>
    );
  }
  return (
    <form className="key-row stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); void planStore.saveKey(key, svc).then((ok) => ok && setKey('')); }}>
      <div><b>{name}</b> <span className="muted">· {what}. Make a {svc === 'tba' ? 'read ' : ''}key on your {where}.</span></div>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder={svc === 'match13' ? 'm13_live_…' : 'Read API key'}
          value={key} onChange={(e) => setKey(e.target.value)} aria-label={`${name} key`} />
        <button type="submit" className="btn" disabled={!key.trim()}>Save key</button>
      </div>
    </form>
  );
}

export function KeysCard({ plan }: { plan: PlanState }) {
  if (!planStore.canCallMatch13) {
    return (
      <div className="card pad stack">
        <h2 style={{ margin: 0 }}>Match data</h2>
        <div className="muted">Match13 and The Blue Alliance only answer apps, not web pages, so live match data needs the desktop app. The sample event works here.</div>
      </div>
    );
  }
  return (
    <div className="card pad stack">
      <h2 style={{ margin: 0 }}>Match data <small>either works, both is best</small></h2>
      <KeyRow plan={plan} svc="match13" />
      <KeyRow plan={plan} svc="tba" />
      <div className="faint" style={{ fontSize: 11 }}>Keys are stored encrypted on this computer and only ever sent to their own service.</div>
    </div>
  );
}

export function EventCard({ plan }: { plan: PlanState }) {
  const s = plan.settings;
  const [eventKey, setEventKey] = useState(s.eventKey);
  useEffect(() => setEventKey(s.eventKey), [s.eventKey]);
  const live = planStore.canCallMatch13 && (plan.keySaved || plan.tbaKeySaved);
  const loaded = plan.data || plan.tba;

  if (plan.sample) {
    return (
      <div className="card pad row">
        <span className="chip accent">Sample event</span>
        <span className="muted" style={{ flex: 1 }}>Made-up matches for trying things out. Nothing here is real.</span>
        <button type="button" className="btn" onClick={() => planStore.closeSample()}>Close the sample</button>
      </div>
    );
  }

  return (
    <form className="card pad" onSubmit={(e) => { e.preventDefault(); void planStore.load(eventKey); }}>
      <div className="plan-event">
        <label className="field"><span>Team</span>
          <input className="input num" type="number" min={1} max={20000} value={s.team}
            onChange={(e) => planStore.update({ team: parseInt(e.target.value, 10) || 190 })} />
        </label>
        <label className="field grow"><span>Event key</span>
          <input className="input" list="plan-events" placeholder="2026mabos" spellCheck={false} value={eventKey}
            onChange={(e) => setEventKey(e.target.value.trim().toLowerCase())} />
          <datalist id="plan-events">{plan.events.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <button type="submit" className="btn primary" disabled={!live || plan.busy || !eventKey}>{plan.busy ? 'Loading…' : loaded ? 'Refresh' : 'Load event'}</button>
        <button type="button" className="btn" disabled={!live || plan.busy} onClick={() => void planStore.findEvents()}>Find {s.team}'s events</button>
        <button type="button" className="btn quiet" onClick={() => void planStore.openSample()}>Try a sample event</button>
      </div>
      <div className={`event-status${plan.offline && loaded ? ' offline' : ''}`}>
        {!loaded && 'The event key is the one The Blue Alliance uses: the year, then the event code.'}
        {loaded && plan.offline && `No connection · working from data saved ${ago(plan.lastOk)} · trying again every minute`}
        {loaded && !plan.offline && `Updated ${ago(plan.lastOk)} · refreshes every minute${plan.tba ? '' : ' · times are estimates without The Blue Alliance'}`}
        {plan.remaining ? ` · ${plan.remaining} Match13 requests left this minute` : ''}
      </div>
    </form>
  );
}

/** The cart backups: two batteries that stay out of the rotation for the event. */
export function BackupsCard({ plan, state }: { plan: PlanState; state: PitState }) {
  const s = plan.settings;
  const chosen = s.backups;
  const choices = state.catalog.filter((b) => !b.retired);
  const set = (slot: number, id: number) => {
    const next = [...chosen];
    next[slot] = id;
    planStore.update({ backups: [...new Set(next.filter((x) => x > 0))].slice(0, 2) });
  };
  return (
    <div className="card pad stack">
      <h2 style={{ margin: 0 }}>Cart backups <small>kept out of the rotation for the event</small></h2>
      {[0, 1].map((slot) => {
        const id = chosen[slot] ?? 0;
        const b = state.catalog.find((x) => x.id === id);
        const bay = id ? bayOf(state, id) : 0;
        const v = bay ? state.bays[bay - 1] : null;
        const stats = b ? batteryStats(b, state.sessions) : null;
        return (
          <div key={slot} className="backup-row">
            <span className="backup-slot">{slot + 1}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <select className="select" value={id} aria-label={`Cart backup ${slot + 1}`} onChange={(e) => set(slot, parseInt(e.target.value, 10))}>
                <option value={0}>None</option>
                {choices.filter((x) => x.id === id || !chosen.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              {b && (
                <div className="msub" style={{ marginTop: 3 }}>
                  <span className={`dot level-${stats!.level}`} style={{ width: 6, height: 6, marginRight: 5 }} />
                  {LEVEL_LABEL[stats!.level]} · {bay ? `in bay ${bay}, ${describeState(v?.state ?? null, v?.pct ?? 0, v?.fullMin ?? 0).label.toLowerCase()}` : 'on the cart'}
                </div>
              )}
            </div>
          </div>
        );
      })}
      <div className="faint" style={{ fontSize: 11 }}>
        Charge them before the event and leave them on the cart. The plan and suggested orders never use them. If one does get used, charge it in the rack and put it back.
      </div>
    </div>
  );
}
