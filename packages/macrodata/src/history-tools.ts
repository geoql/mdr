/**
 * The memory-history tools, shared by the MCP server and the OpenCode plugin.
 * Each returns a JSON string and reports failures instead of throwing.
 */

import { getStateRoot } from './config.js';
import {
  type Change,
  clearHistory,
  diffChange,
  listHistory,
  restoreFile,
  undoLatest,
} from './history.js';

const MAX_DIFF_CHARS = 20_000;
// A first snapshot touches every memory file; listing them all floods the agent's context.
const MAX_FILES_PER_CHANGE = 10;

export const HISTORY_DESCRIPTIONS = {
  history:
    'List recorded changes to memory files (state, entities, topics, journal, reminders), newest first. Pass an id to see the diff of one change.',
  undo: 'Reverse the latest change to memory files, except the journal. Undoing again redoes it. Check macrodata history first so you know what will be reversed.',
  restore:
    'Restore one memory file to its version at a change id from history. Replaces the whole file; the current version stays in history.',
  clear_history:
    'Permanently delete all old versions of memory files. Current files are kept. Cannot be undone. Use only when the user explicitly asks, for example after a secret was saved by mistake.',
};

export interface HistoryArgs {
  limit?: number;
  file?: string;
  id?: string;
}

function brief(change: Change) {
  const moreFiles = change.files.length - MAX_FILES_PER_CHANGE;
  if (moreFiles <= 0) return change;
  return { ...change, files: change.files.slice(0, MAX_FILES_PER_CHANGE), moreFiles };
}

function attempt(action: () => Record<string, unknown>): string {
  try {
    return JSON.stringify({ success: true, ...action() });
  } catch (err) {
    return JSON.stringify({ success: false, error: (err as Error).message });
  }
}

export function historyTool({ id, file, limit }: HistoryArgs): string {
  return attempt(() => {
    if (!id) return { changes: listHistory(getStateRoot(), { file, limit }).map(brief) };
    const diff = diffChange(getStateRoot(), id, file);
    return diff.length > MAX_DIFF_CHARS
      ? { diff: diff.slice(0, MAX_DIFF_CHARS), truncated: true }
      : { diff };
  });
}

export function undoTool(): string {
  return attempt(() => ({ undone: undoLatest(getStateRoot()) }));
}

export function restoreTool({ file, id }: { file: string; id: string }): string {
  return attempt(() => {
    restoreFile(getStateRoot(), file, id);
    return { restored: file, from: id };
  });
}

export function clearHistoryTool({ confirm }: { confirm: boolean }): string {
  return attempt(() => {
    if (!confirm) throw new Error('Set confirm to true to delete all history');
    clearHistory(getStateRoot());
    return { message: 'All old versions were deleted. Current files were kept.' };
  });
}
