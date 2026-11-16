import { useEffect, useMemo, useState } from 'react';
import { barInput, Icon, LedBar, Switch } from '../components/ui';
import { LEVEL_LABEL } from '../lib/health';
import { describeState } from '../lib/lights';
import { bayOf, PitState } from '../lib/pit';
import { OurMatch, Plan, PLAYOFF_BREAK_MIN, Strength } from '../lib/plan';
import { planFor, planStore, PlanState, usePlan } from '../lib/planStore';

function when(minutes: number): string {
  if (minutes <= 0) return 'Up next';
  if (minutes < 60) return `≈ ${minutes} min`;
  const rounded = Math.round(minutes / 5) * 5;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m ? `≈ ${h}h ${m}m` : `≈ ${h}h`;
}

function ago(t: number | null): string {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`;
}

function WinChance({ p }: { p: number }) {
  const pct = Math.round(p * 100);
  const tone = p < 0.35 ? 'hard' : p < 0.65 ? 'even' : 'easy';
  return (
    <div className="winchance" title={`${pct}% chance to win, from Match13's forecast`}>
      <div className={`meter ${tone}`}><span style={{ width: `${pct}%` }} /></div>
      <span className="num">{pct}%</span>
    </div>
  );
}

function StrengthBar({ s }: { s: Strength }) {
  return (
    <div className="meter strength" aria-label={`Strength ${s.score} of 100`}>
      <span style={{ width: `${s.score}%` }} />
    </div>
  );
}

function KeyCard({ plan }: { plan: PlanState }) {
  const [key, setKey] = useState('');
  if (!planStore.canCallMatch13) {
    return (
      <div className="card pad stack">
        <h2 style={{ margin: 0 }}>Match13</h2>
        <div className="muted">Match13 only answers apps, not web pages, so live match data needs the desktop app. The sample event works here.</div>
      </div>
    );
  }
  if (plan.keySaved) {
    return (
      <div className="card pad row">
        <span className="dot tone-ready" />
        <span style={{ flex: 1 }}>Match13 API key saved on this computer</span>
        <button type="button" className="btn small quiet" onClick={() => void planStore.removeKey()}>Remove</button>
      </div>
    );
  }
  return (
    <form className="card pad stack" onSubmit={(e) => { e.preventDefault(); void planStore.saveKey(key).then((ok) => ok && setKey('')); }}>
      <h2 style={{ margin: 0 }}>Connect to Match13</h2>
      <div className="muted">
        Make an API key on your <a href="https://www.match13.com/account" target="_blank" rel="noreferrer">match13.com account page</a> and paste it here.
        It is stored encrypted on this computer and only sent to Match13.
      </div>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder="m13_live_…" value={key} onChange={(e) => setKey(e.target.value)} />
        <button type="submit" className="btn primary" disabled={!key.trim()}>Save key</button>
      </div>
    </form>
  );
}

