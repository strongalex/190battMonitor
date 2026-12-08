// TV mode: a full-screen pit display. Tabs next to the logo switch between
// the current match, the whole rack, the schedule and the rankings.
import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { Logo } from '../components/Logo';
import { barInput, LedBar } from '../components/ui';
import { BayDetails, HoverCard } from '../components/BayDetails';
import { EventMatch, ourWinChance } from '../lib/eventInfo';
import { describeState } from '../lib/lights';
import { batteryLabel, PitState } from '../lib/pit';
import { eventFor, planStore, usePlan } from '../lib/planStore';
import { NUM_BAYS } from '../lib/protocol';
import { load, save } from '../lib/storage';
import { embedUrl, parseStreamLink, Stream, watchUrl } from '../lib/streams';

type Theme = '190' | 'pf';
type Tab = 'current' | 'rack' | 'schedule' | 'rankings';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'current', label: 'Current', icon: 'M3 5h18v12H3zM8 21h8M12 17v4' },
  { id: 'rack', label: 'Rack', icon: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18' },
  { id: 'schedule', label: 'Schedule', icon: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 14h3M8 17h3M13 14h3' },
  { id: 'rankings', label: 'Rankings', icon: 'M4 20V12h4v8M10 20V6h4v14M16 20v-5h4v5' },
];

/** What extra numbers TV mode shows. Each can be switched off. */
interface Show {
  win: boolean;       // win chance
  forecast: boolean;  // predicted scores
  xp: boolean;        // Match13 xP ratings
}
const SHOW_DEFAULT: Show = { win: true, forecast: true, xp: true };

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

function countdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

const at = (t: number | null) => (t ? new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

/** Q44, P3-2, F1: short enough for the track under the stream. */
function shortLabel(m: EventMatch): string {
  const { level, set, num } = m.id;
  if (level === 'qm') return `Q${num}`;
  if (level === 'f') return `F${num}`;
  if (level === 'sf') return `P${set}${num > 1 ? `-${num}` : ''}`;
  return `${level.toUpperCase()}${set}-${num}`;
}

/** Streams listed for the event on The Blue Alliance, plus pasted links saved per event. */
function useStreams(eventKey: string, listed: Stream[]) {
  const [custom, setCustom] = useState<Stream[]>(() => load<Stream[]>(`pit190.streams.${eventKey}`, []));
  const [pick, setPick] = useState(0);
  useEffect(() => { setCustom(load<Stream[]>(`pit190.streams.${eventKey}`, [])); setPick(0); }, [eventKey]);
  const all = [...listed, ...custom];
  const index = Math.max(0, Math.min(pick, all.length - 1));
  const add = (found: Stream) => {
    const next = [...custom.filter((c) => c.id !== found.id), found];
    setCustom(next);
    save(`pit190.streams.${eventKey}`, next);
    setPick(listed.length + next.length - 1);
  };
  return { all, index, current: all[index] as Stream | undefined, setPick, add };
}

function StreamFrame({ s }: { s: Stream | undefined }) {
  const desktop = !!window.pitShell;
  return (
    <section className="tv-video" aria-label="Event livestream">
      {!s ? (
        <div className="tv-video-none">
          <b>No livestream yet</b>
          <span>Streams listed for the event on The Blue Alliance show here. Or add a YouTube or Twitch link at the bottom.</span>
        </div>
      ) : s.kind === 'twitch' && desktop ? (
        <div className="tv-video-none">
          <b>{s.label}</b>
          <span>Twitch does not play inside apps, so it opens in a window of its own.</span>
          <button type="button" className="tv-btn" onClick={() => window.pitShell?.openStream?.(watchUrl(s))}>Open the stream</button>
        </div>
      ) : (
        <iframe key={`${s.kind}${s.id}`} src={embedUrl(s)} title="Livestream" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      )}
    </section>
  );
}

function StreamControls({ streams }: { streams: ReturnType<typeof useStreams> }) {
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState('');
  const [bad, setBad] = useState(false);
  const s = streams.current;
  const add = () => {
    const found = parseStreamLink(link);
    if (!found) { setBad(true); return; }
    streams.add(found);
    setAdding(false);
    setLink('');
    setBad(false);
  };
  if (adding) {
    return (
      <form className="tv-stream-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className={`tv-input${bad ? ' bad' : ''}`} autoFocus placeholder="Paste a YouTube or Twitch link" value={link} onChange={(e) => { setLink(e.target.value); setBad(false); }} />
        <button type="submit" className="tv-btn">Add</button>
        <button type="button" className="tv-btn" onClick={() => setAdding(false)}>Cancel</button>
      </form>
    );
  }
  return (
    <>
      {streams.all.length > 1 && (
        <select className="tv-select" value={streams.index} onChange={(e) => streams.setPick(parseInt(e.target.value, 10))} aria-label="Stream">
          {streams.all.map((x, k) => <option key={`${x.kind}${x.id}`} value={k}>{x.label}</option>)}
        </select>
      )}
      <button type="button" className="tv-btn" onClick={() => setAdding(true)}>Add a stream</button>
      {s && window.pitShell && <button type="button" className="tv-btn" onClick={() => window.pitShell?.openStream?.(watchUrl(s))}>Pop out</button>}
    </>
  );
}

export function TvView({ state }: { state: PitState }) {
  const plan = usePlan();
  const [now, setNow] = useState(Date.now());
  const [big, setBig] = useState(() => load<boolean>('pit190.tvBig', false));
  const [theme, setTheme] = useState<Theme>(() => (load<Theme>('pit190.tvTheme', '190') === 'pf' ? 'pf' : '190'));
  const [tab, setTab] = useState<Tab>(() => {
    const t = load<Tab>('pit190.tvTab', 'current');
    return TABS.some((x) => x.id === t) ? t : 'current';
  });
  const [show, setShow] = useState<Show>(() => ({ ...SHOW_DEFAULT, ...load<Partial<Show>>('pit190.tvShow', {}) }));
  const [showMenu, setShowMenu] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>(() => load<string[]>('pit190.dismissed', []));
  const listRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const team = plan.settings.team;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const onFull = () => setFull(document.fullscreenElement === hostRef.current);
    // the desktop app does not leave full screen on Esc by itself
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && document.fullscreenElement) void document.exitFullscreen(); };
    document.addEventListener('fullscreenchange', onFull);
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(t); document.removeEventListener('fullscreenchange', onFull); window.removeEventListener('keydown', onKey); };
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void hostRef.current?.requestFullscreen().catch(() => undefined);
  };

  const info = useMemo(() => eventFor(plan, now), [plan, Math.floor(now / 15000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const streams = useStreams(info?.eventKey ?? '', plan.tba?.streams ?? []);

  // keep the match on the field near the top of the schedule, also when the screen changes size
  const onFieldKey = info?.onField?.key;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const scroll = () => {
      const row = list.querySelector('[data-onfield="1"]') as HTMLElement | null;
      const prev = row?.previousElementSibling as HTMLElement | null;
      const head = list.querySelector('thead')?.offsetHeight ?? 0;
      if (row) list.scrollTo({ top: Math.max(0, (prev ?? row).offsetTop - head), behavior: 'smooth' });
    };
    scroll();
    const ro = new ResizeObserver(scroll);
    ro.observe(list);
    return () => ro.disconnect();
  }, [onFieldKey, tab]);

  const next = info?.next ?? null;
  const toGo = next?.time ? next.time - now : null;
  const nextBay = next ? planStore.bayFor(next.key) : state.order.next;
  const nextBattery = nextBay ? batteryLabel(state, nextBay) : null;
  const nextView = nextBay ? state.bays[nextBay - 1] : null;
  const live = state.conn === 'on';
  const backups = plan.settings.backups;
  const onField = info?.onField ?? null;
  const onDeck = info?.hasQueue ? info.onDeck ?? null : onField ? info?.matches[onField.index + 1] ?? null : null;
  const queuing = info?.nowQueuing ?? null;
  const ahead = next && onField ? next.index - onField.index : null;
  const then = next ? info?.ours.find((m) => !m.played && m.index > next.index) ?? null : null;
  const thenBay = then ? planStore.bayFor(then.key) : 0;
  const win = next && show.win ? ourWinChance(next) : null;

  // is each service answering? green when fresh, yellow when late, red when not answering
  const ago = (t: number) => { const s = Math.round((now - t) / 1000); return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  const svc = (name: string, keyed: boolean | null, okAt: number | null, every: number) => {
    if (!keyed) return { name, st: 'off', tip: `${name}: no key saved` };
    if (!info) return { name, st: 'off', tip: `${name}: no event loaded` };
    if (okAt && now - okAt < every * 3) return { name, st: 'ok', tip: `${name}: updated ${ago(okAt)}` };
    return { name, st: okAt ? 'late' : 'down', tip: okAt ? `${name}: last update ${ago(okAt)}` : `${name}: no answer yet` };
  };
  const services = [
    { name: 'Rack', st: live ? 'ok' : 'down', tip: live ? (state.demo ? 'Demo rack' : 'Rack connected') : 'Rack not connected' },
    svc('Match13', plan.keySaved || plan.sample, plan.okAt.match13, 60000),
    svc('TBA', plan.tbaKeySaved || plan.sample, plan.okAt.tba, 60000),
    svc('Nexus', plan.nexusKeySaved || plan.sample, plan.okAt.nexus, 15000),
  ];

  const pickTab = (t: Tab) => { setTab(t); save('pit190.tvTab', t); };
  const toggleBig = () => { setBig(!big); save('pit190.tvBig', !big); };
  const pickTheme = (t: Theme) => { setTheme(t); save('pit190.tvTheme', t); };
  const toggleShow = (k: keyof Show) => {
    const nextShow = { ...show, [k]: !show[k] };
    setShow(nextShow);
    save('pit190.tvShow', nextShow);
  };

  // announcements and parts requests from Nexus, newest first, minus dismissed ones
  const notes = [
    ...(info?.announcements ?? []).map((n) => ({ ...n, kind: 'announcement' as const })),
    ...(info?.partsRequests ?? []).map((n) => ({ ...n, kind: 'parts' as const })),
  ].sort((a, b) => (b.postedTime ?? 0) - (a.postedTime ?? 0));
  const fresh = notes.filter((n) => !dismissed.includes(n.id));
  const dismiss = (ids: string[]) => {
    const nextIds = [...new Set([...dismissed, ...ids])].slice(-300);
    setDismissed(nextIds);
    save('pit190.dismissed', nextIds);
  };

  // the big countdown: to the queue call with Nexus, otherwise to the match
  const cd: { label: string; value: string; urgent: boolean; word?: boolean } | null = (() => {
    if (!next) return null;
    if (info?.hasQueue) {
      if (next.status === 'On deck') return { label: 'Our match is', value: 'On deck', urgent: true, word: true };
      if (next.status === 'Now queuing') return { label: 'Go to queuing', value: 'Now', urgent: true, word: true };
      if (next.queueTime) {
        const d = next.queueTime - now;
        return d <= 0 ? { label: 'Go to queuing', value: 'Now', urgent: true, word: true } : { label: 'Queue in', value: countdown(d), urgent: d < 5 * 60000 };
      }
      if (next.queueSoon) return { label: 'Queuing', value: 'Soon', urgent: false, word: true };
    }
    if (toGo === null) return null;
    if (toGo <= 0) return { label: 'Our match', value: 'Now', urgent: true, word: true };
    return { label: info?.hasTimes ? 'Match in' : 'Match in about', value: countdown(toGo), urgent: toGo < 5 * 60000 };
  })();

  // the field from the match on it, with our next match always in view
  const track = (() => {
    if (!info || !onField) return [];
    const list = info.matches.slice(onField.index, onField.index + 5);
    if (next && next.index >= onField.index + 5) list[list.length - 1] = next;
    return list;
  })();
  const trackStatus = (m: EventMatch) => {
    const where = m.key === onField?.key ? 'On field' : m.key === onDeck?.key ? 'On deck' : queuing && m.key === queuing.key ? 'Queuing' : '';
    return m.ours ? (where ? `${where}, ours` : 'Ours') : where;
  };
  const aheadText = !next ? '' : next.status === 'Now queuing' ? 'Queue now' : info?.hasQueue && info.paused ? info.breakName ?? 'Paused' : ahead === null ? '' : ahead <= 0 ? 'Ours is on' : `${ahead} to ours`;

  const teamList = (m: EventMatch, side: number[]) => side.filter((t) => t !== team).map((t, k) => (
    <span key={t}>{k > 0 && ', '}{t}{show.xp && m.xp[t] !== undefined && <small>{Math.round(m.xp[t])}</small>}</span>
  ));

  const current = (
    <div className="tv-cur">
      <div className="tv-cur-l">
        <StreamFrame s={streams.current} />
        <div className="tv-under">
          <section className="tv-card tv-track" aria-labelledby="tv-field-h">
            <div className="tv-card-head">
              <h2 id="tv-field-h">On the field</h2>
              <span className="tv-num tv-ahead">{aheadText}</span>
            </div>
            {track.length > 0 ? (
              <ol style={{ '--n': track.length } as CSSProperties}>
                {track.map((m) => {
                  const look = m.key === onField?.key ? 'onfield' : m.ours ? `ours ${m.ours}` : trackStatus(m) ? 'soon' : '';
                  return (
                    <li key={m.key} className={look}>
                      <span className="tv-stop" aria-hidden="true" />
                      <span className="tv-num tv-stop-lbl">{shortLabel(m)}</span>
                      <span className="tv-stop-st">{trackStatus(m) || ' '}</span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="tv-none">{!info ? 'Load an event on the Monitor screen.' : info.notStarted ? 'Matches have not started.' : 'No matches left.'}</div>
            )}
          </section>

          <section className="tv-card tv-nexus" aria-labelledby="tv-nexus-h">
            <div className="tv-card-head">
              <h2 id="tv-nexus-h">From Nexus</h2>
              {fresh.length > 0 && <span className="tv-new">{fresh.length} new</span>}
              {fresh.length > 1 && <button type="button" className="tv-link" onClick={() => dismiss(fresh.map((n) => n.id))}>Dismiss all</button>}
            </div>
            {fresh.length === 0 ? (
              <div className="tv-none">{!info?.hasQueue ? 'Announcements and parts requests come from Nexus.' : notes.length ? 'Nothing new.' : 'No announcements or parts requests.'}</div>
            ) : (
              <ul>
                {fresh.map((n) => (
                  <li key={n.id} className={n.kind}>
                    <span className="tv-note-head">
                      <b>{n.kind === 'parts' ? `Team ${n.team ?? '?'} needs` : 'Announcement'}</b>
                      <span className="tv-num">{n.postedTime ? at(n.postedTime) : ''}</span>
                      <button type="button" className="tv-x" aria-label="Dismiss" onClick={() => dismiss([n.id])}>✕</button>
                    </span>
                    <span className="tv-note-text">{n.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <div className="tv-cur-r">
        <section className={`tv-match${next?.ours ? ` ${next.ours}` : ''}${cd?.urgent ? ' urgent' : ''}`} aria-labelledby="tv-next-h">
          <div className="tv-match-head">
            <h2 id="tv-next-h">Our next match</h2>
            {win !== null && <span><b className="tv-num">{Math.round(win * 100)}%</b> to win</span>}
          </div>
          {next ? (
            <>
              <div className="tv-num tv-match-name">{next.label}</div>
              {next.ours && (
                <div className="tv-bumper">
                  <svg viewBox="0 0 58 30" aria-hidden="true"><rect x="1.5" y="1.5" width="55" height="27" rx="8" fill="none" stroke="currentColor" strokeWidth="3" /><rect x="8" y="8" width="42" height="14" rx="3" fill="currentColor" /></svg>
                  <span className="tv-num">{next.ours === 'red' ? 'Red bumpers' : 'Blue bumpers'}</span>
                </div>
              )}
              <div className="tv-queue">
                {cd ? (
                  <>
                    <span className="tv-queue-lbl">{cd.label}</span>
                    <span className={`tv-num tv-queue-val${cd.word ? ' word' : ''}`}>{cd.value}</span>
                  </>
                ) : next.time ? <span className="tv-queue-lbl">About {at(next.time)}</span> : null}
              </div>
              <dl className="tv-teams">
                <dt>With</dt>
                <dd className="tv-num">{next.ours ? teamList(next, next.ours === 'red' ? next.red : next.blue) : '–'}</dd>
                <dt>Against</dt>
                <dd className="tv-num">{next.ours ? teamList(next, next.ours === 'red' ? next.blue : next.red) : '–'}</dd>
                {show.forecast && next.ours && next.predRed !== null && next.predBlue !== null && (
                  <>
                    <dt>Forecast</dt>
                    <dd className="tv-num">{Math.round(next.ours === 'red' ? next.predRed : next.predBlue)} to {Math.round(next.ours === 'red' ? next.predBlue : next.predRed)}</dd>
                  </>
                )}
              </dl>
            </>
          ) : (
            <div className="tv-num tv-match-name dim">{info ? 'No matches left' : 'No event loaded'}</div>
          )}
        </section>

        <section className={`tv-card tv-batt${state.alertBay && state.alertBay === nextBay ? ' alerting' : ''}`} aria-labelledby="tv-batt-h">
          {nextBay > 0 && nextBattery && <LedBar input={barInput(state, nextBay)} big />}
          <div className="tv-batt-body">
            <h2 id="tv-batt-h">Battery for {next ? next.label : 'the next match'}</h2>
            {nextBay > 0 && nextBattery ? (
              <>
                <div className="tv-num tv-batt-name">{nextBattery}</div>
                <div className="tv-batt-where">
                  <span className="tv-num">Bay {nextBay}</span>
                  {(() => {
                    const d = describeState(nextView?.state ?? null, nextView?.pct ?? 0, nextView?.fullMin ?? 0);
                    return <span><span className={`dot tone-${d.tone}`} />{d.label.replace(' · ', ', ')}</span>;
                  })()}
                </div>
              </>
            ) : (
              <div className="tv-num tv-batt-name dim">{live ? 'Nothing lined up' : 'Rack not connected'}</div>
            )}
            {then && (
              <div className="tv-then">
                Then {then.label}
                {then.ours && <><span className={`tv-swatch ${then.ours}`} aria-hidden="true" />{then.ours}</>}
                {then.time ? `, ${then.timeIsEstimate ? 'about ' : ''}${at(then.time)}` : ''}
                {thenBay > 0 && <>, battery <b className="tv-num">{batteryLabel(state, thenBay)}</b></>}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );

  const rack = (
    <div className="tv-page">
      <h2 className="tv-num tv-page-h">The rack</h2>
      <div className="tv-rack">
        {Array.from({ length: NUM_BAYS }, (_, k) => k + 1).map((bay) => {
          const v = state.bays[bay - 1];
          const id = state.ids[bay - 1];
          const d = describeState(v?.state ?? null, v?.pct ?? 0, v?.fullMin ?? 0);
          const out = id > 0 && v?.state === 'EMPTY';
          const isNext = bay === nextBay && v?.state !== 'EMPTY';
          return (
            <HoverCard key={bay} className={`tv-bay${isNext ? ' next' : ''}${v?.state === 'EMPTY' ? ' empty' : ''}`} content={() => <BayDetails state={state} bay={bay} />}>
              <LedBar input={barInput(state, bay)} />
              <div className="tv-bay-body">
                <div className="tv-bay-top">
                  <span className="tv-num tv-bay-name">{id ? batteryLabel(state, bay) : 'No battery'}</span>
                  <span className="tv-num tv-bay-no">Bay {bay}</span>
                </div>
                <div className="tv-bay-st">
                  <span className={`dot tone-${out ? 'empty' : d.tone}`} />
                  <span>{out ? 'Battery out' : d.label.replace(' · ', ', ')}</span>
                  {isNext && <span className="tv-tag next">Use next</span>}
                  {id > 0 && backups.includes(id) && <span className="tv-tag">Backup</span>}
                </div>
              </div>
            </HoverCard>
          );
        })}
      </div>
    </div>
  );

  const schedule = (
    <div className="tv-page">
      <h2 className="tv-num tv-page-h">Schedule</h2>
      {info ? (
        <div className="tv-scroll" ref={listRef}>
          <table className="tv-table tv-sched">
            <thead>
              <tr><th scope="col">Match</th><th scope="col">Red</th><th scope="col">Blue</th><th scope="col">Time or score</th><th scope="col">Status</th></tr>
            </thead>
            <tbody>
              {info.matches.map((m) => {
                const isOnField = m.key === onField?.key;
                const bay = m.ours && !m.played ? planStore.bayFor(m.key) : 0;
                const p = m.ours && !m.played && show.win ? ourWinChance(m) : null;
                const where = isOnField ? 'On field' : m.key === onDeck?.key ? 'On deck' : queuing && m.key === queuing.key ? 'Queuing' : m.played ? (m.assumed ? 'Played?' : 'Played') : '';
                const parts = [where, m.ours && (where ? 'ours' : 'Ours'), bay > 0 && `battery ${batteryLabel(state, bay)}`, p !== null && `${Math.round(p * 100)}% to win`].filter(Boolean);
                const st = parts.join(', ');
                return (
                  <tr key={m.key} data-onfield={isOnField ? '1' : undefined}
                    className={`${m.ours ? `ours ${m.ours}` : ''}${m.played ? ' done' : ''}${isOnField ? ' onfield' : ''}`}>
                    <td className="tv-num tv-sched-m">{shortLabel(m)}</td>
                    <td className="tv-num"><span className="tv-swatch red" aria-hidden="true" />{m.red.map((t) => <span key={t} className={t === team ? 'me' : ''}>{t}</span>)}</td>
                    <td className="tv-num"><span className="tv-swatch blue" aria-hidden="true" />{m.blue.map((t) => <span key={t} className={t === team ? 'me' : ''}>{t}</span>)}</td>
                    <td className="tv-num">{m.redScore !== null && m.blueScore !== null ? `${m.redScore} to ${m.blueScore}` : m.time ? `${m.timeIsEstimate ? '≈ ' : ''}${at(m.time)}` : ''}</td>
                    <td>{st ? st[0].toUpperCase() + st.slice(1) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <div className="tv-none">Load an event on the Monitor screen to see the schedule.</div>}
    </div>
  );

  const rankings = (
    <div className="tv-page">
      <h2 className="tv-num tv-page-h">Rankings</h2>
      {info?.rankings.length ? (
        <div className="tv-scroll">
          <table className="tv-table tv-ranks">
            <thead>
              <tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col">Ranking score</th><th scope="col">Wins, losses, ties</th></tr>
            </thead>
            <tbody>
              {info.rankings.map((r) => (
                <tr key={r.team} className={r.team === team ? 'me' : ''}>
                  <td className="tv-num">{r.rank}</td>
                  <td className="tv-num">{r.team}</td>
                  <td className="tv-num">{r.rp?.toFixed(2) ?? ''}</td>
                  <td className="tv-num">{r.wins}-{r.losses}-{r.ties}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="tv-none">{info ? 'Rankings show up once qualification matches are played.' : 'Load an event on the Monitor screen to see rankings.'}</div>}
    </div>
  );

  return (
    <div className="tv-host" ref={hostRef}>
    <div className={`tv theme-${theme}${big ? ' tv-big' : ''}${full ? ' tv-full' : ''}`}>
      <header className="tv-hdr">
        <div className="tv-logo"><Logo className="tv-logo-mark" />GOMPEI<span className="acc">POWER</span></div>
        <nav className="tv-tabs" aria-label="TV views">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} aria-pressed={tab === t.id} onClick={() => pickTab(t.id)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
              {t.id === 'current' && tab !== 'current' && fresh.length > 0 && <span className="tv-count">{fresh.length}</span>}
            </button>
          ))}
        </nav>
        <div className="tv-ev">{info?.name || 'No event loaded'}</div>
        <ul className="tv-svcs" aria-label="Connections">
          {services.map((s) => <li key={s.name} className={s.st} title={s.tip}><span className="dot" />{s.name}</li>)}
        </ul>
        <div className="tv-num tv-clk">{at(now)}</div>
      </header>

      <main className="tv-main">
        {tab === 'current' ? current : tab === 'rack' ? rack : tab === 'schedule' ? schedule : rankings}
      </main>

      <footer className="tv-ftr">
        <span className="tv-note">
          {plan.offline && (plan.data || plan.tba || plan.nexus) ? 'No internet: showing saved data · ' : ''}
          {info
            ? `${[info.hasForecast && 'Match13', plan.tba && 'The Blue Alliance', plan.nexus && 'Nexus'].filter(Boolean).join(' + ')} · ${plan.nexus ? 'queue every 15 s, the rest every minute' : 'refreshes every minute'}`
            : 'No event loaded'}
        </span>
        {tab === 'current' && <StreamControls streams={streams} />}
        <button type="button" className="tv-btn" onClick={() => pickTheme(theme === '190' ? 'pf' : '190')}>{theme === '190' ? 'PitFUSION colors' : '190 colors'}</button>
        <div className="tv-menu-wrap">
          <button type="button" className={`tv-btn${showMenu ? ' on' : ''}`} onClick={() => setShowMenu(!showMenu)} aria-expanded={showMenu}>Show…</button>
          {showMenu && (
            <div className="tv-menu" role="menu">
              {([['win', 'Win chance'], ['forecast', 'Forecast scores'], ['xp', 'xP ratings']] as [keyof Show, string][]).map(([k, label]) => (
                <label key={k} className="tv-menu-item"><input type="checkbox" checked={show[k]} onChange={() => toggleShow(k)} />{label}</label>
              ))}
            </div>
          )}
        </div>
        <button type="button" className="tv-btn" onClick={toggleBig}>{big ? 'Normal text' : 'Bigger text'}</button>
        <button type="button" className="tv-btn" onClick={toggleFull}>{full ? 'Exit full screen' : 'Full screen'}</button>
      </footer>
    </div>
    </div>
  );
}
