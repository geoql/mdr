import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { historyTool } from '../src/history-tools.js';
import { snapshot } from '../src/history.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mdr-history-tools-'));
  vi.stubEnv('MACRODATA_HISTORY', '');
  vi.stubEnv('MACRODATA_ROOT', root);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test('a change that touches many files lists a few and counts the rest', () => {
  mkdirSync(join(root, 'state'));
  for (let i = 10; i < 22; i++) writeFileSync(join(root, 'state', `f${i}.md`), 'x');
  snapshot(root, 'daemon start');

  const [change] = JSON.parse(historyTool({})).changes;

  expect(change.files).toEqual(
    [10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((i) => `state/f${i}.md`),
  );
  expect(change.moreFiles).toBe(2);
});

test('a small change lists every file and no count', () => {
  mkdirSync(join(root, 'state'));
  writeFileSync(join(root, 'state', 'today.md'), 'x');
  snapshot(root, 'edit');

  const [change] = JSON.parse(historyTool({})).changes;

  expect(change.files).toEqual(['state/today.md']);
  expect(change).not.toHaveProperty('moreFiles');
});
