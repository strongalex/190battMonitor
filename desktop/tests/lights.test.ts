import { describe, expect, it } from 'vitest';
import { barPixels, BarInput, LIGHT } from '../src/lib/lights';

// one letter per pixel, bottom to top, matching firmware/test/test_firmware.cpp
const NAMES: Record<string, string> = {
  [LIGHT.green]: 'G', [LIGHT.yellow]: 'Y', [LIGHT.orange]: 'O', [LIGHT.red]: 'R',
  [LIGHT.blue]: 'B', [LIGHT.purple]: 'P', [LIGHT.magenta]: 'M', [LIGHT.white]: 'W', [LIGHT.empty]: 'w', [LIGHT.check]: 'c',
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
    expect(bar({ state: 'CHECK' })).toBe('cccccccc'); // the sweep runs over the whole bar
    expect(bar({ state: 'CHECK', orderOn: true, q: 'N' })).toBe('cccccccB');
    expect(bar({ state: 'TAPER', pct: 90 })).toBe('OOOOOOOO');
    expect(bar({ state: 'CHARGING', pct: 30 })).toBe('YYYY....');
    expect(bar({ state: 'FAULT' })).toBe('M.......');
    expect(bar({ identify: true })).toBe('WWWWWWWW');
    expect(bar({ mark: 6 })).toBe('GGGGGGGB'); // a manual light blue mark
    expect(bar({ mark: 8 })).toBe('GGGGGGGP'); // a manual purple mark looks the same as used
  });
});

describe('battery patterns', () => {
  it('shows the battery set to an empty bay as its red and white pattern', () => {
    const pat = (b: Partial<BarInput>) =>
      barPixels({ state: 'EMPTY', pct: 0, q: '-', orderOn: false, mark: 0, identify: false, ...b })
        .map((p) => (p.color === LIGHT.patRed ? 'R' : p.color === LIGHT.patWhite ? 'W' : p.color ? NAMES[p.color] ?? '?' : '.'))
        .join('');
    // the same as testBatteryPattern in firmware/test/test_firmware.cpp
    expect(pat({ batt: 1 })).toBe('RRRWWWW.');
    expect(pat({ batt: 2 })).toBe('WWWWRRR.');
    expect(pat({ batt: 1, mark: 6 })).toBe('RRRWWWWB');
    expect(pat({ batt: 250, mark: 5 })).toBe('RWRWWRWG');
    expect(pat({ batt: 0 })).toBe('w.......');
    expect(pat({ batt: 1, state: 'FULL', pct: 100 })).toBe('GGGGGGGG');
  });
});
