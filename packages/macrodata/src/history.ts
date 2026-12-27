/**
 * Memory history: automatic snapshots with undo and restore.
 *
 * Snapshots live in a private git directory, `<root>/.history`, so a repository
 * the user keeps in the memory folder is never touched. Only the memory folders
 * below are recorded: `config.json` can hold API keys and must never be.
 *
 * Calls are synchronous and short. They run in the daemon, or on an explicit
 * undo/restore, never while a prompt is being built.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  readFileSync,
  rmSync,
  statSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { devNull } from 'node:os';
import { delimiter, join } from 'node:path';

/** The journal is an append-only log, so undo leaves it alone. */
const UNDO_FOLDERS = ['state', 'entities', 'topics', 'reminders'];
export const HISTORY_FOLDERS = [...UNDO_FOLDERS, 'journal'];

const LOCK_WAIT_MS = 2_000;
const LOCK_STALE_MS = 60_000;
const GIT_TIMEOUT_MS = 15_000;

export interface Change {
  id: string;
  at: string;
  trigger: string;
  files: string[];
}

export interface HistoryStatus {
  state: 'on' | 'off' | 'pending' | 'error';
  at?: number;
  reason?: string;
}

const historyDir = (root: string) => join(root, '.history');
const statusFile = (root: string) => join(historyDir(root), 'mdr-status.json');
const isOff = () => process.env.MACRODATA_HISTORY === 'off';

interface GitLookup {
  path: string;
  platform: string;
  exists(path: string): boolean;
  hasTools(): boolean;
}

/**
 * Find git on the PATH. On macOS `/usr/bin/git` is a stub that opens an
 * "install developer tools" dialog unless the tools are present.
 */
export function findGit(lookup: GitLookup): string | undefined {
  const name = lookup.platform === 'win32' ? 'git.exe' : 'git';
  return lookup.path
    .split(delimiter)
    .map((dir) => join(dir, name))
    .find(
      (file) =>
        lookup.exists(file) &&
        (lookup.platform !== 'darwin' || file !== '/usr/bin/git' || lookup.hasTools()),
    );
}

function gitPath(): string {
  const git = findGit({
    path: String(process.env.PATH),
    platform: process.platform,
    exists: existsSync,
    /* v8 ignore next -- only reached on macOS when the first git is the stub */
    hasTools: () => spawnSync('/usr/bin/xcode-select', ['-p']).status === 0,
  });
  if (!git) throw new Error('git was not found');
  return git;
}

/** Git with the user's own configuration, hooks, signing and ignores shut out. */
function run(root: string, args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  return spawnSync(
    gitPath(),
    [
      `--git-dir=${historyDir(root)}`,
      `--work-tree=${root}`,
      '--literal-pathspecs',
      ...[
        'user.name=mdr',
        'user.email=mdr@localhost',
        'commit.gpgSign=false',
        'core.autocrlf=false',
        `core.hooksPath=${devNull}`,
        `core.excludesFile=${devNull}`,
        `core.attributesFile=${devNull}`,
      ].flatMap((setting) => ['-c', setting]),
      ...args,
    ],
    {
      cwd: root,
      encoding: 'utf-8',
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' },
    },
  );
}

