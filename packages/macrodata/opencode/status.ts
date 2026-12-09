/**
 * Daemon health, schedules and index stats for the OpenCode 2 TUI.
 *
 * `readHealth` is cheap (one pid probe, two small files, the reminders dir) and
 * is polled often. `createStatsReader` reads the vector indexes, so its result
 * is cached for a TTL.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Cron } from 'croner';

/** The daemon beats every 60 s; three missed beats means it is not healthy. */
const HEARTBEAT_STALE_AFTER_MS = 180_000;
const DAY_MS = 86_400_000;

export interface DaemonHealth {
  alive: boolean;
  pid?: number;
  heartbeatAgeMs?: number;
  uptimeMs?: number;
}

export interface ScheduleInfo {
  id: string;
  description: string;
  kind: 'cron' | 'once';
  next: string | null;
}

export interface IndexStats {
  memoryItems: number;
  conversationExchanges: number;
  model: string;
  remote: boolean;
}

export interface Stats {
  index: IndexStats;
  journalToday: number;
}

function readNumber(file: string): number | undefined {
  try {
    const value = Number.parseInt(readFileSync(file, 'utf-8').trim(), 10);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readDaemon(root: string, now: number): DaemonHealth {
  const pidFile = join(root, '.daemon.pid');
  const pid = readNumber(pidFile);
  if (pid === undefined) return { alive: false };

  const beat = readNumber(join(root, '.daemon.heartbeat'));
  const heartbeatAgeMs = beat === undefined ? undefined : now - beat;
  const running = isRunning(pid);
  const fresh = heartbeatAgeMs !== undefined && heartbeatAgeMs <= HEARTBEAT_STALE_AFTER_MS;

  return {
    alive: running && fresh,
    pid,
    ...(heartbeatAgeMs === undefined ? {} : { heartbeatAgeMs }),
    ...(running ? { uptimeMs: now - statSync(pidFile).mtimeMs } : {}),
  };
}

function nextRun(type: 'cron' | 'once', expression: string, now: number): string | null {
  if (type === 'once') {
    return Date.parse(expression) > now ? expression : null;
  }
  try {
    return new Cron(expression, { paused: true }).nextRun(new Date(now))?.toISOString() ?? null;
  } catch {
    return null;
  }
}

function readSchedules(root: string, now: number): ScheduleInfo[] {
  const dir = join(root, 'reminders');
  if (!existsSync(dir)) return [];

  const schedules: ScheduleInfo[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, file), 'utf-8')) as Record<string, unknown>;
      if (typeof s !== 'object' || s === null) continue;
      const kind = s.type === 'once' ? 'once' : 'cron';
      schedules.push({
        id: String(s.id),
        description: String(s.description),
        kind,
        next: nextRun(kind, String(s.expression), now),
      });
    } catch {
      // Unreadable reminder: skip it rather than hide every schedule.
    }
  }

  const key = (s: ScheduleInfo) =>
    s.next === null ? Number.POSITIVE_INFINITY : Date.parse(s.next);
  return schedules.sort((a, b) => key(a) - key(b));
}

export function readHealth(
  root: string,
  now: number,
): { daemon: DaemonHealth; schedules: ScheduleInfo[] } {
  return { daemon: readDaemon(root, now), schedules: readSchedules(root, now) };
}

function countRecentJournal(dir: string, now: number): number {
  if (!existsSync(dir)) return 0;
  let count = 0;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.jsonl')) continue;
    for (const line of readFileSync(join(dir, file), 'utf-8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const at = Date.parse((JSON.parse(line) as { timestamp?: string }).timestamp ?? '');
        if (now - at <= DAY_MS) count++;
      } catch {
        // Malformed journal line: not an entry.
      }
    }
  }
  return count;
}

export interface StatsDeps {
  memoryCount(): Promise<number>;
  conversationCount(): Promise<number>;
  journalDir(): string;
  now(): number;
  embedding(): { model: string; remote: boolean };
}

export function createStatsReader(deps: StatsDeps, ttlMs = 60_000): () => Promise<Stats> {
  let cached: { at: number; value: Stats } | undefined;

  return async () => {
    const now = deps.now();
    if (cached && now - cached.at < ttlMs) return cached.value;

    const [memoryItems, conversationExchanges] = await Promise.all([
      deps.memoryCount(),
      deps.conversationCount(),
    ]);
    const value: Stats = {
      index: { memoryItems, conversationExchanges, ...deps.embedding() },
      journalToday: countRecentJournal(deps.journalDir(), now),
    };
    cached = { at: now, value };
    return value;
  };
}
