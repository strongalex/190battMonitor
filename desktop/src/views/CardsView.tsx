// A trading card for every battery: an overall rating, a tier, a role, and
// eight stats read from the logs. Click a card for the full stat sheet.
import { PointerEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { barInput, LedBar, Switch } from '../components/ui';
import { BatteryCard, CardStat, ROLE_LABEL, segments, SEGMENTS, TIER_LABEL } from '../lib/cards';
import { deckFor } from '../lib/deck';
import { milestonesFor } from '../lib/milestones';
import { buildRecap, recapYears } from '../lib/recap';
import { LEVEL_LABEL } from '../lib/health';
import { describeState } from '../lib/lights';
import { bayOf, pit, PitState } from '../lib/pit';
import { eventFor, planStore, usePlan } from '../lib/planStore';
import { load, save } from '../lib/storage';
import '../cards.css';

const STAT_ICON: Record<string, ReactNode> = {
  power: <path d="M9 1.5 3.5 9h4l-1 5.5L12.5 7h-4z" />,
  punch: <><path d="M2.5 11.5a5.5 5.5 0 1 1 11 0" /><path d="M8 11.5l3-4" /><circle cx="8" cy="11.5" r="0.6" /></>,
  stamina: <path d="M1.5 8.5h3l1.5-3.5 2.5 7 1.5-3.5h4.5" />,
  recharge: <><path d="M13 8a5 5 0 1 1-1.5-3.6" /><path d="M13 2.3v2.9h-2.9" /></>,
  reliability: <><path d="M8 1.8 13 3.6v4c0 3-2.2 5.2-5 6.6-2.8-1.4-5-3.6-5-6.6v-4z" /><path d="M5.8 8l1.6 1.6 3-3.1" /></>,
  experience: <path d="M3 7.2 8 4.2l5 3M3 10.2l5-3 5 3M3 13.2l5-3 5 3" />,
  clutch: <><path d="M5 2.5h6v3.2a3 3 0 0 1-6 0z" /><path d="M5 3.6H2.8v.9a2.2 2.2 0 0 0 2.4 2.2M11 3.6h2.2v.9a2.2 2.2 0 0 1-2.4 2.2M8 8.8v2.4M5.5 13.5h5M6.5 11.2h3v2.3h-3z" /></>,
  youth: <><path d="M8 14V8" /><path d="M8 8C8 5.2 6.2 3.5 3 3.5c0 3 2 4.5 5 4.5zM8 9.6c0-2.6 1.8-4.1 4.6-4.1 0 2.7-1.8 4.1-4.6 4.1z" /></>,
};

function StatIcon({ id }: { id: string }) {
  return (
    <svg className="tc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {STAT_ICON[id]}
    </svg>
  );
}

/** Eight segments, like a lightbar laid on its side. */
function Segments({ value }: { value: number | null }) {
  const on = segments(value);
  return (
    <div className="tc-segs" role="meter" aria-valuemin={0} aria-valuemax={SEGMENTS} aria-valuenow={on}>
      {Array.from({ length: SEGMENTS }, (_, k) => <span key={k} className={k < on ? 'on' : ''} />)}
    </div>
  );
}

/** A battery drawn the way it sits on the cart: black case, two terminals, our label. */
function BatteryArt({ id }: { id: number }) {
  return (
    <svg className="tc-art" viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <linearGradient id="tcCase" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#3a3a40" />
          <stop offset="1" stopColor="#141417" />
        </linearGradient>
      </defs>
      <rect x="31" y="24" width="12" height="9" rx="1.5" fill="#d8323f" />
      <rect x="77" y="24" width="12" height="9" rx="1.5" fill="#2b2b30" stroke="#55555c" />
      <rect x="18" y="31" width="84" height="74" rx="7" fill="url(#tcCase)" stroke="#5a5a62" strokeWidth="1.2" />
      <rect x="18" y="31" width="84" height="9" rx="4" fill="#4a4a52" />
      <text x="37" y="51" fill="#ff8a94" fontSize="9" fontWeight="700" textAnchor="middle">+</text>
      <text x="83" y="51" fill="#9a9aa2" fontSize="9" fontWeight="700" textAnchor="middle">–</text>
      <rect x="26" y="57" width="68" height="36" rx="3" fill="#ac2b37" />
      <text x="60" y="89" fill="#fff" fontSize="24" fontWeight="900" textAnchor="middle" className="tc-art-num">{id}</text>
      <text x="60" y="64.5" fill="rgba(255,255,255,0.75)" fontSize="6" fontWeight="700" letterSpacing="1.2" textAnchor="middle">TEAM 190</text>
    </svg>
  );
}

/** Just the card, the part you could hold. */
function TradingCard({ card, big, onOpen }: { card: BatteryCard; big?: boolean; onOpen?: () => void }) {
  const { battery: b } = card;
  // the shine follows the pointer
  const move = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    e.currentTarget.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  };
  const body = (
    <>
      <div className="tc-inner">
        <div className="tc-ghost">190</div>
        <div className="tc-top">
          <span className="tc-ovr"><b>{card.overall}</b><small>OVR</small></span>
          <span className="tc-tier">{TIER_LABEL[card.tier]}</span>
        </div>
        <BatteryArt id={b.id} />
        <div className="tc-plate">
          <span className="tc-name">{b.name}</span>
          {b.year && <span className="tc-year">'{String(b.year).slice(-2)}</span>}
          <span className="tc-role" title={ROLE_LABEL[card.role]}>{card.role}</span>
        </div>
      </div>
      <div className="tc-foot">
        <span><small>Ah</small><b>{card.lifetimeAh.toFixed(0)}</b></span>
        <span><small>Matches</small><b>{card.matches}</b></span>
        <span><small>Wins</small><b>{card.wins}<i className="tc-star">★</i></b></span>
      </div>
    </>
  );
  const cls = `tc tier-${card.tier}${big ? ' big' : ''}${b.retired ? ' retired' : ''}`;
  return onOpen
    ? <button type="button" className={cls} onPointerMove={move} onClick={onOpen} aria-label={`${b.name}, overall ${card.overall}, ${TIER_LABEL[card.tier]}`}>{body}</button>
    : <div className={cls} onPointerMove={move}>{body}</div>;
}

function StatRow({ s }: { s: CardStat }) {
  return (
    <div className={`tc-stat${s.value === null ? ' none' : ''}`} title={s.about}>
      <StatIcon id={s.id} />
      <div>
        <div className="tc-stat-label">{s.label}</div>
        <Segments value={s.value} />
        <div className="tc-stat-text">{s.text}</div>
      </div>
    </div>
  );
}

/** The full stat sheet beside the card. */
function CardDetail({ card, state, onClose }: { card: BatteryCard; state: PitState; onClose: () => void }) {
  const plan = usePlan();
  const b = card.battery;
  const bay = bayOf(state, b.id);
  const view = bay ? state.bays[bay - 1] : null;
  const info = eventFor(plan);
  const next = bay ? info?.ours.find((m) => !m.played && planStore.bayFor(m.key) === bay) ?? null : null;
  const live = state.conn === 'on';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="scrim tc-scrim" role="dialog" aria-label={`${b.name} card`} onClick={onClose}>
      <div className={`tc-sheet tier-${card.tier}`} onClick={(e) => e.stopPropagation()}>
        <TradingCard card={card} big />
        <div className="tc-panel">
          <div className="tc-head">
            <span className="tc-gem" aria-hidden="true" />
            <h2>{b.name}</h2>
            <button type="button" className="tc-x" aria-label="Close" onClick={onClose}>✕</button>
          </div>
          <div className="tc-band">{TIER_LABEL[card.tier]} · {ROLE_LABEL[card.role]}</div>

          <div className="tc-boxes">
            <div className="tc-box">
              <div className="tc-box-label">In the rack</div>
              {bay && view ? (
                <div className="tc-box-row">
                  <LedBar small input={barInput(state, bay)} />
                  <div><b>Bay {bay}</b><div>{describeState(view.state, view.pct, view.fullMin).label}</div></div>
                </div>
              ) : <div className="tc-box-empty">{bay ? `Bay ${bay}` : 'Not in a bay'}</div>}
            </div>
            <div className="tc-box">
              <div className="tc-box-label">Health</div>
              <div className="tc-box-row"><div><b>{LEVEL_LABEL[card.stats.level]}</b><div>{next ? `Down for ${next.label}` : card.strength.why}</div></div></div>
            </div>
          </div>

          <div className="tc-stats">
            {card.stat.map((s) => <StatRow key={s.id} s={s} />)}
          </div>

          {milestonesFor(card).length > 0 && (
            <div className="tc-signals" aria-label="Milestones">
              {milestonesFor(card).map((m) => <span key={m.id} className="tc-signal milestone" title={m.detail}>★ {m.title}</span>)}
            </div>
          )}

          {card.stats.signals.length > 0 && (
            <div className="tc-signals">
              {card.stats.signals.map((s) => <span key={s.title} className={`tc-signal ${s.level}`} title={s.detail}>{s.title}</span>)}
            </div>
          )}

          <div className="tc-actions">
            <button type="button" className="tc-btn" disabled={!live || !bay} onClick={() => void pit.identify(bay)}>Blink its bay</button>
            <button type="button" className="tc-btn" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Recap({ state }: { state: PitState }) {
  const plan = usePlan();
  const years = recapYears(state.sessions);
  const [year, setYear] = useState(years[0]);
  const [open, setOpen] = useState<number | null>(null);
  const recap = useMemo(() => {
    const { runs, won } = deckFor(plan, state);
    return buildRecap(year, state.catalog, state.sessions, runs, won, plan.settings.backups);
  }, [year, state, plan]);
  const current = recap.awards.find((a) => a.card.battery.id === open)?.card ?? null;

  const totals: { k: string; v: string; show: boolean }[] = [
    { k: 'Charges', v: String(recap.charges), show: true },
    { k: 'Amp hours in', v: recap.ah.toFixed(0), show: true },
    { k: 'Hours on charge', v: recap.hours.toFixed(0), show: true },
    { k: 'Batteries used', v: String(recap.batteries), show: true },
    { k: 'Busiest bay', v: recap.busiestBay ? `${recap.busiestBay.bay}` : '–', show: !!recap.busiestBay },
    { k: 'Matches tracked', v: String(recap.matches), show: recap.matches > 0 },
    { k: 'Wins', v: String(recap.wins), show: recap.matches > 0 },
  ];

  return (
    <div className="rc">
      <div className="rc-hero">
        <div>
          <div className="rc-kicker">Gompei Power · FRC Team 190</div>
          <h2>{year} Season Recap</h2>
        </div>
        <select className="select rc-year" value={year} onChange={(e) => setYear(parseInt(e.target.value, 10))} aria-label="Season">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      {recap.charges === 0 ? (
        <div className="rc-empty">No charges logged in {year} yet. The recap fills in as the rack logs charges.</div>
      ) : (
        <>
          <div className="rc-totals">
            {totals.filter((t) => t.show).map((t) => <div key={t.k}><b>{t.v}</b><span>{t.k}</span></div>)}
          </div>
          {recap.busiestBay && <div className="rc-line">Bay {recap.busiestBay.bay} was the hardest-working bay, with {recap.busiestBay.charges} charges.</div>}
          <div className="rc-awards">
            {recap.awards.map((a) => (
              <div key={a.id} className="rc-award">
                <div className="rc-award-title">{a.title}</div>
                <TradingCard card={a.card} onOpen={() => setOpen(a.card.battery.id)} />
                <div className="rc-award-stat">{a.stat}</div>
                <div className="rc-award-about">{a.about}</div>
              </div>
            ))}
          </div>
          <div className="rc-foot">Match awards appear only when matches are tied to batteries. A battery that sat out is never marked down for it.</div>
        </>
      )}
      {current && <CardDetail card={current} state={state} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function CardsView({ state }: { state: PitState }) {
  const plan = usePlan();
  const [open, setOpen] = useState<number | null>(null);
  const [retired, setRetired] = useState(() => load<boolean>('pit190.cardsRetired', false));
  const [tab, setTabState] = useState<'gallery' | 'recap'>(() => (load<string>('pit190.cardsTab', 'gallery') === 'recap' ? 'recap' : 'gallery'));
  const setTab = (t: 'gallery' | 'recap') => { setTabState(t); save('pit190.cardsTab', t); };

  const cards = useMemo(() => deckFor(plan, state).cards, [state, plan]);

  const shown = cards.filter((c) => retired || !c.battery.retired);
  const current = cards.find((c) => c.battery.id === open) ?? null;
  const tiers = (['diamond', 'gold', 'silver', 'bronze'] as const).map((t) => ({ t, n: shown.filter((c) => c.tier === t).length }));

  return (
    <>
      <div className="view-head">
        <div>
          <h1>Cards</h1>
          <div className="sub">Every battery as a trading card, rated from its charge logs and the matches it ran. Click one for its stats.</div>
        </div>
        <div className="head-actions">
          {tab === 'gallery' && (
            <>
              <span className="muted">Show retired</span>
              <Switch on={retired} onChange={(v) => { setRetired(v); save('pit190.cardsRetired', v); }} label="Show retired batteries" />
            </>
          )}
          <div className="segmented" role="radiogroup" aria-label="Cards or season recap">
            <button type="button" role="radio" aria-checked={tab === 'gallery'} className={tab === 'gallery' ? 'on' : ''} onClick={() => setTab('gallery')}>Cards</button>
            <button type="button" role="radio" aria-checked={tab === 'recap'} className={tab === 'recap' ? 'on' : ''} onClick={() => setTab('recap')}>Season recap</button>
          </div>
        </div>
      </div>

      {tab === 'recap' ? <Recap state={state} /> : shown.length === 0 ? (
        <div className="card pad empty-note">No batteries yet. Add them on the Batteries screen and each gets a card.</div>
      ) : (
        <>
          <div className="tc-tally">
            {tiers.filter((x) => x.n).map((x) => <span key={x.t} className={`tc-pill tier-${x.t}`}>{x.n} {TIER_LABEL[x.t]}</span>)}
          </div>
          <div className="tc-grid">
            {shown.map((c) => <TradingCard key={c.battery.id} card={c} onOpen={() => setOpen(c.battery.id)} />)}
          </div>
          <div className="muted tc-note">
            Overall is the same strength score the match planner uses. The stats are for fun and for spotting trends. Enter CBA results on the Batteries screen and they count too.
          </div>
        </>
      )}

      {tab === 'gallery' && current && <CardDetail card={current} state={state} onClose={() => setOpen(null)} />}
    </>
  );
}
