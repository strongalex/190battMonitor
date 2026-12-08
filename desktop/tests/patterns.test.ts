import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BATT_PATTERNS, battPattern, PATTERN_PIXELS, patternTwins } from '../src/lib/patterns';

const bits = (p: number) => p.toString(2).split('').filter((c) => c === '1').length;

describe('battery patterns', () => {
  it('matches the firmware table', () => {
    const src = readFileSync(join(__dirname, '../../firmware/batt_monitor/batt_monitor.ino'), 'utf8');
    const block = /BATT_PATTERNS\[\] PROGMEM = \{([^}]*)\}/.exec(src);
    expect(block).not.toBeNull();
    const fw = block![1].split(',').map((x) => x.trim()).filter(Boolean).map((x) => parseInt(x, 16));
    expect(fw).toEqual(BATT_PATTERNS);
  });

  it('never looks like a solid bar, and never repeats before 112', () => {
    expect(new Set(BATT_PATTERNS).size).toBe(BATT_PATTERNS.length);
    for (const p of BATT_PATTERNS) {
      expect(p).toBeLessThan(1 << PATTERN_PIXELS);
      expect(bits(p)).toBeGreaterThanOrEqual(2);
      expect(PATTERN_PIXELS - bits(p)).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps the first ten at least three lights apart', () => {
    for (let a = 1; a <= 10; a++) for (let b = a + 1; b <= 10; b++) expect(bits(battPattern(a) ^ battPattern(b))).toBeGreaterThanOrEqual(3);
  });

  it('finds batteries that share a pattern', () => {
    expect(patternTwins(1, [1, 2, 3])).toEqual([]);
    expect(patternTwins(1, [1, 113, 5])).toEqual([113]);
  });
});
