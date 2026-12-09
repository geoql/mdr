import { describe, expect, test } from 'vitest';
import { approxTokens, formatAge, formatBytes, sparkline } from '../opencode/tui/format.js';

describe('formatBytes', () => {
  test.each([
    [0, '0 B'],
    [500, '500 B'],
    [1536, '1.5 KB'],
    [2_097_152, '2.0 MB'],
  ])('%i → %s', (n, out) => expect(formatBytes(n)).toBe(out));
});

describe('approxTokens', () => {
  test.each([
    [0, '≈0'],
    [300, '≈75'],
    [8400, '≈2.1k'],
    [8_000_000, '≈2.0M'],
  ])('%i bytes → %s', (n, out) => expect(approxTokens(n)).toBe(out));
});

describe('formatAge', () => {
  test.each([
    [400, '0s'],
    [12_000, '12s'],
    [180_000, '3m'],
    [7_200_000, '2h'],
    [172_800_000, '2d'],
  ])('%i ms → %s', (ms, out) => expect(formatAge(ms)).toBe(out));
});

describe('sparkline', () => {
  test('empty input gives an empty line', () => expect(sparkline([])).toBe(''));
  test('scales between min and max', () => expect(sparkline([0, 4, 8])).toBe('▁▄█'));
  test('a constant series sits mid-height', () => expect(sparkline([5, 5, 5])).toBe('▄▄▄'));
});
