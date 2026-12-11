import { CSSProperties, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { barPixels, BarInput, Pixel } from '../lib/lights';
import { BayView, nextBay, PitState } from '../lib/pit';

// ---------- icons ----------
const PATHS: Record<string, ReactNode> = {
  rack: <><rect x="2.5" y="2.5" width="3.4" height="11" rx="1" /><rect x="6.3" y="2.5" width="3.4" height="11" rx="1" /><rect x="10.1" y="2.5" width="3.4" height="11" rx="1" /></>,
  order: <><path d="M6.5 4h7M6.5 8h7M6.5 12h7" /><path d="M2.4 3.2l.9-.5v3M2.3 10.6c.2-.6 1.6-.7 1.6.2 0 .7-1.5 1.2-1.7 2.1h1.8" /></>,
  cards: <><rect x="4.5" y="2" width="8.5" height="12" rx="1.4" /><path d="M3 4.2 2.3 4.5a1 1 0 0 0-.5 1.3l3 7.4" /><path d="M8.7 6.2l.8 1.6 1.7.2-1.3 1.2.4 1.7-1.6-.9-1.5.9.3-1.7L6.2 8l1.7-.2z" /></>,
  battery: <><rect x="2" y="5" width="10.5" height="6" rx="1.6" /><path d="M14 7.2v1.6" /><path d="M4.5 7.2v1.6M6.8 7.2v1.6" /></>,
  history: <><circle cx="8" cy="8" r="5.6" /><path d="M8 4.8V8l2.2 1.4" /></>,
  monitor: <><rect x="2.2" y="3" width="11.6" height="7.6" rx="1.4" /><path d="M5.6 13.2h4.8M8 10.8v2.2" /></>,
  alert: <><path d="M8 2.2 14.2 13H1.8z" /><path d="M8 6.3v3.2M8 11.3h.01" /></>,
  plus: <path d="M8 3.2v9.6M3.2 8h9.6" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  up: <path d="M4 9.5L8 5.5l4 4" />,
  down: <path d="M4 6.5l4 4 4-4" />,
  grip: <><path d="M5.5 4.5h.01M5.5 8h.01M5.5 11.5h.01M10.5 4.5h.01M10.5 8h.01M10.5 11.5h.01" strokeWidth="2.2" /></>,
  bolt: <path d="M8.8 2L4 9h3.4l-.6 5L12 7H8.4z" />,
  plan: <><path d="M3.5 14V2.6" /><path d="M3.5 3h8.6l-1.9 2.8 1.9 2.8H3.5" /></>,
  tv: <><rect x="1.8" y="3" width="12.4" height="8.4" rx="1.3" /><path d="M5.5 13.6h5" /></>,
  print: <><path d="M4.5 6V2.5h7V6" /><rect x="2" y="6" width="12" height="5.5" rx="1" /><path d="M4.5 9.5h7V14h-7z" /></>,
  usb: <><path d="M8 2.5v9.5" /><path d="M6.4 4.2L8 2.5l1.6 1.7M5 6.5v2l3 1.6M11 5.6v2.2L8 9.2" /><circle cx="8" cy="13" r="1.2" /></>,
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

// ---------- lightbar ----------
/** One lightbar. `pixels` draws a fixed pattern instead of a bay's state, for the light key. */
export function LedBar({ input, pixels, dim, small, big }: { input?: BarInput; pixels?: Pixel[]; dim?: boolean; small?: boolean; big?: boolean }) {
  const px = pixels ?? (input ? barPixels(input) : barPixels({ state: null, pct: 0, q: '-', orderOn: false, mark: 0, identify: false }));
  const scan = px.filter((p) => p.anim === 'scan').length;
  return (
    <div className={`ledbar${small ? ' small' : ''}${big ? ' big' : ''}${input?.alert ? ' alert' : ''}${dim ? ' dim' : ''}${scan ? ' scanning' : ''}`}
      style={scan ? ({ '--scan-top': scan - 1 } as CSSProperties) : undefined} aria-hidden="true">
      {px.map((p, k) => (
        <span
          key={k}
          className={`led${p.color ? ' lit' : ''}${p.anim ? ' ' + p.anim : ''}`}
          style={p.color ? ({ '--c': p.color, ...(p.anim === 'scan' ? { '--k': k } : {}), ...(p.delay ? { animationDelay: `${p.delay}s` } : {}) } as CSSProperties) : undefined}
        />
      ))}
    </div>
  );
}

export function barInput(state: PitState, bay: number): BarInput {
  const view: BayView | null = state.bays[bay - 1];
  // from the order itself, which updates the moment it changes
  const item = state.order.items.find((i) => i.bay === bay);
  const q = !item ? '-' : item.used ? 'U' : nextBay(state) === bay ? 'N' : 'Q';
  return {
    state: view?.state ?? null,
    pct: view?.pct ?? 0,
    q,
    orderOn: (state.order.flags & 1) === 1,
    mark: state.marks[bay - 1],
    identify: state.identifyBay === bay,
    escalated: view?.state === 'IDLE' && Date.now() - view.since >= 5 * 60 * 1000,
    alert: state.alertBay === bay,
    backup: state.ids[bay - 1] > 0 && state.backups.includes(state.ids[bay - 1]),
    batt: state.ids[bay - 1],
  };
}

// ---------- small controls ----------
export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)} />;
}

