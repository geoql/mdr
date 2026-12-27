/** Pure text for `/mdr-history`: list rows, the confirm message and failures. */

import type { HistoryOut } from '../rpc.js';
import { formatAge } from './format.js';

// The host's confirm dialog is about 50 columns wide and does not scroll: a
// longer message pushes its buttons off the screen.
const MAX_DIFF_LINES = 8;
const MAX_LINE_CHARS = 48;

export interface HistoryOption {
  title: string;
  description: string;
  footer: string;
  value: { id: string; file: string };
}

/** One row per changed file, newest change first. */
export function historyOptions(changes: HistoryOut['changes'], now: number): HistoryOption[] {
  return changes.flatMap((change) =>
    change.files.map((file) => ({
      title: file,
      description: change.trigger.replace(/^(undo|restore) .*/, '$1'),
      footer: `${formatAge(now - Date.parse(change.at))} ago`,
      value: { id: change.id, file },
    })),
  );
}

/** A file that a change created has no earlier version to go back to. */
export function hasEarlierVersion(diff: string): boolean {
  return !/^new file mode /m.test(diff);
}

export function restoreMessage(diff: string): string {
  // Skip the git headers, which mean nothing here.
  const all = diff.split('\n');
  const start = all.findIndex((line) => line.startsWith('@@'));
  const lines =
    start === -1 ? ['(no text to show)'] : all.slice(start).filter((line) => /^[+-]./.test(line));
  const shown = lines
    .slice(0, MAX_DIFF_LINES)
    .map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line));
  if (lines.length > MAX_DIFF_LINES) shown.push(`… ${lines.length - MAX_DIFF_LINES} more lines`);
  return [
    'Put the whole file back to before this change?',
    'The current version stays in history.',
    '',
    ...shown,
  ].join('\n');
}

export function failureReason(err: unknown): string {
  const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
  return (reason ?? String(err)).replace(/^Error: /, '');
}
