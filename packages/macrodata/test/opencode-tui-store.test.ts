import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createTuiStore, type MdrApi } from '../opencode/tui/store.js';
import { emptyMetrics } from '../opencode/metrics.js';

const health = { daemon: { alive: true, pid: 1 }, schedules: [] };
const stats = {
  index: { memoryItems: 1, conversationExchanges: 2, model: 'm', remote: false },
  journalToday: 0,
};
const unavailable = (component: string) => ({
  _tag: 'RpcError',
  type: 'unavailable',
  message: `${component}: down`,
  data: { component, reason: 'down' },
});

function api(overrides: Partial<MdrApi> = {}) {
  return {
    health: vi.fn<MdrApi['health']>(overrides.health ?? (async () => health)),
    stats: vi.fn<MdrApi['stats']>(overrides.stats ?? (async () => stats)),
    session: vi.fn<MdrApi['session']>(
      overrides.session ?? (async () => ({ ...emptyMetrics(), contextBytes: 9 })),
    ),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createTuiStore', () => {
  test('starts as connecting with no data', () => {
    expect(createTuiStore(api()).get()).toEqual({ conn: 'connecting', degraded: [], sessions: {} });
  });

  test('polls health every 5s, stats every 60s, and notifies subscribers', async () => {
    const a = api();
    const store = createTuiStore(a);
    const listener = vi.fn();
    store.subscribe(listener);

    store.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toMatchObject({ conn: 'ok', health, stats });
    expect(listener).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(a.health).toHaveBeenCalledTimes(3);
    expect(a.stats).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(50_000);
    expect(a.stats).toHaveBeenCalledTimes(2);
    store.stop();
  });

  test('polls health every 2s when fast', async () => {
    const a = api();
    const store = createTuiStore(a);
    store.start();
    store.setFast(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(a.health).toHaveBeenCalledTimes(4); // start, setFast, +2s, +4s
    store.setFast(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(a.health).toHaveBeenCalledTimes(6);
    store.stop();
  });

  test('marks offline on rejection and recovers', async () => {
    const a = api();
    // An unreachable server fails every call, not just one.
    a.health.mockRejectedValueOnce(new Error('fetch failed'));
    a.stats.mockRejectedValueOnce(null);
    const store = createTuiStore(a);
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().conn).toBe('offline');

    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.get().conn).toBe('ok');
    store.stop();
  });

  test('declared unavailable marks component degraded, conn stays ok', async () => {
    const a = api();
    a.stats.mockRejectedValueOnce(unavailable('index'));
    const store = createTuiStore(a);
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toMatchObject({ conn: 'ok', degraded: ['index'] });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.get().degraded).toEqual([]);
    store.stop();
  });

  test('a host-level rpc error (plugin not loaded) counts as offline', async () => {
    const hostError = { _tag: 'RpcError', type: 'rpc.unavailable', message: 'no handler' };
    const store = createTuiStore(
      api({
        health: () => Promise.reject(hostError),
        stats: () => Promise.reject(hostError),
      }),
    );
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get()).toMatchObject({ conn: 'offline', degraded: [] });
    store.stop();
  });

  test('a degraded component is listed once', async () => {
    const a = api();
    a.health.mockRejectedValue(unavailable('daemon'));
    const store = createTuiStore(a);
    store.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.get().degraded).toEqual(['daemon']);
    store.stop();
  });

  test('stop clears timers and is safe to repeat', async () => {
    const a = api();
    const store = createTuiStore(a);
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    store.stop();
    store.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(a.health).toHaveBeenCalledTimes(1);
  });

  test('setFast before start does not poll', async () => {
    const a = api();
    createTuiStore(a).setFast(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(a.health).not.toHaveBeenCalled();
  });

  test('refreshSession stores metrics and degrades on failure', async () => {
    const a = api();
    const store = createTuiStore(a);
    await store.refreshSession('ses_1');
    expect(store.get().sessions.ses_1.contextBytes).toBe(9);

    a.session.mockRejectedValueOnce(unavailable('session'));
    await store.refreshSession('ses_1');
    expect(store.get().degraded).toEqual(['session']);
    expect(store.get().sessions.ses_1.contextBytes).toBe(9);
  });

  test('unsubscribe stops notifications', async () => {
    const store = createTuiStore(api());
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    await store.refreshSession('ses_1');
    expect(listener).not.toHaveBeenCalled();
  });
});
