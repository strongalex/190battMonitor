// TV mode: a full-screen pit display. The layout and look follow PitFUSION
// (github.com/mpking828/PitFUSION), rebuilt here with the rack and battery
// information in the places that matter.
import { Logo } from '../components/Logo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { barInput, LedBar } from '../components/ui';
import { BayDetails, HoverCard } from '../components/BayDetails';
import { EventMatch, ourWinChance } from '../lib/eventInfo';
import { batteryStats } from '../lib/health';
import { describeState } from '../lib/lights';
import { batteryLabel, bayOf, PitState } from '../lib/pit';
import { batteryStrength } from '../lib/plan';
import { eventFor, planStore, usePlan } from '../lib/planStore';
import { NUM_BAYS } from '../lib/protocol';
import { load, save } from '../lib/storage';
import { embedUrl, parseStreamLink, Stream, watchUrl } from '../lib/streams';

type Layout = 'stream' | 'rack';
type Theme = '190' | 'pf';
type Tab = 'rack' | 'batt' | 'rank' | 'alerts';

/** What extra numbers TV mode shows. Each can be switched off. */
interface Show {
  win: boolean;       // win chance
  forecast: boolean;  // predicted scores
  xp: boolean;        // Match13 xP ratings
}
const SHOW_DEFAULT: Show = { win: true, forecast: true, xp: true };
const COLS_DEFAULT = [47, 29, 24];   // column widths in percent: left, center, right
const COL_MIN = 14;

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

/**
 * The livestream, front and center like PitFUSION. Streams come from the
 * event's listing on The Blue Alliance, or a pasted link, saved per event.
 */
