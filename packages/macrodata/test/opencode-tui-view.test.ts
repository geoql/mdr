import { describe, expect, test } from 'vitest';
import { badgeText, dashboardRows, sidebarRows, statusTone } from '../opencode/tui/view.js';
import { emptyMetrics } from '../opencode/metrics.js';
import type { TuiState } from '../opencode/tui/store.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function state(patch: Partial<TuiState> = {}): TuiState {
  return {
    conn: 'ok',
    degraded: [],
    health: {
      daemon: { alive: true, pid: 4242, heartbeatAgeMs: 12_000, uptimeMs: 7_200_000 },
      schedules: [
        {
          id: 'morning-prep',
          description: 'Morning prep',
          kind: 'cron',
          next: '2026-12-10T15:00:00.000Z',
        },
        { id: 'old', description: 'Old', kind: 'once', next: null },
      ],
    },
    stats: {
      index: {
        memoryItems: 369,
        conversationExchanges: 22000,
        model: 'all-MiniLM-L6-v2',
        remote: false,
      },
      journalToday: 5,
    },
    sessions: {
      ses_1: {
        contextBytes: 8400,
        memoryBytes: 8000,
        deltaBytes: 400,
        deltasDelivered: 2,
        compactions: 1,
        injections: [
          { at: NOW - 2000, kind: 'context', bytes: 4000 },
          { at: NOW - 1000, kind: 'delta', bytes: 400 },
        ],
      },
    },
    ...patch,
  };
}

describe('statusTone', () => {
  test('success when connected, daemon alive, nothing degraded', () =>
    expect(statusTone(state())).toBe('success'));
  test('muted while connecting', () =>
    expect(statusTone({ conn: 'connecting', degraded: [], sessions: {} })).toBe('muted'));
  test('error when offline', () => expect(statusTone(state({ conn: 'offline' }))).toBe('error'));
  test('error when the daemon is down', () =>
    expect(statusTone(state({ health: { daemon: { alive: false }, schedules: [] } }))).toBe(
      'error',
    ));
  test('warning when a component is degraded', () =>
    expect(statusTone(state({ degraded: ['index'] }))).toBe('warning'));
});

describe('badgeText', () => {
  test('shows session tokens with a filled dot', () =>
    expect(badgeText(state(), 'ses_1')).toBe('mdr ● ≈2.1k'));
  test('zero for an unknown or absent session', () => {
    expect(badgeText(state(), 'ses_new')).toBe('mdr ● ≈0');
    expect(badgeText(state(), undefined)).toBe('mdr ● ≈0');
  });
  test('offline label', () =>
    expect(badgeText(state({ conn: 'offline' }), 'ses_1')).toBe('mdr ○ offline'));
});

describe('sidebarRows', () => {
  test('summarises daemon, session, schedule and index', () => {
    expect(sidebarRows(state(), 'ses_1', NOW)).toEqual([
      { label: 'Daemon', value: 'up · beat 12s', tone: 'success' },
      { label: 'Added', value: '8.2 KB (≈2.1k)', tone: 'base' },
      { label: 'Deltas', value: '2', tone: 'base' },
      { label: 'Next', value: 'morning-prep in 3h', tone: 'muted' },
      { label: 'Index', value: '369 items · 22000 chats', tone: 'muted' },
      { label: 'Embeddings', value: 'local · all-MiniLM-L6-v2', tone: 'muted' },
    ]);
  });

  test('shows down, dashes and degraded parts', () => {
    const rows = sidebarRows(
      {
        conn: 'ok',
        degraded: ['index'],
        health: { daemon: { alive: false }, schedules: [] },
        sessions: {},
      },
      'ses_x',
      NOW,
    );
    expect(rows).toEqual([
      { label: 'Daemon', value: 'down', tone: 'error' },
      { label: 'Added', value: '0 B (≈0)', tone: 'base' },
      { label: 'Deltas', value: '0', tone: 'base' },
      { label: 'Next', value: '—', tone: 'muted' },
      { label: 'Index', value: 'unavailable', tone: 'warning' },
      { label: 'Embeddings', value: '—', tone: 'muted' },
    ]);
  });

  test('marks a remote embedding model and a daemon with no heartbeat yet', () => {
    const rows = sidebarRows(
      state({
        health: { daemon: { alive: true, pid: 1 }, schedules: [] },
        stats: {
          index: { memoryItems: 1, conversationExchanges: 0, model: 'e5', remote: true },
          journalToday: 0,
        },
      }),
      'ses_1',
      NOW,
    );
    expect(rows[0]).toEqual({ label: 'Daemon', value: 'up', tone: 'success' });
    expect(rows[5]).toEqual({ label: 'Embeddings', value: 'remote · e5', tone: 'warning' });
  });

  test('placeholders while connecting with no session', () => {
    expect(sidebarRows({ conn: 'connecting', degraded: [], sessions: {} }, undefined, NOW)).toEqual(
      [
        { label: 'Daemon', value: '…', tone: 'muted' },
        { label: 'Added', value: '0 B (≈0)', tone: 'base' },
        { label: 'Deltas', value: '0', tone: 'base' },
        { label: 'Next', value: '—', tone: 'muted' },
        { label: 'Index', value: '…', tone: 'muted' },
        { label: 'Embeddings', value: '—', tone: 'muted' },
      ],
    );
  });

  test('offline shows a single row', () => {
    expect(sidebarRows(state({ conn: 'offline' }), 'ses_1', NOW)).toEqual([
      { label: 'mdr', value: 'server offline', tone: 'error' },
    ]);
  });
});

