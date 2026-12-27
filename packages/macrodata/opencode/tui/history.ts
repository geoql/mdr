/** Pure text for `/mdr-history`: list rows, the confirm message and failures. */

import type { HistoryOut } from '../rpc.js';
import { formatAge } from './format.js';

const MAX_DIFF_LINES = 24;
const MAX_LINE_CHARS = 100;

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
      description: change.trigger,
      footer: `${formatAge(now - Date.parse(change.at))} ago`,
      value: { id: change.id, file },
    })),
  );
}

export function restoreMessage(diff: string): string {
  // The lines before the first hunk are git headers, which mean nothing here.
  const all = diff.split('\n');
  const start = all.findIndex((line) => line.startsWith('@@'));
  const lines = start === -1 ? ['(no text to show)'] : all.slice(start).filter(Boolean);
  const shown = lines
    .slice(0, MAX_DIFF_LINES)
    .map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line));
  if (lines.length > MAX_DIFF_LINES) shown.push(`… ${lines.length - MAX_DIFF_LINES} more lines`);
  return [
    ...shown,
    '',
    'Restore the whole file to how it was before this change?',
    'The current version stays in history.',
  ].join('\n');
}

export function failureReason(err: unknown): string {
  const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
  return (reason ?? String(err)).replace(/^Error: /, '');
}
