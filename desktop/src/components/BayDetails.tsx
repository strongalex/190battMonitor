// Details for a battery in the rack, shown on hover. Rendered into the page
// body (or the full-screen element) so no scrolling panel can clip it.
import { ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { batteryStats, LEVEL_LABEL } from '../lib/health';
import { describeState, duration } from '../lib/lights';
import { batteryIn, PitState } from '../lib/pit';
import { batteryStrength } from '../lib/plan';
import { findMismatches } from '../lib/fingerprint';
import { eventFor, planStore } from '../lib/planStore';
import { formatWhen, volts } from './ui';

/** Wraps something with a details card that shows while the pointer is over it. */
export function HoverCard({ content, children, className }: { content: () => ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor || !card.current) return;
    const c = card.current.getBoundingClientRect();
    const gap = 10;
    // to the right if there is room, else the left; kept on screen vertically
    let left = anchor.right + gap;
    if (left + c.width > window.innerWidth - 8) left = Math.max(8, anchor.left - gap - c.width);
    const top = Math.min(Math.max(8, anchor.top), window.innerHeight - c.height - 8);
    setPos({ left, top });
  }, [anchor]);

  const host = typeof document !== 'undefined' ? ((document.fullscreenElement as HTMLElement | null) ?? document.body) : null;
  return (
    <div
      ref={ref}
      className={className}
      onMouseEnter={() => { setPos(null); setAnchor(ref.current?.getBoundingClientRect() ?? null); }}
      onMouseLeave={() => setAnchor(null)}
    >
      {children}
      {anchor && host && createPortal(
        <div ref={card} className="bay-card" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}>
          {content()}
        </div>,
        host,
      )}
    </div>
  );
}

/** Everything worth knowing about the battery in a bay, at a glance. */
export function BayDetails({ state, bay }: { state: PitState; bay: number }) {
  const v = state.bays[bay - 1];
  const id = state.ids[bay - 1];
  const battery = batteryIn(state, bay);
  const text = describeState(v?.state ?? null, v?.pct ?? 0, v?.fullMin ?? 0);
  const present = v && v.state !== 'EMPTY' && v.state !== 'FAULT';
  const plan = planStore.getState();
  const backup = id > 0 && plan.settings.backups.includes(id);

  const stats = battery ? batteryStats(battery, state.sessions) : null;
  const strength = battery ? batteryStrength(battery, state.sessions) : null;
  const mismatch = present && battery ? findMismatches([{ bay, batt: battery.id, ir: v.ir }], state.catalog, state.sessions)[0] ?? null : null;

  // the next match this battery is down for, if anything says so
  const info = eventFor(plan);
  const nextMatch = info?.ours.find((m) => !m.played && planStore.bayFor(m.key) === bay) ?? null;
  const place = state.order.items.findIndex((i) => i.bay === bay);

  return (
    <div className="bay-card-body">
      <div className="bay-card-head">
        <b>{battery?.name ?? (id ? `Battery #${id}` : 'No battery assigned')}</b>
        <span className="muted">Bay {bay}</span>
        {backup && <span className="chip">Cart backup</span>}
      </div>
      <div className="bay-card-state"><span className={`dot tone-${text.tone}`} />{text.label}</div>
      {mismatch && <div className="bay-card-signal">Reads {mismatch.ir} mΩ, but {mismatch.battery.name} usually reads about {mismatch.expected}. Check it is the right battery.</div>}

      {present && (
        <div className="bay-card-grid">
          <span>Voltage</span><b>{v.volts.toFixed(2)} V</b>
          <span>Current</span><b>{v.amps.toFixed(2)} A</b>
          <span>Charge put in</span><b>{v.ah.toFixed(2)} Ah</b>
          <span>Time charging</span><b>{duration(v.chargeMin)}</b>
          <span>Came back at</span><b>{volts(v.v0)}{v.v0 ? ' V' : ''}</b>
          <span>Resistance</span><b>{v.ir ? `${v.ir} mΩ` : '–'}</b>
        </div>
      )}

      {battery && stats && strength && (
        <>
          <div className="bay-card-sep" />
          <div className="bay-card-state"><span className={`dot level-${stats.level}`} />{LEVEL_LABEL[stats.level]} · strength {strength.score}</div>
          {stats.signals.map((s) => <div key={s.title} className="bay-card-signal">{s.title}</div>)}
          <div className="bay-card-grid">
            <span>Charges logged</span><b>{stats.charges}</b>
            <span>Charge put in, total</span><b>{stats.totalAh.toFixed(1)} Ah</b>
            <span>Last rested at</span><b>{volts(stats.lastRestV)}{stats.lastRestV ? ' V' : ''}</b>
            <span>Last used</span><b>{stats.last ? formatWhen(stats.last.end) : '–'}</b>
            {battery.year && <><span>In service since</span><b>{battery.year}</b></>}
          </div>
          {battery.notes && <div className="bay-card-notes">{battery.notes}</div>}
        </>
      )}

      {(nextMatch || place >= 0 || state.alertBay === bay) && (
        <>
          <div className="bay-card-sep" />
          {state.alertBay === bay && <div className="bay-card-alert">Match alert: take this one to the robot</div>}
          {nextMatch && <div>Down for <b>{nextMatch.label}</b>{nextMatch.time ? `, ${new Date(nextMatch.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}</div>}
          {place >= 0 && <div className="muted">Number {place + 1} in the match order{state.order.items[place].used ? ', used' : ''}</div>}
        </>
      )}
    </div>
  );
}
