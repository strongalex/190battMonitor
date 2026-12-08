// A 1 7/8 inch square sticker for a battery: its name and the red and white
// pattern its bay shows while it is out.
import { Battery } from '../lib/health';
import { patternCells, PATTERN_PIXELS } from '../lib/patterns';

const RED = '#d7262e';

export function Sticker({ battery, side = '1.875in' }: { battery: Battery; side?: string }) {
  const cells = patternCells(battery.id);
  const name = battery.name.trim() || `Battery ${battery.id}`;
  // a long name with a space goes on two lines, split at the space nearest the middle
  const spaces = [...name].map((c, k) => (c === ' ' ? k : -1)).filter((k) => k > 0);
  const cut = spaces.sort((x, y) => Math.abs(x - name.length / 2) - Math.abs(y - name.length / 2))[0];
  const lines = name.length > 6 && cut ? [name.slice(0, cut), name.slice(cut + 1)] : [name];
  const longest = Math.max(...lines.map((l) => l.length));
  const size = longest <= 4 ? 46 : longest <= 6 ? 36 : longest <= 8 ? 28 : 22;
  // condensed type runs about half its size per letter
  const fit = (line: string) => (line.length * size * 0.5 > 104 ? 104 : undefined);
  const ledY = (level: number) => 20 + (PATTERN_PIXELS - level) * 19;

  return (
    <svg className="sticker" width={side} height={side} viewBox="0 0 188 188" role="img" aria-label={`Sticker for ${name}`}>
      <rect x="0.5" y="0.5" width="187" height="187" rx="12" fill="#fff" stroke="#b9b9c0" strokeDasharray="4 3" />
      <rect x="16" y="12" width="44" height="164" rx="8" fill="#1d1d1f" />
      <rect x="24" y={ledY(PATTERN_PIXELS)} width="28" height="13" rx="3" fill="none" stroke="#5a5a60" strokeWidth="1.5" />
      {cells.map((red, level) => (
        <rect key={level} x="24" y={ledY(level)} width="28" height="13" rx="3" fill={red ? RED : '#ffffff'} />
      ))}
      {lines.map((line, k) => (
        <text key={k} x="123" y={94 + (k - (lines.length - 1) / 2) * size * 1.05} textAnchor="middle" dominantBaseline="middle" fill="#1d1d1f"
          fontFamily="'Barlow Condensed', sans-serif" fontWeight="900" fontSize={size}
          textLength={fit(line)} lengthAdjust={fit(line) ? 'spacingAndGlyphs' : undefined}>{line}</text>
      ))}
    </svg>
  );
}
