import { expect, test } from 'vitest';
import { failureReason, historyOptions, restoreMessage } from '../opencode/tui/history.js';

test('one row per changed file, with its age', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const changes = [
    { id: 'abc1234', at: '2026-12-27T11:00:00Z', trigger: 'files changed', files: ['a', 'b'] },
  ];
  expect(historyOptions(changes, now)).toEqual([
    {
      title: 'a',
      description: 'files changed',
      footer: '1h ago',
      value: { id: 'abc1234', file: 'a' },
    },
    {
      title: 'b',
      description: 'files changed',
      footer: '1h ago',
      value: { id: 'abc1234', file: 'b' },
    },
  ]);
});

test('the confirm message hides git headers and shortens long diffs', () => {
  const short = restoreMessage('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-good\n+bad\n');
  expect(short.split('\n').slice(0, 3)).toEqual(['@@ -1 +1 @@', '-good', '+bad']);
  expect(short).toContain('before this change?');

  const long = restoreMessage(`@@ -1 +1 @@\n${'x'.repeat(200)}\n${'+y\n'.repeat(30)}`);
  expect(long).toContain(`${'x'.repeat(100)}…`);
  expect(long).toContain('… 8 more lines');
  expect(restoreMessage('')).toContain('(no text to show)');
});

test('failures read as plain sentences', () => {
  expect(failureReason({ data: { reason: 'Error: Unknown change: x' } })).toBe('Unknown change: x');
  expect(failureReason(new Error('offline'))).toBe('offline');
  expect(failureReason(null)).toBe('null');
});
