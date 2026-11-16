import { describe, expect, it } from 'vitest';
import { barPixels, BarInput, LIGHT } from '../src/lib/lights';

// one letter per pixel, bottom to top, matching firmware/test/test_firmware.cpp
const NAMES: Record<string, string> = {
  [LIGHT.green]: 'G', [LIGHT.yellow]: 'Y', [LIGHT.orange]: 'O', [LIGHT.red]: 'R',
  [LIGHT.blue]: 'B', [LIGHT.purple]: 'P', [LIGHT.magenta]: 'M', [LIGHT.white]: 'W', [LIGHT.empty]: 'w',
};
const bar = (b: Partial<BarInput>) =>
  barPixels({ state: 'FULL', pct: 100, q: '-', orderOn: false, mark: 0, identify: false, ...b })
    .map((p) => (p.color ? NAMES[p.color] ?? '?' : '.'))
    .join('');

describe('lightbar preview matches the firmware', () => {
  it('uses the whole bar when the order is off or the bay is not in it', () => {
    expect(bar({})).toBe('GGGGGGGG');
    expect(bar({ orderOn: true, q: '-' })).toBe('GGGGGGGG');
  });

  it('gives bays in the order a top light and no gap', () => {
    expect(bar({ orderOn: true, q: 'N' })).toBe('GGGGGGGB');
    expect(bar({ orderOn: true, q: 'Q' })).toBe('GGGGGGG.');
    expect(bar({ orderOn: true, q: 'U', state: 'CHARGING', pct: 75 - 1 })).toBe('YYYYYYYP');
    expect(bar({ orderOn: true, q: 'U', state: 'EMPTY' })).toBe('w.......');
  });

  it('marks a cart backup with steady white on top, only while it is in the rack', () => {
    expect(bar({ backup: true })).toBe('GGGGGGGW');
    expect(bar({ backup: true, state: 'CHARGING', pct: 30 })).toBe('YYY....W');
    expect(bar({ backup: true, state: 'EMPTY' })).toBe('w.......');
    expect(bar({ backup: true, mark: 2 })).toBe('GGGGGGGR'); // a manual mark wins
  });

  it('shows the other states', () => {
    expect(bar({ state: 'IDLE' })).toBe('RRRRRRRR');
    expect(bar({ state: 'TAPER', pct: 90 })).toBe('OOOOOOOO');
    expect(bar({ state: 'CHARGING', pct: 30 })).toBe('YYYY....');
    expect(bar({ state: 'FAULT' })).toBe('M.......');
    expect(bar({ identify: true })).toBe('WWWWWWWW');
    expect(bar({ mark: 6 })).toBe('GGGGGGGB'); // a manual light blue mark
    expect(bar({ mark: 8 })).toBe('GGGGGGGP'); // a manual purple mark looks the same as used
  });
});
