// Works out what a bay's lightbar is showing, the same way the firmware
// draws it, so the screen matches the rack.
import { patternCells } from './patterns';
import { BayState, MARK_COLORS, QueueMark } from './protocol';

export interface Pixel {
  color: string | null; // null = dark
  anim?: 'pulse' | 'slow' | 'blink' | 'strobe' | 'chase' | 'scan';
  delay?: number; // seconds, staggers a chase so it climbs the bar
}

export const LIGHT = {
  empty: 'var(--led-idle)',
  red: '#ff3b30',
  yellow: '#ffb800',
  orange: '#ff6a1a',
  green: '#30d158',
  blue: '#40b0ff',
  purple: '#9a4dff',
  magenta: '#ff2dd1',
  white: '#ffffff',
  patRed: '#8a2622',   // a battery's pattern on its empty bay, dimmer than a battery in it
  patWhite: '#85858c',
  check: '#c8c8d0',    // the dot that sweeps a new battery's bar
};

/** Steady white on top: a cart backup. */
export const BACKUP_LIGHT = '#ffffff';

export interface BarInput {
  state: BayState | null; // null = nothing heard from this bay yet
  pct: number;
  q: QueueMark;
  orderOn: boolean;
  mark: number;
  identify: boolean;
  escalated?: boolean; // red for over five minutes, so it blinks
  alert?: boolean;     // match alert comet on this bar
  backup?: boolean;    // a cart backup sits in this bay
  batt?: number;       // battery set to this bay, 0 = none
}

export const PIXELS = 8;

export function barPixels(b: BarInput): Pixel[] {
  const px: Pixel[] = Array.from({ length: PIXELS }, () => ({ color: null }));
  if (b.identify) return px.map(() => ({ color: LIGHT.white, anim: 'strobe' as const }));
  if (!b.state) return px;

  // a bar in the match order, or with a manual mark, gives its top pixel to that light
  const backup = !!b.backup && b.state !== 'EMPTY';
  const marks = (b.orderOn && b.q !== '-') || b.mark > 0 || backup;
  const h = marks ? PIXELS - 1 : PIXELS;
  const fill = (n: number, p: Pixel) => {
    for (let k = 0; k < n; k++) px[k] = p;
  };

  switch (b.state) {
    case 'EMPTY':
      // its battery is out, so the bar shows which one belongs here
      if (b.batt) patternCells(b.batt).forEach((red, k) => { px[k] = { color: red ? LIGHT.patRed : LIGHT.patWhite }; });
      else px[0] = { color: LIGHT.empty };
      break;
    case 'CHARGING': {
      const lit = Math.min(h, Math.max(1, Math.ceil((b.pct * h) / 75)));
      fill(lit - 1, { color: LIGHT.yellow });
      px[lit - 1] = { color: LIGHT.yellow, anim: 'pulse' };
      break;
    }
    case 'TAPER':
      fill(h, { color: LIGHT.orange, anim: 'slow' });
      break;
    case 'FULL':
      fill(h, { color: LIGHT.green });
      break;
    case 'IDLE':
      fill(h, { color: LIGHT.red, anim: b.escalated ? 'blink' : undefined });
      break;
    case 'FAULT':
      px[0] = { color: LIGHT.magenta, anim: 'blink' };
      break;
    case 'CHECK':
      // a new battery: a dot sweeps up and down until its charger starts
      for (let k = 0; k < h; k++) px[k] = { color: LIGHT.check, anim: 'scan' };
      break;
  }

  if (b.mark > 0) {
    px[PIXELS - 1] = { color: MARK_COLORS[b.mark]?.css ?? LIGHT.white };
  } else if (backup) {
    px[PIXELS - 1] = { color: BACKUP_LIGHT };
  } else if (b.orderOn && b.state !== 'EMPTY') {
    if (b.q === 'U') px[PIXELS - 1] = { color: LIGHT.purple };
    else if (b.q === 'N') px[PIXELS - 1] = { color: LIGHT.blue, anim: 'pulse' };
  }
  return px;
}

export interface StateText {
  label: string;
  tone: 'ready' | 'charging' | 'taper' | 'bad' | 'fault' | 'empty' | 'check';
}

export function describeState(state: BayState | null, pct: number, fullMin: number): StateText {
  switch (state) {
    case 'FULL':
      return { label: fullMin >= 1 ? `Ready · rested ${duration(fullMin)}` : 'Ready', tone: 'ready' };
    case 'CHARGING':
      return { label: `Charging · ${pct}%`, tone: 'charging' };
    case 'TAPER':
      return { label: `Nearly done · ${pct}%`, tone: 'taper' };
    case 'IDLE':
      return { label: 'Not charging', tone: 'bad' };
    case 'CHECK':
      return { label: 'Waiting for the charger', tone: 'check' };
    case 'FAULT':
      return { label: 'Sensor not answering', tone: 'fault' };
    case 'EMPTY':
      return { label: 'Empty', tone: 'empty' };
    default:
      return { label: 'Waiting for data', tone: 'empty' };
  }
}

export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
