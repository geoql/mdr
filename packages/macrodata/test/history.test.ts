import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  clearHistory,
  diffChange,
  findGit,
  listHistory,
  readHistoryStatus,
  restoreFile,
  snapshot,
  trySnapshot,
  undoLatest,
} from '../src/history.js';

let root: string;

function put(file: string, content: string) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
const read = (file: string) => readFileSync(join(root, file), 'utf-8');

beforeEach(() => {
  vi.stubEnv('MACRODATA_HISTORY', '');
  root = mkdtempSync(join(tmpdir(), 'mdr-history-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('snapshot', () => {
  test('records memory folders and nothing else', () => {
    put('state/today.md', 'one');
    put('entities/projects/a.md', 'a');
    put('config.json', '{"apiKey":"secret"}');
    put('.daemon.log', 'log');

    expect(snapshot(root, 'daemon start')).toBe(true);

    const [change] = listHistory(root);
    expect(change.trigger).toBe('daemon start');
    expect(change.files).toEqual(['entities/projects/a.md', 'state/today.md']);
    expect(Date.parse(change.at)).not.toBeNaN();
  });

  test('does nothing when nothing changed', () => {
    put('state/today.md', 'one');
    snapshot(root, 'first');
    expect(snapshot(root, 'second')).toBe(false);
    expect(listHistory(root)).toHaveLength(1);
  });

  test('handles an empty memory folder', () => {
    expect(snapshot(root, 'empty')).toBe(false);
    expect(listHistory(root)).toEqual([]);
  });

  test('records a deleted folder', () => {
    put('topics/x.md', 'x');
    snapshot(root, 'add');
    rmSync(join(root, 'topics'), { recursive: true });
    expect(snapshot(root, 'delete')).toBe(true);
    expect(listHistory(root)[0].files).toEqual(['topics/x.md']);
  });

  test('ignores global signing, hooks and ignore rules, and inherited GIT_ variables', () => {
    const home = join(root, 'home');
    put('home/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
    chmodSync(join(home, 'hooks/pre-commit'), 0o755);
    put('home/ignore', '*.md\n');
    put(
      'home/gitconfig',
      `[commit]\n gpgsign = true\n[gpg]\n program = /usr/bin/false\n[core]\n hooksPath = ${home}/hooks\n excludesFile = ${home}/ignore\n`,
    );
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, 'gitconfig'));
    vi.stubEnv('GIT_DIR', join(home, 'elsewhere'));
    put('state/today.md', 'one');

    expect(snapshot(root, 'isolated')).toBe(true);
    expect(existsSync(join(home, 'elsewhere'))).toBe(false);
  });

  test("leaves a user's own repository untouched", () => {
    put('state/today.md', 'one');
    execFileSync('git', ['init', '-q', root]);
    const before = read('.git/HEAD');
    snapshot(root, 'x');
    expect(read('.git/HEAD')).toBe(before);
    expect(existsSync(join(root, '.git/index'))).toBe(false);
  });

  test('reports a linked folder but still records the others', () => {
    put('elsewhere/today.md', 'x');
    symlinkSync(join(root, 'elsewhere'), join(root, 'state'));
    put('entities/a.md', 'a');
    expect(() => snapshot(root, 'x')).toThrow('state is a link');
    expect(listHistory(root)[0].files).toEqual(['entities/a.md']);
  });
});

describe('listHistory and diffChange', () => {
  test('filters by file, honours the limit and shows the diff', () => {
    put('state/today.md', 'one\n');
    put('state/human.md', 'h\n');
    snapshot(root, 'first');
    put('state/today.md', 'two\n');
    snapshot(root, 'second');

    expect(listHistory(root, { file: 'state/human.md' }).map((c) => c.trigger)).toEqual(['first']);
    const [latest, ...rest] = listHistory(root, { limit: 1 });
    expect(rest).toEqual([]);
    expect(diffChange(root, latest.id)).toContain('-one\n+two');
    expect(diffChange(root, latest.id, 'state/human.md')).toBe('');
  });

  test('keeps unusual file names intact', () => {
    put('entities/people/zoë "z".md', 'x');
    snapshot(root, 'x');
    expect(listHistory(root)[0].files).toEqual(['entities/people/zoë "z".md']);
  });

  test('rejects ids that are not change ids', () => {
    put('state/a.md', 'x');
    snapshot(root, 'x');
    expect(() => diffChange(root, '--output=/tmp/x')).toThrow('Unknown change');
    expect(() => diffChange(root, 'abcdef1')).toThrow('Unknown change');
  });
});

describe('undoLatest', () => {
  test('reverses an overwrite, an addition and a deletion together', () => {
    put('state/today.md', 'good');
    put('entities/gone.md', 'keep me');
    snapshot(root, 'first');
    put('state/today.md', 'bad');
    put('entities/new.md', 'new');
    rmSync(join(root, 'entities/gone.md'));

    const undone = undoLatest(root);

    expect(undone.files).toEqual(['entities/gone.md', 'entities/new.md', 'state/today.md']);
    expect(read('state/today.md')).toBe('good');
    expect(read('entities/gone.md')).toBe('keep me');
    expect(existsSync(join(root, 'entities/new.md'))).toBe(false);
  });

  test('an undo can itself be undone', () => {
    put('state/today.md', 'good');
    snapshot(root, 'first');
    put('state/today.md', 'bad');
    undoLatest(root);
    undoLatest(root);
    expect(read('state/today.md')).toBe('bad');
  });

  test('skips journal-only changes and never rewrites the journal', () => {
    put('state/today.md', 'good');
    put('journal/d.jsonl', '1\n');
    snapshot(root, 'first');
    put('state/today.md', 'bad');
    put('journal/d.jsonl', '1\n2\n');
    snapshot(root, 'mixed');
    put('journal/d.jsonl', '1\n2\n3\n');

    expect(undoLatest(root).files).toEqual(['state/today.md']);
    expect(read('state/today.md')).toBe('good');
    expect(read('journal/d.jsonl')).toBe('1\n2\n3\n');
  });

  test('refuses to undo the first snapshot', () => {
    expect(() => undoLatest(root)).toThrow('Nothing to undo');
    put('state/today.md', 'only');
    expect(() => undoLatest(root)).toThrow('Nothing to undo');
    expect(read('state/today.md')).toBe('only');
  });
});

describe('restoreFile', () => {
  test('restores a file at a change, and a deleted file from before it', () => {
    put('state/today.md', 'v1');
    snapshot(root, 'v1');
    const v1 = listHistory(root)[0].id;
    put('state/today.md', 'v2');
    snapshot(root, 'v2');
    restoreFile(root, 'state/today.md', v1);
    expect(read('state/today.md')).toBe('v1');

    rmSync(join(root, 'state/today.md'));
    snapshot(root, 'deleted');
    const deleted = listHistory(root)[0].id;
    expect(() => restoreFile(root, 'state/today.md', deleted)).toThrow('did not exist');
    restoreFile(root, 'state/today.md', deleted, { before: true });
    expect(read('state/today.md')).toBe('v1');
  });

  test('records unsaved edits first, so the restore is reversible', () => {
    put('state/today.md', 'v1');
    snapshot(root, 'v1');
    const v1 = listHistory(root)[0].id;
    put('state/today.md', 'unsaved');
    restoreFile(root, 'state/today.md', v1);
    undoLatest(root);
    expect(read('state/today.md')).toBe('unsaved');
  });

  test('rejects paths outside the recorded folders and through links', () => {
    put('state/today.md', 'v1');
    snapshot(root, 'v1');
    const { id } = listHistory(root)[0];
    for (const bad of ['../x', 'state/../config.json', 'config.json', '/etc/passwd', 'state']) {
      expect(() => restoreFile(root, bad, id)).toThrow('Not a memory file');
    }
    put('outside/f.md', 'x');
    symlinkSync(join(root, 'outside'), join(root, 'state/link'));
    expect(() => restoreFile(root, 'state/link/f.md', id)).toThrow('link');
  });

  test('before the first change there is no version', () => {
    put('state/today.md', 'v1');
    snapshot(root, 'v1');
    const { id } = listHistory(root)[0];
    expect(() => restoreFile(root, 'state/today.md', id, { before: true })).toThrow(
      'did not exist',
    );
  });
});

describe('clearHistory', () => {
  test('erases old versions and starts again from the current files', () => {
    put('state/today.md', 'secret');
    snapshot(root, 'first');
    put('state/today.md', 'clean');
    clearHistory(root);
    const changes = listHistory(root);
    expect(changes.map((c) => c.trigger)).toEqual(['history cleared']);
    expect(diffChange(root, changes[0].id)).not.toContain('secret');
  });
});

describe('locking', () => {
  test('clears a lock left by a dead process, an unreadable one, and an old one', () => {
    const lock = join(root, '.history.lock');
    put('state/a.md', '1');
    writeFileSync(lock, '2147483646');
    expect(snapshot(root, 'dead')).toBe(true);

    put('state/a.md', '2');
    writeFileSync(lock, String(process.pid));
    utimesSync(lock, new Date(0), new Date(0));
    expect(snapshot(root, 'old')).toBe(true);
    expect(existsSync(lock)).toBe(false);
  });

  test('gives up when another live process holds the lock', () => {
    put('state/a.md', '1');
    writeFileSync(join(root, '.history.lock'), String(process.pid));
    expect(() => snapshot(root, 'x')).toThrow('busy');
    expect(existsSync(join(root, '.history.lock'))).toBe(true);
  });

  test('recovers from an index lock left by a killed git', () => {
    put('state/a.md', '1');
    snapshot(root, 'first');
    put('.history/index.lock', '');
    put('state/a.md', '2');
    expect(snapshot(root, 'second')).toBe(true);
  });

  test('surfaces a lock that cannot be created', () => {
    expect(() => snapshot(join(root, 'missing'), 'x')).toThrow('ENOENT');
  });
});

describe('trySnapshot and readHistoryStatus', () => {
  test('pending, then on with the time of the last check', () => {
    expect(readHistoryStatus(root)).toEqual({ state: 'pending' });
    put('state/a.md', '1');
    expect(trySnapshot(root, 'x')).toBeUndefined();
    expect(readHistoryStatus(root)).toEqual({ state: 'on', at: expect.any(Number) });
  });

  test('a missing git is reported, never thrown', () => {
    vi.stubEnv('PATH', join(root, 'empty'));
    put('state/a.md', '1');
    expect(trySnapshot(root, 'x')).toBe('git was not found');
    expect(readHistoryStatus(root)).toMatchObject({ state: 'error', reason: 'git was not found' });
  });

  test('a failure to record the status is still returned', () => {
    put('.history', 'a file where the folder should be');
    expect(trySnapshot(root, 'x')).toContain('EEXIST');
  });

  test('git failures carry their message', () => {
    put('.history/HEAD', 'garbage');
    put('state/a.md', '1');
    expect(trySnapshot(root, 'x')).toMatch(/^git /);
  });

  test('a git that cannot start is reported', () => {
    put('bin/git', 'not executable');
    chmodSync(join(root, 'bin/git'), 0o644);
    vi.stubEnv('PATH', join(root, 'bin'));
    put('state/a.md', '1');
    expect(trySnapshot(root, 'x')).toContain('EACCES');
  });

  test('MACRODATA_HISTORY=off disables recording and commands', () => {
    vi.stubEnv('MACRODATA_HISTORY', 'off');
    put('state/a.md', '1');
    expect(trySnapshot(root, 'x')).toBeUndefined();
    expect(existsSync(join(root, '.history'))).toBe(false);
    expect(readHistoryStatus(root)).toEqual({ state: 'off' });
    expect(() => undoLatest(root)).toThrow('History is off');
    expect(() => listHistory(root)).toThrow('History is off');
  });
});

describe('findGit', () => {
  test('skips the macOS stub when developer tools are missing', () => {
    const exists = (p: string) => p === '/usr/bin/git';
    expect(findGit({ path: '/usr/bin', platform: 'darwin', exists, hasTools: () => false })).toBe(
      undefined,
    );
    expect(findGit({ path: '/usr/bin', platform: 'darwin', exists, hasTools: () => true })).toBe(
      '/usr/bin/git',
    );
    expect(findGit({ path: '/usr/bin', platform: 'linux', exists, hasTools: () => false })).toBe(
      '/usr/bin/git',
    );
  });

  test('prefers a real git later on the path, and knows the Windows name', () => {
    expect(
      findGit({
        path: ['/usr/bin', '/opt/bin'].join(process.platform === 'win32' ? ';' : ':'),
        platform: 'darwin',
        exists: () => true,
        hasTools: () => false,
      }),
    ).toBe('/opt/bin/git');
    expect(
      findGit({ path: '/x', platform: 'win32', exists: () => true, hasTools: () => false }),
    ).toBe(join('/x', 'git.exe'));
  });
});