function git(root: string, ...args: string[]): string {
  const result = run(root, args);
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr || String(result.error)}`.trim());
  }
  return result.stdout;
}

const succeeds = (root: string, ...args: string[]) => run(root, args).status === 0;
const hasChanges = (root: string) => succeeds(root, 'rev-parse', '-q', '--verify', 'HEAD');

function lockIsStale(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) return true;
    process.kill(Number(readFileSync(lock, 'utf-8')), 0);
    return false;
  } catch {
    return true;
  }
}

/** One writer at a time across the daemon and every host process. */
function withLock<T>(root: string, action: () => T): T {
  if (isOff()) throw new Error('History is off (MACRODATA_HISTORY=off)');
  const lock = join(root, '.history.lock');
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (lockIsStale(lock)) rmSync(lock, { force: true });
      else if (Date.now() > deadline) throw new Error('History is busy, try again');
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    // We hold the lock, so an index lock can only come from a killed git.
    rmSync(join(historyDir(root), 'index.lock'), { force: true });
    return action();
  } finally {
    rmSync(lock, { force: true });
  }
}

const isLink = (path: string) =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

function record(root: string, trigger: string): boolean {
  if (!existsSync(join(historyDir(root), 'HEAD'))) git(root, 'init', '-q');

  const linked = HISTORY_FOLDERS.filter((folder) => isLink(join(root, folder)));
  const folders = HISTORY_FOLDERS.filter(
    (folder) =>
      !linked.includes(folder) &&
      (existsSync(join(root, folder)) || git(root, 'ls-files', '--', folder) !== ''),
  );
  if (folders.length > 0) git(root, 'add', '-A', '-f', '--', ...folders);

  const changed = !succeeds(root, 'diff', '--cached', '--quiet');
  if (changed) git(root, 'commit', '-q', '-m', trigger);
  if (linked.length > 0) {
    throw new Error(`${linked.join(', ')} is a link to another folder, so it is not recorded`);
  }
  return changed;
}

/** Record the current files. Returns false when nothing changed. */
export function snapshot(root: string, trigger: string): boolean {
  return withLock(root, () => record(root, trigger));
}

/** Snapshot for the daemon: returns the failure reason instead of throwing. */
export function trySnapshot(root: string, trigger: string): string | undefined {
  if (isOff()) return undefined;
  let reason: string | undefined;
  try {
    snapshot(root, trigger);
  } catch (err) {
    reason = (err as Error).message;
  }
  try {
    mkdirSync(historyDir(root), { recursive: true });
    writeFileSync(statusFile(root), JSON.stringify({ at: Date.now(), reason }));
  } catch (err) {
    return (err as Error).message;
  }
  return reason;
}

/** Cheap enough to poll: reads one small file, never runs git. */
export function readHistoryStatus(root: string): HistoryStatus {
  if (isOff()) return { state: 'off' };
  try {
    const { at, reason } = JSON.parse(readFileSync(statusFile(root), 'utf-8')) as HistoryStatus;
    return reason ? { state: 'error', at, reason } : { state: 'on', at };
  } catch {
    return { state: 'pending' };
  }
}

function memoryFile(root: string, file: string): string {
  const parts = file.split('/');
  if (
    parts.length < 2 ||
    !HISTORY_FOLDERS.includes(parts[0]) ||
    parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\'))
  ) {
    throw new Error(`Not a memory file: ${file}`);
  }
  for (let i = 1; i <= parts.length; i++) {
    if (isLink(join(root, ...parts.slice(0, i)))) {
      throw new Error(`${file} goes through a link`);
    }
  }
  return file;
}

function changeId(root: string, id: string): string {
  const known = /^[0-9a-f]{7,40}$/.test(id) && succeeds(root, 'cat-file', '-e', `${id}^{commit}`);
  if (!known) throw new Error(`Unknown change: ${id}`);
  return id;
}

export function listHistory(
  root: string,
  options: { limit?: number; file?: string } = {},
): Change[] {
  return withLock(root, () => {
    if (!hasChanges(root)) return [];
    const out = git(
      root,
      'log',
      '-z',
      '--name-only',
      '--no-renames',
      `--max-count=${options.limit ?? 20}`,
      '--format=%x1e%h%x1f%cI%x1f%s%x1f',
      '--',
      ...(options.file ? [memoryFile(root, options.file)] : HISTORY_FOLDERS),
    );
    return out
      .split('\x1e')
      .slice(1)
      .map((entry) => {
        const [id, at, trigger, files] = entry.split('\x1f');
        return {
          id,
          at,
          trigger,
          files: files
            .split('\0')
            .map((name) => name.replace(/^\n/, ''))
            .filter(Boolean),
        };
      });
  });
}

/** The text diff of one change, optionally for a single file. */
export function diffChange(root: string, id: string, file?: string): string {
  return withLock(root, () =>
    git(
      root,
      'show',
      '--format=',
      '--no-color',
      '--no-ext-diff',
      '--no-renames',
      changeId(root, id),
      '--',
      ...(file ? [memoryFile(root, file)] : HISTORY_FOLDERS),
    ),
  );
}

/** Reverse the latest change outside the journal. Undoing twice redoes it. */
export function undoLatest(root: string): { id: string; files: string[] } {
  return withLock(root, () => {
    record(root, 'before undo');
    const id = hasChanges(root)
      ? git(root, 'log', '--max-count=1', '--format=%h', '--', ...UNDO_FOLDERS).trim()
      : '';
    // The first snapshot has no parent: undoing it would delete all memory.
    if (!id || !succeeds(root, 'rev-parse', '-q', '--verify', `${id}^`)) {
      throw new Error('Nothing to undo');
    }

    const files = git(
      root,
      'diff-tree',
      '-r',
      '-z',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      id,
      '--',
      ...UNDO_FOLDERS,
    )
      .split('\0')
      .filter(Boolean);
    for (const file of files) {
      memoryFile(root, file);
      if (succeeds(root, 'cat-file', '-e', `${id}^:${file}`)) {
        git(root, 'checkout', '-q', `${id}^`, '--', file);
      } else {
        rmSync(join(root, file), { force: true });
      }
    }
    record(root, `undo ${id}`);
    return { id, files };
  });
}

/** Put one file back to its version at a change, or just before that change. */
export function restoreFile(
  root: string,
  file: string,
  id: string,
  options: { before?: boolean } = {},
): void {
  withLock(root, () => {
    memoryFile(root, file);
    const version = options.before ? `${changeId(root, id)}^` : changeId(root, id);
    if (!succeeds(root, 'cat-file', '-e', `${version}:${file}`)) {
      throw new Error(`${file} did not exist in that version`);
    }
    record(root, 'before restore');
    git(root, 'checkout', '-q', version, '--', file);
    record(root, `restore ${file} from ${id}`);
  });
}

/** Erase every old version, then start again from the files as they are now. */
export function clearHistory(root: string): void {
  withLock(root, () => {
    rmSync(historyDir(root), { recursive: true, force: true });
    record(root, 'history cleared');
  });
}