function EventCard({ plan }: { plan: PlanState }) {
  const s = plan.settings;
  const [eventKey, setEventKey] = useState(s.eventKey);
  useEffect(() => setEventKey(s.eventKey), [s.eventKey]);
  const live = planStore.canCallMatch13 && plan.keySaved;

  if (plan.sample) {
    return (
      <div className="card pad row">
        <span className="chip accent">Sample event</span>
        <span className="muted" style={{ flex: 1 }}>Made-up matches for trying the planner. Nothing here is real.</span>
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
        <button type="submit" className="btn primary" disabled={!live || plan.busy || !eventKey}>{plan.busy ? 'Loading…' : plan.data ? 'Refresh' : 'Load matches'}</button>
        <button type="button" className="btn" disabled={!live || plan.busy} onClick={() => void planStore.findEvents()}>Find {s.team}'s events</button>
      </div>
      <div className="faint" style={{ fontSize: 11, marginTop: 8 }}>
        {plan.data ? `Loaded ${ago(plan.loadedAt)} · refreshes every 2 minutes` : 'The event key is the one The Blue Alliance uses: the year, then the event code.'}
        {plan.remaining ? ` · ${plan.remaining} Match13 requests left this minute` : ''}
      </div>
    </form>
  );
}

function MatchRow({ m, plan, state, minutes }: { m: OurMatch; plan: Plan; state: PitState; minutes: number }) {
  const pick = plan.picks.get(m.key);
  const battery = pick?.battery ? state.catalog.find((b) => b.id === pick.battery) : null;
  const strength = pick?.battery ? plan.strengths.find((s) => s.id === pick.battery) : null;
  const bay = pick?.battery ? bayOf(state, pick.battery) : 0;
  const view = bay ? state.bays[bay - 1] : null;
  return (
    <tr>
      <td>
        <div className="mname">{m.label}</div>
        <div className="msub">{when(minutes)}</div>
      </td>
      <td>
        <span className={`alliance ${m.alliance}`}>{m.alliance === 'red' ? 'Red' : 'Blue'}</span>
        <div className="msub num">with {m.partners.join(', ')}</div>
      </td>
      <td><WinChance p={m.winChance} /></td>
      <td className="r num">{Math.round(m.ourScore)}–{Math.round(m.theirScore)}</td>
      <td>
        <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
          {bay > 0 && <LedBar input={barInput(state, bay)} small />}
          <div style={{ minWidth: 0 }}>
            <select className="select plan-pick" aria-label={`Battery for ${m.label}`} value={pick?.locked ? pick.battery ?? '' : ''}
              onChange={(e) => planStore.setLock(m.key, e.target.value ? parseInt(e.target.value, 10) : null)}>
              <option value="">{pick?.locked ? 'Back to automatic' : battery ? `${battery.name} (auto)` : 'No battery'}</option>
              {plan.strengths.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.score}</option>)}
            </select>
            <div className="msub">
              {battery ? (bay ? `Bay ${bay} · ${describeState(view?.state ?? null, view?.pct ?? 0, view?.fullMin ?? 0).label.toLowerCase()}` : 'Not in the rack') : ''}
              {strength && !pick?.locked ? ` · strength ${strength.score}` : ''}
              {pick?.locked ? ' · chosen by hand' : ''}
            </div>
          </div>
        </div>
        {pick?.warning && <div className="plan-warn">{pick.warning}</div>}
        {strength?.level === 'check' && <div className="plan-warn">Its logs say to load test it before a match</div>}
      </td>
    </tr>
  );
}

