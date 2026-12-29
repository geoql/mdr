import { describe, expect, test } from 'vitest';
import { keywordScores } from '../src/keywords';

const best = (query: string, texts: string[]) => {
  const scores = keywordScores(query, texts);
  return scores.indexOf(Math.max(...scores));
};

describe('keywordScores', () => {
  test('finds an exact name, whatever its case', () => {
    expect(best('opencode_db', ['the database moved', 'set OPENCODE_DB first', 'a db'])).toBe(1);
  });

  test('finds one part of a joined name', () => {
    expect(keywordScores('planner', ['see daily-planner.ts', 'see notes'])).toEqual([
      expect.any(Number),
      0,
    ]);
    expect(keywordScores('planner', ['see daily-planner.ts', 'see notes'])[0]).toBeGreaterThan(0);
  });

  test('a rare word counts more than a common one', () => {
    expect(best('the kubernetes', ['the the the', 'kubernetes', 'the end', 'the start'])).toBe(1);
  });

  test('stays between 0 and 1', () => {
    for (const score of keywordScores('alpha beta', ['alpha beta', 'alpha '.repeat(500), 'x'])) {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
  });

  test('a query without words scores nothing', () => {
    expect(keywordScores('?!', ['alpha', ''])).toEqual([0, 0]);
    expect(keywordScores('alpha', ['__', 'alpha'])[0]).toBe(0);
  });
});