describe('dashboardRows', () => {
  test('adds pid, uptime, totals, sparkline and every schedule', () => {
    const d = dashboardRows(state(), 'ses_1', NOW);
    expect(d.daemon).toEqual([
      { label: 'Status', value: 'up', tone: 'success' },
      { label: 'PID', value: '4242', tone: 'muted' },
      { label: 'Uptime', value: '2h', tone: 'muted' },
      { label: 'Heartbeat', value: '12s ago', tone: 'muted' },
    ]);
    expect(d.session).toEqual([
      { label: 'Added', value: '8.2 KB (≈2.1k)', tone: 'base' },
      { label: 'Memory block', value: '7.8 KB', tone: 'muted' },
      { label: 'Deltas', value: '2 · 400 B', tone: 'base' },
      { label: 'Compactions', value: '1', tone: 'base' },
      { label: 'Injections', value: '█▁', tone: 'base' },
    ]);
    expect(d.memory).toEqual([
      { label: 'Memory items', value: '369', tone: 'base' },
      { label: 'Conversations', value: '22000', tone: 'base' },
      { label: 'Journal (24h)', value: '5', tone: 'base' },
      { label: 'History', value: '…', tone: 'muted' },
      { label: 'Embeddings', value: 'local · all-MiniLM-L6-v2', tone: 'muted' },
    ]);
    expect(d.schedules).toEqual([
      { label: 'morning-prep', value: 'in 3h', tone: 'base' },
      { label: 'old', value: 'done', tone: 'muted' },
    ]);
  });

  test('down daemon without a pid, and up daemon without timings', () => {
    const down = dashboardRows(
      state({ health: { daemon: { alive: false }, schedules: [] } }),
      'ses_1',
      NOW,
    );
    expect(down.daemon).toEqual([{ label: 'Status', value: 'down', tone: 'error' }]);

    const bare = dashboardRows(
      state({ health: { daemon: { alive: true }, schedules: [] } }),
      'ses_1',
      NOW,
    );
    expect(bare.daemon).toEqual([{ label: 'Status', value: 'up', tone: 'success' }]);
  });

  test.each([
    [{ state: 'on', at: NOW - 60_000 }, 'saved 1m ago', 'base'],
    [{ state: 'off' }, 'off', 'muted'],
    [{ state: 'pending' }, '…', 'muted'],
    [{ state: 'error', reason: 'git was not found' }, 'not saving · git was not found', 'warning'],
  ] as const)('history row for %o', (history, value, tone) => {
    const s = state({ health: { daemon: { alive: true }, schedules: [], history } });
    expect(dashboardRows(s, 'ses_1', NOW).memory).toContainEqual({ label: 'History', value, tone });
  });

  test('handles no data yet', () => {
    const d = dashboardRows({ conn: 'connecting', degraded: [], sessions: {} }, undefined, NOW);
    expect(d.daemon[0]).toEqual({ label: 'Status', value: '…', tone: 'muted' });
    expect(d.daemon).toHaveLength(1);
    expect(d.session[2]).toEqual({ label: 'Deltas', value: '0', tone: 'base' });
    expect(d.session[4]).toEqual({ label: 'Injections', value: '—', tone: 'muted' });
    expect(d.memory[0]).toEqual({ label: 'Memory items', value: '…', tone: 'muted' });
    expect(d.schedules).toEqual([]);
    expect(emptyMetrics().injections).toEqual([]);
  });
});
