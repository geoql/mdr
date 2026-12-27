import { expect, test } from 'vitest';
import {
  failureReason,
  hasEarlierVersion,
  historyOptions,
  restoreMessage,
} from '../opencode/tui/history.js';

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

test('undo and restore rows hide internal ids', () => {
  const at = '2026-12-27T11:00:00Z';
  const rows = ['undo 4c2c830', 'restore a from 4c2c830', 'before job'].map((trigger) => ({
    id: 'x',
    at,
    trigger,
    files: ['a'],
  }));
  expect(historyOptions(rows, Date.parse(at)).map((o) => o.description)).toEqual([
    'undo',
    'restore',
    'before job',
  ]);
});

test('the confirm message asks first, hides git headers and stays short', () => {
  const short = restoreMessage('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-good\n+bad\n');
  expect(short.split('\n')).toEqual([
    'Put the whole file back to before this change?',
    'The current version stays in history.',
    '',
    '-good',
    '+bad',
  ]);

  const long = restoreMessage(`@@ -1 +1 @@\n+${'x'.repeat(200)}\n${'+y\n'.repeat(30)}`);
  expect(long).toContain(`+${'x'.repeat(47)}…`);
  expect(long).toContain('… 23 more lines');
  expect(long.split('\n')).toHaveLength(12);
  expect(restoreMessage('')).toContain('(no text to show)');
});

test('a file created by the change has no earlier version', () => {
  expect(hasEarlierVersion('diff --git a/x b/x\nnew file mode 100644\n@@ -0,0 +1 @@\n+a')).toBe(
    false,
  );
  expect(hasEarlierVersion('diff --git a/x b/x\n@@ -1 +1 @@\n+new file mode 1')).toBe(true);
});

test('failures read as plain sentences', () => {
  expect(failureReason({ data: { reason: 'Error: Unknown change: x' } })).toBe('Unknown change: x');
  expect(failureReason(new Error('offline'))).toBe('offline');
  expect(failureReason(null)).toBe('null');
});
