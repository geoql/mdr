import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createStatsReader, readHealth } from '../opencode/status.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mdr-status-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeDaemon(pid: number, heartbeatAgeMs: number) {
  writeFileSync(join(root, '.daemon.pid'), String(pid));
  writeFileSync(join(root, '.daemon.heartbeat'), String(NOW - heartbeatAgeMs));
}

function writeReminder(name: string, body: unknown) {
  mkdirSync(join(root, 'reminders'), { recursive: true });
  writeFileSync(join(root, 'reminders', name), JSON.stringify(body));
}

describe('readHealth', () => {
  test('alive when pid running and heartbeat fresh', () => {
    writeDaemon(process.pid, 30_000);
    const started = new Date(NOW - 600_000);
    utimesSync(join(root, '.daemon.pid'), started, started);

    expect(readHealth(root, NOW).daemon).toEqual({
      alive: true,
      pid: process.pid,
      heartbeatAgeMs: 30_000,
      uptimeMs: 600_000,
    });
  });

  test('not alive when pid file missing', () => {
    expect(readHealth(root, NOW).daemon).toEqual({ alive: false });
  });

  test('not alive when pid file is not a number', () => {
    writeFileSync(join(root, '.daemon.pid'), 'garbage');
    expect(readHealth(root, NOW).daemon).toEqual({ alive: false });
  });

  test('not alive when process dead', () => {
    writeDaemon(2147483646, 1_000);
    expect(readHealth(root, NOW).daemon).toMatchObject({ alive: false, pid: 2147483646 });
  });

  test('not alive when heartbeat older than 180s', () => {
    writeDaemon(process.pid, 180_001);
    expect(readHealth(root, NOW).daemon).toMatchObject({ alive: false, heartbeatAgeMs: 180_001 });
  });

  test('not alive when heartbeat missing or unreadable', () => {
    writeFileSync(join(root, '.daemon.pid'), String(process.pid));
    expect(readHealth(root, NOW).daemon).toMatchObject({ alive: false, pid: process.pid });
    writeFileSync(join(root, '.daemon.heartbeat'), 'nope');
    expect(readHealth(root, NOW).daemon.heartbeatAgeMs).toBeUndefined();
  });

  test('lists cron and once schedules with next run, soonest first', () => {
    writeReminder('morning.json', {
      id: 'morning-prep',
      type: 'cron',
      expression: '0 9 * * *',
      description: 'Morning prep',
    });
    writeReminder('soon.json', {
      id: 'soon',
      type: 'once',
      expression: '2026-12-10T12:30:00.000Z',
      description: 'Soon',
    });

    const { schedules } = readHealth(root, NOW);
    expect(schedules[0]).toEqual({
      id: 'soon',
      description: 'Soon',
      kind: 'once',
      next: '2026-12-10T12:30:00.000Z',
    });
    expect(schedules[1]).toMatchObject({ id: 'morning-prep', kind: 'cron' });
    expect(Date.parse(schedules[1].next ?? '')).toBeGreaterThan(NOW);
  });

  test('past once has next null and sorts last', () => {
    writeReminder('past.json', {
      id: 'past',
      type: 'once',
      expression: '2026-12-01T00:00:00.000Z',
      description: 'Past',
    });
    writeReminder('cron.json', {
      id: 'c',
      type: 'cron',
      expression: '0 2 * * *',
      description: 'C',
    });
    const { schedules } = readHealth(root, NOW);
    expect(schedules.map((s) => s.id)).toEqual(['c', 'past']);
    expect(schedules[1].next).toBeNull();
  });

  test('cron pattern with no future run has next null', () => {
    writeReminder('done.json', {
      id: 'done',
      type: 'cron',
      expression: '2020-01-01T00:00:00',
      description: 'Done',
    });
    expect(readHealth(root, NOW).schedules[0].next).toBeNull();
  });

  test('skips unreadable reminder files and non-json entries', () => {
    writeReminder('bad.json', 'not an object');
    mkdirSync(join(root, 'reminders'), { recursive: true });
    writeFileSync(join(root, 'reminders', 'broken.json'), '{');
    writeFileSync(join(root, 'reminders', 'notes.txt'), 'x');
    writeReminder('badcron.json', { id: 'x', type: 'cron', expression: 'nope', description: 'x' });
    expect(readHealth(root, NOW).schedules).toEqual([
      { id: 'x', description: 'x', kind: 'cron', next: null },
    ]);
  });
});

describe('createStatsReader', () => {
  function deps(journalDir = join(root, 'journal')) {
    return {
      memoryCount: vi.fn(async () => 369),
      conversationCount: vi.fn(async () => 22000),
      journalDir: () => journalDir,
      now: vi.fn(() => NOW),
      embedding: () => ({ model: 'all-MiniLM-L6-v2', remote: false }),
    };
  }

  test('stats caches for ttl', async () => {
    const d = deps();
    const read = createStatsReader(d, 60_000);

    const first = await read();
    await read();
    expect(d.memoryCount).toHaveBeenCalledTimes(1);
    expect(first.index).toEqual({
      memoryItems: 369,
      conversationExchanges: 22000,
      model: 'all-MiniLM-L6-v2',
      remote: false,
    });

    d.now.mockReturnValue(NOW + 60_001);
    await read();
    expect(d.memoryCount).toHaveBeenCalledTimes(2);
  });

  test('defaults the ttl to 60s', async () => {
    const d = deps();
    const read = createStatsReader(d);
    await read();
    d.now.mockReturnValue(NOW + 59_000);
    await read();
    expect(d.memoryCount).toHaveBeenCalledTimes(1);
  });

  test('a failed read is not cached', async () => {
    const d = deps();
    d.memoryCount.mockRejectedValueOnce(new Error('index locked'));
    const read = createStatsReader(d);
    await expect(read()).rejects.toThrow('index locked');
    await expect(read()).resolves.toMatchObject({ index: { memoryItems: 369 } });
  });

  test('journalToday counts entries from the last 24h only', async () => {
    const dir = join(root, 'journal');
    mkdirSync(dir);
    const line = (ms: number) => JSON.stringify({ timestamp: new Date(NOW - ms).toISOString() });
    writeFileSync(
      join(dir, '2026-12-09.jsonl'),
      [line(25 * 3_600_000), line(23 * 3_600_000)].join('\n'),
    );
    writeFileSync(join(dir, '2026-12-10.jsonl'), `${line(3_600_000)}\nnot json\n{}\n\n`);
    writeFileSync(join(dir, 'README.md'), 'ignored');

    const { journalToday } = await createStatsReader(deps(dir))();
    expect(journalToday).toBe(2);
  });

  test('journalToday is 0 when the journal dir is missing', async () => {
    const { journalToday } = await createStatsReader(deps(join(root, 'nope')))();
    expect(journalToday).toBe(0);
  });
});