export function PlanView({ state }: { state: PitState }) {
  const planState = usePlan();
  const s = planState.settings;
  const [showPlayed, setShowPlayed] = useState(false);
  useEffect(() => { void planStore.checkKey(); }, []);

  // a minute tick keeps "loaded 3 min ago" honest
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const plan = useMemo(() => planFor(planState, state), [planState, state]);
  const next = plan?.upcoming[0];
  const nextPick = next ? plan?.picks.get(next.key) : null;
  const nextBattery = nextPick?.battery ? state.catalog.find((b) => b.id === nextPick.battery) : null;
  const notInRack = plan ? [...plan.uses.keys()].filter((id) => !bayOf(state, id)) : [];
  const rackMatches = plan && state.conn === 'on' && plan.rack.map((i) => i.bay).join(',') === state.order.items.map((i) => i.bay).join(',');

  return (
    <>
      <div className="view-head">
        <div>
          <h1>Battery Plan</h1>
          <div className="sub">The strongest batteries go to the hardest matches, using Match13's forecast for each match.</div>
        </div>
        <span className="grow" />
        <div className="head-actions">
          {!planState.sample && <button type="button" className="btn" onClick={() => void planStore.openSample()}>Try a sample event</button>}
        </div>
      </div>

      <div className="stack" style={{ gap: 12, marginBottom: 14 }}>
        {!planState.sample && <KeyCard plan={planState} />}
        <EventCard plan={planState} />
        {planState.error && <div className="card pad plan-error">{planState.error}</div>}
      </div>

      {plan && (
        <div className="plan-layout">
          <div className="stack" style={{ gap: 14, minWidth: 0 }}>
            {next ? (
              <div className="card banner">
                {nextBattery && bayOf(state, nextBattery.id) > 0 && <LedBar input={barInput(state, bayOf(state, nextBattery.id))} small />}
                <div>
                  <div className="muted" style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                    Our next match · {next.label} · {when(plan.minutes.get(next.key) ?? 0).toLowerCase()}
                  </div>
                  <div className="big">
                    {nextBattery ? `Use ${nextBattery.name}${bayOf(state, nextBattery.id) ? ` from bay ${bayOf(state, nextBattery.id)}` : ''}` : 'No battery planned'}
                  </div>
                </div>
                <span style={{ flex: 1 }} />
                <WinChance p={next.winChance} />
              </div>
            ) : (
              <div className="card banner"><div className="big">No matches left for {s.team} at {plan.view.eventKey}</div></div>
            )}

            <div className="card">
              <div className="card-head">
                <h2>Matches <small className="muted" style={{ fontWeight: 400 }}>{plan.upcoming.length} to go · {plan.played.length} played</small></h2>
                {plan.played.length > 0 && (
                  <button type="button" className="btn small quiet" onClick={() => setShowPlayed(!showPlayed)}>{showPlayed ? 'Hide played' : 'Show played'}</button>
                )}
              </div>
              <div className="table-wrap tall">
                <table className="t plan-table">
                  <thead>
                    <tr>
                      <th>Match</th>
                      <th>Alliance</th>
                      <th>Win chance</th>
                      <th className="r">Forecast</th>
                      <th>Battery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showPlayed && plan.played.map((m) => (
                      <tr key={m.key} className="played">
                        <td><div className="mname">{m.label}</div><div className="msub">Played</div></td>
                        <td><span className={`alliance ${m.alliance}`}>{m.alliance === 'red' ? 'Red' : 'Blue'}</span></td>
                        <td><WinChance p={m.winChance} /></td>
                        <td className="r num">{Math.round(m.ourScore)}–{Math.round(m.theirScore)}</td>
                        <td className="msub">–</td>
                      </tr>
                    ))}
                    {plan.upcoming.map((m) => <MatchRow key={m.key} m={m} plan={plan} state={state} minutes={plan.minutes.get(m.key) ?? 0} />)}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="faint" style={{ fontSize: 11 }}>
              Times are estimates: {s.cycleMin} minutes a match, plus {PLAYOFF_BREAK_MIN} minutes before playoffs. Playoff matches appear once Match13 has them.
            </div>
          </div>

          <div className="stack" style={{ gap: 14 }}>
            <div className="card pad stack">
              <h2 style={{ margin: 0 }}>On the rack</h2>
              {state.conn === 'on' ? (
                <>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {plan.rack.length
                      ? `Sets the match order to ${plan.rack.length} batter${plan.rack.length === 1 ? 'y' : 'ies'} in the order they are next needed, and turns the order lights on.`
                      : 'None of the planned batteries are in the rack.'}
                  </div>
                  <div className="row">
                    <button type="button" className="btn primary" disabled={!plan.rack.length || !!rackMatches} onClick={() => void planStore.putOnRack()}>
                      {rackMatches ? 'The rack matches the plan' : 'Put the plan on the rack'}
                    </button>
                  </div>
                  <div className="switch-row" style={{ paddingBottom: 0 }}>
                    <div className="text">
                      <div className="title">Keep the rack in step</div>
                      <div className="hint">Update the rack's order whenever the plan changes, such as after each match.</div>
                    </div>
                    <Switch label="Keep the rack in step" on={s.follow} onChange={(v) => planStore.update({ follow: v })} />
                  </div>
                </>
              ) : (
                <div className="muted" style={{ fontSize: 12 }}>Connect to the monitor to light up the plan on the rack. Without it, every battery is planned as if it were fully charged.</div>
              )}
              {notInRack.length > 0 && state.conn === 'on' && (
                <div className="plan-warn">
                  Not in the rack: {notInRack.map((id) => state.catalog.find((b) => b.id === id)?.name ?? `#${id}`).join(', ')}.
                  {' '}They are planned as needing a full charge.
                </div>
              )}
            </div>

            <div className="card pad stack">
              <h2 style={{ margin: 0 }}>How to plan</h2>
              <div className="segmented" role="radiogroup" aria-label="Which matches get the strongest batteries">
                <button type="button" role="radio" aria-checked={s.ranking === 'hardest'} className={s.ranking === 'hardest' ? 'on' : ''} onClick={() => planStore.update({ ranking: 'hardest' })}>Hardest first</button>
                <button type="button" role="radio" aria-checked={s.ranking === 'closest'} className={s.ranking === 'closest' ? 'on' : ''} onClick={() => planStore.update({ ranking: 'closest' })}>Closest first</button>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {s.ranking === 'hardest'
                  ? 'The lower our chance to win, the stronger the battery.'
                  : 'Matches nearest a coin flip get the strongest batteries, since that is where a battery can change the result.'}
              </div>
              <div className="switch-row">
                <div className="text">
                  <div className="title">Playoffs come first</div>
                  <div className="hint">Every playoff match outranks every qual.</div>
                </div>
                <Switch label="Playoffs come first" on={s.playoffsFirst} onChange={(v) => planStore.update({ playoffsFirst: v })} />
              </div>
              <div className="plan-numbers">
                <label className="field"><span>Minutes per match</span>
                  <input className="input num" type="number" min={3} max={30} value={s.cycleMin}
                    onChange={(e) => planStore.update({ cycleMin: Math.min(30, Math.max(3, parseInt(e.target.value, 10) || 7)) })} />
                </label>
                <label className="field"><span>Recharge time, minutes</span>
                  <input className="input num" type="number" min={15} max={240} value={s.rechargeMin}
                    onChange={(e) => planStore.update({ rechargeMin: Math.min(240, Math.max(15, parseInt(e.target.value, 10) || 75)) })} />
                </label>
              </div>
            </div>

            <div className="card">
              <div className="card-head"><h2>Battery strength</h2></div>
              {plan.strengths.length === 0 ? (
                <div className="empty-note">Add your batteries on the Batteries screen first.</div>
              ) : (
                <div className="list">
                  {plan.strengths.map((b, k) => {
                    const out = s.excluded.includes(b.id);
                    return (
                      <div key={b.id} className={`item strength-item${out ? ' is-used' : ''}`}>
                        <span className="rank">{k + 1}</span>
                        <div className="who">
                          <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                            <span className="name">{b.name}</span>
                            <span className={`dot level-${b.level}`} title={LEVEL_LABEL[b.level]} />
                            <span style={{ flex: 1 }} />
                            <span className="num muted" style={{ fontSize: 12 }}>{b.score}</span>
                          </div>
                          <StrengthBar s={b} />
                          <div className="where">{out ? 'Left out of the plan' : `${plan.uses.get(b.id) ?? 0} match${plan.uses.get(b.id) === 1 ? '' : 'es'} · ${b.why}`}</div>
                        </div>
                        <Switch label={`Use ${b.name} in the plan`} on={!out} onChange={() => planStore.toggleExcluded(b.id)} />
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="faint" style={{ fontSize: 11, padding: '0 14px 12px' }}>
                Strength comes from the charge logs: health signals, resting voltage, and age. A load tester is still the real test.
              </div>
            </div>
          </div>
        </div>
      )}

      {!plan && !planState.busy && (
        <div className="card empty-note">
          <b>No event loaded</b><br />
          Load an event to see {s.team}'s matches, how hard each one looks, and which battery to use for each.
          {!planState.sample && <><br /><button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void planStore.openSample()}><Icon name="plan" size={14} />Try a sample event</button></>}
        </div>
      )}
    </>
  );
}