/** A button that asks once more before doing something that cannot be undone. */
export function ConfirmButton({ label, confirm, onConfirm, className = 'btn danger' }: { label: string; confirm: string; onConfirm: () => void; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={className} onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}>
      {armed ? confirm : label}
    </button>
  );
}

// ---------- line chart ----------
export interface ChartPoint {
  x: number;      // time in ms
  y: number;
  label: string;  // shown in the tooltip under the value
}

function niceTicks(lo: number, hi: number): number[] {
  if (hi - lo < 1e-9) {
    lo -= 0.5;
    hi += 0.5;
  }
  const raw = (hi - lo) / 3;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const first = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = first; v < hi + step - 1e-9; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/**
 * One series over time. Hover anywhere to read the nearest point.
 * `zero` pins the axis to zero for amounts; leave it off for voltages,
 * where the interesting part is a few tenths of a volt.
 */
export function LineChart({ points, unit, digits = 2, height = 120, zero, empty = 'No data yet' }: {
  points: ChartPoint[]; unit: string; digits?: number; height?: number; zero?: boolean; empty?: string;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) {
    return <div className="chart" ref={ref}><div className="none" style={{ height }}>{empty}</div></div>;
  }

  const padL = 34, padR = 10, padT = 8, padB = 18;
  const w = Math.max(60, width - padL - padR);
  const h = height - padT - padB;
  const ys = points.map((p) => p.y);
  const ticks = niceTicks(zero ? 0 : Math.min(...ys), Math.max(...ys));
  const yLo = ticks[0], yHi = ticks[ticks.length - 1];
  const xLo = points[0].x, xHi = points[points.length - 1].x;
  const sx = (x: number) => padL + (xHi === xLo ? w / 2 : ((x - xLo) / (xHi - xLo)) * w);
  const sy = (y: number) => padT + h - ((y - yLo) / (yHi - yLo)) * h;
  const path = points.map((p, k) => `${k ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
  const area = `${path}L${sx(xHi).toFixed(1)},${padT + h}L${sx(xLo).toFixed(1)},${padT + h}Z`;
  const tickDigits = ticks.some((t) => Math.abs(t - Math.round(t)) > 1e-6) ? (ticks.some((t) => Math.abs(t * 10 - Math.round(t * 10)) > 1e-6) ? 2 : 1) : 0;
  const shown = hover !== null ? points[Math.min(hover, points.length - 1)] : null;

  const onMove = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    let best = 0;
    points.forEach((p, k) => {
      if (Math.abs(sx(p.x) - x) < Math.abs(sx(points[best].x) - x)) best = k;
    });
    setHover(best);
  };

  return (
    <div className="chart" ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`Chart, ${points.length} points, latest ${points[points.length - 1].y.toFixed(digits)} ${unit}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={padL} x2={padL + w} y1={sy(t)} y2={sy(t)} />
              <text className="tick" x={padL - 6} y={sy(t) + 3} textAnchor="end">{t.toFixed(tickDigits)}</text>
            </g>
          ))}
          <text className="tick" x={padL} y={height - 4}>{points[0].label.split(' · ')[0]}</text>
          {xHi !== xLo && <text className="tick" x={padL + w} y={height - 4} textAnchor="end">{points[points.length - 1].label.split(' · ')[0]}</text>}
          {points.length > 1 && <path className="area" d={area} />}
          {points.length > 1 && <path className="line" d={path} />}
          {points.length <= 24
            ? points.map((p, k) => <circle key={k} className="pt" cx={sx(p.x)} cy={sy(p.y)} r={hover === k ? 5 : 4} />)
            : <circle className="pt" cx={sx(xHi)} cy={sy(points[points.length - 1].y)} r={4} />}
          {shown && <line className="cross" x1={sx(shown.x)} x2={sx(shown.x)} y1={padT} y2={padT + h} />}
          {shown && points.length > 24 && <circle className="pt" cx={sx(shown.x)} cy={sy(shown.y)} r={5} />}
        </svg>
      )}
      {shown && (
        <div className="tip" style={{ left: Math.min(Math.max(sx(shown.x), 50), Math.max(50, width - 50)), top: sy(shown.y) - 10 }}>
          <b>{shown.y.toFixed(digits)} {unit}</b>
          <span>{shown.label}</span>
        </div>
      )}
    </div>
  );
}

// ---------- formatting ----------
export function formatWhen(iso: string): string {
  if (!iso) return 'Clock not set';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function volts(v: number | null | undefined): string {
  return v && v > 0 ? v.toFixed(2) : '–';
}