function StreamPanel({ eventKey, listed }: { eventKey: string; listed: Stream[] }) {
  const [custom, setCustom] = useState<Stream[]>(() => load<Stream[]>(`pit190.streams.${eventKey}`, []));
  const [pick, setPick] = useState(0);
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState('');
  const [bad, setBad] = useState(false);
  useEffect(() => { setCustom(load<Stream[]>(`pit190.streams.${eventKey}`, [])); setPick(0); }, [eventKey]);
  const all = [...listed, ...custom];
  const s = all[Math.min(pick, all.length - 1)];
  const desktop = !!window.pitShell;

  const add = () => {
    const found = parseStreamLink(link);
    if (!found) { setBad(true); return; }
    const next = [...custom.filter((c) => c.id !== found.id), found];
    setCustom(next);
    save(`pit190.streams.${eventKey}`, next);
    setPick(listed.length + next.length - 1);
    setAdding(false);
    setLink('');
    setBad(false);
  };

  return (
    <div className="tv-stream">
      <div className="tv-stream-bar">
        <span className="tv-sec-lbl">Livestream{s ? ` — ${s.kind === 'youtube' ? 'YouTube' : 'Twitch'}` : ''}</span>
        {all.length > 1 && !adding && (
          <select className="tv-select" value={Math.min(pick, all.length - 1)} onChange={(e) => setPick(parseInt(e.target.value, 10))} aria-label="Stream">
            {all.map((x, k) => <option key={`${x.kind}${x.id}`} value={k}>{x.label}</option>)}
          </select>
        )}
        {!adding && <span style={{ flex: 1 }} />}
        {adding ? (
          <form className="tv-stream-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <input className={`tv-input${bad ? ' bad' : ''}`} autoFocus placeholder="Paste a YouTube or Twitch link" value={link} onChange={(e) => { setLink(e.target.value); setBad(false); }} />
            <button type="submit" className="tv-btn small">Add</button>
            <button type="button" className="tv-btn small" onClick={() => setAdding(false)}>Cancel</button>
          </form>
        ) : (
          <button type="button" className="tv-btn small" onClick={() => setAdding(true)}>Add a stream</button>
        )}
        {s && desktop && !adding && <button type="button" className="tv-btn small" onClick={() => window.pitShell?.openStream?.(watchUrl(s))}>Pop out</button>}
      </div>
      <div className="tv-stream-frame">
        {!s ? (
          <div className="tv-stream-none">
            <b>No livestream yet</b>
            <span>Streams listed for the event on The Blue Alliance show here. Or add a YouTube or Twitch link above.</span>
          </div>
        ) : s.kind === 'twitch' && desktop ? (
          <div className="tv-stream-none">
            <b>{s.label}</b>
            <span>Twitch does not play inside apps, so it opens in a window of its own.</span>
            <button type="button" className="tv-btn" onClick={() => window.pitShell?.openStream?.(watchUrl(s))}>Open the stream</button>
          </div>
        ) : (
          <iframe key={`${s.kind}${s.id}`} src={embedUrl(s)} title="Livestream" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        )}
      </div>
    </div>
  );
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function countdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

function Chips({ m, team }: { m: EventMatch; team: number }) {
  return (
    <div className="tv-chips">
      {m.blue.map((t) => <span key={`b${t}`} className={`tv-chip blue${t === team ? ' me' : ''}`}>{t}</span>)}
      {m.red.map((t) => <span key={`r${t}`} className={`tv-chip red${t === team ? ' me' : ''}`}>{t}</span>)}
    </div>
  );
}

export function TvView({ state }: { state: PitState }) {
  const plan = usePlan();
  const [now, setNow] = useState(Date.now());
  const [big, setBig] = useState(() => load<boolean>('pit190.tvBig', false));
  const [layout, setLayout] = useState<Layout>(() => (load<Layout>('pit190.tvLayout', 'stream') === 'rack' ? 'rack' : 'stream'));
  const [theme, setTheme] = useState<Theme>(() => (load<Theme>('pit190.tvTheme', '190') === 'pf' ? 'pf' : '190'));
  const [tab, setTab] = useState<Tab>(() => (load<Layout>('pit190.tvLayout', 'stream') === 'rack' ? 'batt' : 'rack'));
  const [show, setShow] = useState<Show>(() => ({ ...SHOW_DEFAULT, ...load<Partial<Show>>('pit190.tvShow', {}) }));
  const [showMenu, setShowMenu] = useState(false);
  const [cols, setCols] = useState<number[]>(() => load<number[]>(`pit190.tvCols.${load<Layout>('pit190.tvLayout', 'stream')}`, COLS_DEFAULT));
  const [dismissed, setDismissed] = useState<string[]>(() => load<string[]>('pit190.dismissed', []));
  const mainRef = useRef<HTMLElement>(null);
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

  // full screen only when asked; Esc leaves it
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void hostRef.current?.requestFullscreen().catch(() => undefined);
  };

  const info = useMemo(() => eventFor(plan, now), [plan, Math.floor(now / 15000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasRanks = !!info?.rankings.length;


  // keep the match on the field near the top of the schedule, also when the screen changes size
  const onFieldKey = info?.onField?.key;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const scroll = () => {
      const row = list.querySelector('[data-onfield="1"]') as HTMLElement | null;
      const prev = row?.previousElementSibling as HTMLElement | null;
      if (row) list.scrollTo({ top: Math.max(0, (prev ?? row).offsetTop), behavior: 'smooth' }); // the list is the rows' offset parent
    };
    scroll();
    const ro = new ResizeObserver(scroll);
    ro.observe(list);
    return () => ro.disconnect();
  }, [onFieldKey, layout]);

  const next = info?.next ?? null;
  const toGo = next?.time ? next.time - now : null;
  const nextBay = next ? planStore.bayFor(next.key) : state.order.next;
  const nextBattery = nextBay ? batteryLabel(state, nextBay) : null;
  const nextView = nextBay ? state.bays[nextBay - 1] : null;
  const live = state.conn === 'on';
  const status = !live ? 'off' : plan.offline ? 'stale' : 'live';
  const backups = plan.settings.backups;
  const onField = info?.onField;
  const onDeck = info?.hasQueue ? info.onDeck ?? undefined : onField ? info?.matches[onField.index + 1] : undefined;
  const queuing = info?.nowQueuing ?? null;
  const ahead = next && onField ? next.index - onField.index : null;
  const then = next ? info?.ours.find((m) => !m.played && m.index > next.index) ?? null : null;
  const thenBay = then ? planStore.bayFor(then.key) : 0;
  const myRank = info?.rankings.find((r) => r.team === team);
  const upcoming = info?.ours.filter((m) => !m.played).slice(0, 6) ?? [];
  const at = (t: number | null) => (t ? new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

  const strengths = useMemo(
    () => state.catalog.filter((b) => !b.retired).map((b) => batteryStrength(b, state.sessions)).sort((a, b) => b.score - a.score),
    [state.catalog, state.sessions],
  );

  const toggleBig = () => { setBig(!big); save('pit190.tvBig', !big); };
  const pickLayout = (l: Layout) => {
    setLayout(l);
    save('pit190.tvLayout', l);
    setTab(l === 'stream' ? 'rack' : 'batt');
    setCols(load<number[]>(`pit190.tvCols.${l}`, COLS_DEFAULT));
  };
  const toggleShow = (k: keyof Show) => {
    const next = { ...show, [k]: !show[k] };
    setShow(next);
    save('pit190.tvShow', next);
  };

  // drag a divider to resize the columns; double-click it to reset
  const startDrag = (which: 0 | 1) => (e: React.PointerEvent) => {
    const main = mainRef.current;
    if (!main) return;
    e.preventDefault();
    const box = main.getBoundingClientRect();
    const start = cols;
    const move = (ev: PointerEvent) => {
      const pct = ((ev.clientX - box.left) / box.width) * 100;
      const next = [...start];
      if (which === 0) {
        const a = Math.min(Math.max(pct, COL_MIN), start[0] + start[1] - COL_MIN);
        next[0] = a;
        next[1] = start[0] + start[1] - a;
      } else {
        const ab = Math.min(Math.max(pct, start[0] + COL_MIN), 100 - COL_MIN);
        next[1] = ab - start[0];
        next[2] = 100 - ab;
      }
      setCols(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setCols((c) => { save(`pit190.tvCols.${layout}`, c); return c; });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const resetCols = () => { setCols(COLS_DEFAULT); save(`pit190.tvCols.${layout}`, COLS_DEFAULT); };

  // announcements and parts requests from Nexus, newest first, minus dismissed ones
  const notes = [
    ...(info?.announcements ?? []).map((n) => ({ ...n, kind: 'announcement' as const })),
    ...(info?.partsRequests ?? []).map((n) => ({ ...n, kind: 'parts' as const })),
  ].sort((a, b) => (b.postedTime ?? 0) - (a.postedTime ?? 0));
  const fresh = notes.filter((n) => !dismissed.includes(n.id));
  const dismiss = (ids: string[]) => {
    const next = [...new Set([...dismissed, ...ids])].slice(-300);
    setDismissed(next);
    save('pit190.dismissed', next);
  };

  // the header countdown: to the queue call with Nexus, otherwise to the match
  const cd: { label: string; value: string; urgent: boolean; dim?: boolean } | null = (() => {
    if (!next) return null;
    if (info?.hasQueue) {
      if (next.status === 'Now queuing' || next.status === 'On deck') return { label: 'QUEUE NOW', value: next.status === 'On deck' ? 'ON DECK' : 'NOW', urgent: true };
      if (next.queueTime) {
        const d = next.queueTime - now;
        return d <= 0 ? { label: 'Queue now', value: 'NOW', urgent: true } : { label: 'Queue in', value: countdown(d), urgent: d < 5 * 60000 };
      }
      if (next.queueSoon) return { label: 'Next', value: 'Expected soon', urgent: false, dim: true };
    }
    if (toGo === null) return null;
    return { label: toGo <= 0 ? 'Our match' : info?.hasTimes ? 'Our match in' : 'Our match in ≈', value: toGo <= 0 ? 'NOW' : countdown(toGo), urgent: toGo < 5 * 60000 };
  })();
  const xpOf = (m: EventMatch, t: number) => (show.xp && m.xp[t] !== undefined ? Math.round(m.xp[t]) : null);
  const xpSum = (m: EventMatch, side: number[]) => side.reduce((a, t) => a + (m.xp[t] ?? 0), 0);
  const pickTheme = (t: Theme) => { setTheme(t); save('pit190.tvTheme', t); };

  const rackGrid = (
    <div className="tv-rack">
      {Array.from({ length: NUM_BAYS }, (_, k) => k + 1).map((bay) => {
        const v = state.bays[bay - 1];
        const id = state.ids[bay - 1];
        const text = describeState(v?.state ?? null, v?.pct ?? 0, v?.fullMin ?? 0);
        const isNext = bay === nextBay && v?.state !== 'EMPTY';
        return (
          <HoverCard key={bay} className={`tv-bay${isNext ? ' next' : ''}${v?.state === 'EMPTY' ? ' empty' : ''}`} content={() => <BayDetails state={state} bay={bay} />}>
            <LedBar input={barInput(state, bay)} />
            <div className="tv-bay-body">
              <div className="tv-bay-name">
                <span>{id ? batteryLabel(state, bay) : '—'}</span>
                {isNext && <span className="tv-tag next">NEXT</span>}
                {id > 0 && backups.includes(id) && <span className="tv-tag">BACKUP</span>}
              </div>
              <div className="tv-bay-meta">
                <span><span className="tv-bayword">BAY </span>{bay}</span>
                <span className={`tv-st st-${text.tone}`}>{v?.state === 'CHARGING' || v?.state === 'TAPER' ? `${v.pct}%` : v?.state === 'IDLE' ? 'NOT CHG' : text.label.split(' · ')[0]}</span>
              </div>
            </div>
          </HoverCard>
        );
      })}
    </div>
  );

  const schedule = (
    <div className="tv-list" ref={listRef}>
      {info?.matches.map((m) => {
        const isOnField = m.key === onField?.key;
        const isDeck = m.key === onDeck?.key;
        const bay = m.ours && !m.played ? planStore.bayFor(m.key) : 0;
        const ourScore = m.ours === 'red' ? m.redScore : m.blueScore;
        const theirScore = m.ours === 'red' ? m.blueScore : m.redScore;
        return (
          <div key={m.key} data-onfield={isOnField ? '1' : undefined}
            className={`tv-row${m.ours ? ' ours' : ''}${m.played ? ' done' : ''}${isOnField ? ' onfield' : ''}`}>
            <div className="tv-row-lbl">{m.label}</div>
            <Chips m={m} team={team} />
            <div className="tv-row-r">
              {show.win && m.ours && !m.played && ourWinChance(m) !== null && <span className="tv-pct">{Math.round(ourWinChance(m)! * 100)}%</span>}
              {m.ours && bay > 0 && <span className="tv-batt-chip">{batteryLabel(state, bay)}</span>}
              {m.redScore !== null && m.blueScore !== null
                ? <span className="tv-score"><span className="b">{m.blueScore}</span> – <span className="r">{m.redScore}</span></span>
                : m.time && !isOnField && !isDeck && !(queuing && m.key === queuing.key) && <span className="tv-time">{new Date(m.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>}
              {m.ours && m.played && ourScore !== null && theirScore !== null && (
                <span className={`tv-badge-sm ${ourScore > theirScore ? 'win' : ourScore < theirScore ? 'loss' : ''}`}>{ourScore > theirScore ? 'WIN' : ourScore < theirScore ? 'LOSS' : 'TIE'}</span>
              )}
              {m.played && !m.ours && <span className="tv-badge-sm">{m.assumed ? 'PLAYED?' : 'DONE'}</span>}
              {isOnField && <span className="tv-badge-sm field">ON FIELD</span>}
              {isDeck && <span className="tv-badge-sm deck">ON DECK</span>}
              {queuing && m.key === queuing.key && <span className="tv-badge-sm queue">QUEUING</span>}
            </div>
          </div>
        );
      })}
      {!info && <div className="tv-none">Load an event on the Monitor screen to see the schedule.</div>}
    </div>
  );

  const left = layout === 'stream'
    ? <><StreamPanel eventKey={info?.eventKey ?? ''} listed={plan.tba?.streams ?? []} />{schedule}</>
    : <><div className="tv-sec-lbl">The rack</div>{rackGrid}{schedule}</>;

  return (
    <div className="tv-host" ref={hostRef}>
    <div className={`tv theme-${theme} layout-${layout}${big ? ' tv-big' : ''}${full ? ' tv-full' : ''}`}>
      <header className="tv-hdr">
        <div className="tv-hdr-l">
          <div className="tv-logo"><Logo className="tv-logo-mark" />GOMPEI<span className="acc">POWER</span></div>
          <div className="tv-ev">{info?.name || 'No event loaded'}</div>
        </div>
        <div className="tv-hdr-c">
          {next && cd && (
            <div className={`tv-cd${cd.urgent ? ' urgent' : ''}`}>
              <span className="tv-cd-lbl">{cd.label}</span>
              <span className="tv-cd-match">{next.label}</span>
              <span className={`tv-cd-val${cd.dim ? ' dim' : ''}`}>{cd.value}</span>
            </div>
          )}
        </div>
        <div className="tv-hdr-r">
          {myRank && <div className="tv-rank">RANK <b>{myRank.rank}</b> · {myRank.wins}-{myRank.losses}-{myRank.ties}</div>}
          <div className="tv-clk">{clock(now)}</div>
          <div className="tv-team">#{team}</div>
          <div className={`tv-live ${status}`}><span className="dot" />{status === 'live' ? 'Live' : status === 'stale' ? 'Offline' : 'No rack'}</div>
        </div>
      </header>

      <main className="tv-main" ref={mainRef} style={{ gridTemplateColumns: cols.map((c) => `minmax(0, ${c}fr)`).join(' ') }}>
        <div className="tv-split" style={{ left: `${cols[0]}%` }} onPointerDown={startDrag(0)} onDoubleClick={resetCols} title="Drag to resize, double-click to reset" />
        <div className="tv-split" style={{ left: `${cols[0] + cols[1]}%` }} onPointerDown={startDrag(1)} onDoubleClick={resetCols} title="Drag to resize, double-click to reset" />
        <section className="tv-left">
          {left}
        </section>

        <section className="tv-center">
          <div className="tv-sec-lbl">Your next match</div>
          {next ? (
            <>
              <div className="tv-next">{next.label}</div>
              <div className="tv-next-sub">
                {next.queued ? 'Queued' : next.queueTime ? `Est. queue ${at(next.queueTime)}` : next.queueSoon ? 'Queue expected soon' : next.time ? `${next.timeIsEstimate ? 'About ' : 'Est. '}${at(next.time)}` : ''}
                {show.win && ourWinChance(next) !== null && ` · ${Math.round(ourWinChance(next)! * 100)}% to win`}
                {show.forecast && next.predRed !== null && next.predBlue !== null && ` · forecast ${Math.round(next.ours === 'red' ? next.predRed : next.predBlue)}–${Math.round(next.ours === 'red' ? next.predBlue : next.predRed)}`}
              </div>
              <div className="tv-alli">
                <div className="tv-alli-box blue">
                  <div className="tv-alli-lbl">BLUE</div>
                  {next.blue.map((t) => <div key={t} className={`tv-alli-team${t === team ? ' me' : ''}`}>{t}{xpOf(next, t) !== null && <small>{xpOf(next, t)}</small>}</div>)}
                  {show.xp && Object.keys(next.xp).length > 0 && <div className="tv-alli-xp">xP {Math.round(xpSum(next, next.blue))}</div>}
                </div>
                <div className="tv-vs">vs</div>
                <div className="tv-alli-box red">
                  <div className="tv-alli-lbl">RED</div>
                  {next.red.map((t) => <div key={t} className={`tv-alli-team${t === team ? ' me' : ''}`}>{t}{xpOf(next, t) !== null && <small>{xpOf(next, t)}</small>}</div>)}
                  {show.xp && Object.keys(next.xp).length > 0 && <div className="tv-alli-xp">xP {Math.round(xpSum(next, next.red))}</div>}
                </div>
              </div>
              <div className="tv-strip">
                <div><span>ON FIELD</span><b>{onField?.label ?? (info?.notStarted ? 'Not started' : '—')}</b></div>
                <div><span>ON DECK</span><b>{onDeck?.label ?? '—'}</b></div>
                {info?.hasQueue
                  ? <div><span>QUEUING</span><b className={info.paused ? 'paused' : ''}>{queuing?.label ?? (info.notStarted ? 'Not started' : info.breakName ? info.breakName : 'Paused')}</b></div>
                  : <div><span>US IN</span><b>{ahead === null ? '—' : ahead <= 0 ? 'NOW' : `${ahead} match${ahead === 1 ? '' : 'es'}`}</b></div>}
              </div>
            </>
          ) : (
            <div className="tv-next small">{info ? 'No matches left' : 'No event'}</div>
          )}

          <div className={`tv-battery${nextBattery ? '' : ' none'}${state.alertBay && state.alertBay === nextBay ? ' alerting' : ''}`}>
            <div className="tv-sec-lbl">Battery for {next ? 'this match' : 'the next match'}</div>
            {nextBay && nextBattery ? (
              <div className="tv-battery-body">
                <LedBar input={barInput(state, nextBay)} big />
                <div>
                  <div className="tv-battery-name">{nextBattery}</div>
                  <div className="tv-battery-sub">
                    BAY {nextBay} · {describeState(nextView?.state ?? null, nextView?.pct ?? 0, 0).label.toUpperCase()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="tv-battery-name dim">{live ? 'Nothing lined up' : 'Rack not connected'}</div>
            )}
          </div>

          {next?.ours && (
            <div className={`tv-bumper ${next.ours}`}>
              Your bumper color: <b>{next.ours === 'red' ? 'RED' : 'BLUE'}</b>
            </div>
          )}

          {then && (
            <div className="tv-then">
              <div className="tv-sec-lbl">Then</div>
              <div className="tv-then-row">
                <b>{then.label}</b>
                <span className={`tv-then-side ${then.ours}`}>{then.ours === 'red' ? 'RED' : 'BLUE'}</span>
                <span>{then.time ? `${then.timeIsEstimate ? '≈ ' : ''}${at(then.time)}` : ''}</span>
                {show.win && ourWinChance(then) !== null && <span>{Math.round(ourWinChance(then)! * 100)}% to win</span>}
                <span className="tv-then-batt">{thenBay ? batteryLabel(state, thenBay) : ''}</span>
              </div>
            </div>
          )}
        </section>

        <section className="tv-right">
          <div className="tv-tabs">
            {layout === 'stream' && <button type="button" className={tab === 'rack' ? 'on' : ''} onClick={() => setTab('rack')}>Rack</button>}
            <button type="button" className={tab === 'batt' ? 'on' : ''} onClick={() => setTab('batt')}>Batteries</button>
            <button type="button" className={tab === 'rank' ? 'on' : ''} disabled={!hasRanks} onClick={() => setTab('rank')}>Ranks</button>
            <button type="button" className={`${tab === 'alerts' ? 'on' : ''}${fresh.length ? ' has-new' : ''}`} onClick={() => setTab('alerts')}>
              Alerts{fresh.length > 0 && <span className="tv-count">{fresh.length}</span>}
            </button>
          </div>
          {tab === 'alerts' ? (
            <div className="tv-alerts">
              {fresh.length > 1 && <div className="tv-alerts-bar"><button type="button" className="tv-btn small" onClick={() => dismiss(fresh.map((n) => n.id))}>Dismiss all</button></div>}
              {notes.length === 0 && <div className="tv-none">{info?.hasQueue ? 'No announcements or parts requests.' : 'Announcements and parts requests come from Nexus.'}</div>}
              {notes.map((n) => {
                const gone = dismissed.includes(n.id);
                return (
                  <div key={n.id} className={`tv-note-card ${n.kind}${gone ? ' gone' : ''}`}>
                    <div className="tv-note-head">
                      <b>{n.kind === 'parts' ? `Team ${n.team ?? '?'} needs` : 'Announcement'}</b>
                      <span>{n.postedTime ? at(n.postedTime) : ''}</span>
                      {!gone && <button type="button" className="tv-x" aria-label="Dismiss" onClick={() => dismiss([n.id])}>✕</button>}
                    </div>
                    <div className="tv-note-text">{n.text}</div>
                  </div>
                );
              })}
            </div>
          ) : tab === 'rack' && layout === 'stream' ? (
            <div className="tv-rack-side">
              {rackGrid}
              {upcoming.length > 0 && (
                <div className="tv-upnext">
                  <div className="tv-sec-lbl">Our next matches</div>
                  {upcoming.map((m) => {
                    const bay = planStore.bayFor(m.key);
                    const p = show.win ? ourWinChance(m) : null;
                    return (
                      <div key={m.key} className="tv-up-row">
                        <b>{m.label}</b>
                        <span className={`tv-then-side ${m.ours}`}>{m.ours === 'red' ? 'R' : 'B'}</span>
                        <span>{m.time ? `${m.timeIsEstimate ? '≈' : ''}${at(m.time)}` : ''}</span>
                        <span>{p !== null ? `${Math.round(p * 100)}%` : ''}</span>
                        <span className="tv-then-batt">{bay ? batteryLabel(state, bay) : ''}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : tab === 'rank' && hasRanks ? (
            <div className="tv-table">
              <div className="tv-th"><span>#</span><span>TEAM</span><span>W-L-T</span><span>RP</span></div>
              {info!.rankings.map((r) => (
                <div key={r.team} className={`tv-tr${r.team === team ? ' me' : ''}`}>
                  <span>{r.rank}</span><span>{r.team}</span><span>{r.wins}-{r.losses}-{r.ties}</span><span>{r.rp?.toFixed(2) ?? ''}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="tv-table">
              <div className="tv-th batt"><span>BATTERY</span><span>WHERE</span><span>STR</span></div>
              {strengths.map((b) => {
                const bay = bayOf(state, b.id);
                const v = bay ? state.bays[bay - 1] : null;
                const level = batteryStats(state.catalog.find((x) => x.id === b.id)!, state.sessions).level;
                return (
                  <div key={b.id} className={`tv-tr batt${bay === nextBay && bay ? ' me' : ''}`}>
                    <span><i className={`dot level-${level}`} />{b.name}{backups.includes(b.id) && <em> · backup</em>}</span>
                    <span className="dim">{bay ? `Bay ${bay} · ${v?.state === 'CHARGING' || v?.state === 'TAPER' ? `${v.pct}%` : describeState(v?.state ?? null, 0, 0).label.split(' · ')[0]}` : backups.includes(b.id) ? 'On cart' : 'Out'}</span>
                    <span>{b.score}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <footer className="tv-ftr">
        <span className="tv-ver">GOMPEI POWER</span>
        <span className="tv-note">
          {plan.offline && (plan.data || plan.tba || plan.nexus) ? 'No internet: showing saved data · ' : ''}
          {info
            ? `${[info.hasForecast && 'Match13', plan.tba && 'The Blue Alliance', plan.nexus && 'Nexus'].filter(Boolean).join(' + ')} · ${plan.nexus ? 'queue every 15 s, the rest every minute' : 'refreshes every minute'}`
            : 'No event loaded'}
          {' · Layout after PitFUSION'}
        </span>
        <button type="button" className="tv-btn" onClick={() => pickLayout(layout === 'stream' ? 'rack' : 'stream')}>{layout === 'stream' ? 'Rack view' : 'Stream view'}</button>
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
