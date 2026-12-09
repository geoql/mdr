import { describe, expect, test, vi } from 'vitest';
import {
  MAX_INJECTIONS,
  applyInjection,
  createMetricsStore,
  isRepeat,
  emptyMetrics,
  type MetricsStorage,
  type SessionMetrics,
} from '../opencode/metrics.js';

function memoryStorage(initial: Record<string, unknown> = {}): MetricsStorage & {
  data: Record<string, unknown>;
} {
  const data = { ...initial };
  return {
    data,
    get: async (key) => data[key],
    set: async (key, value) => {
      data[key] = value;
    },
  };
}

describe('applyInjection', () => {
  test('adds bytes and counts by kind', () => {
    let m = emptyMetrics();
    m = applyInjection(m, { at: 1, kind: 'context', bytes: 100 });
    m = applyInjection(m, { at: 2, kind: 'delta', bytes: 40 });
    m = applyInjection(m, { at: 3, kind: 'compaction', bytes: 70 });

    expect(m).toEqual({
      contextBytes: 140,
      memoryBytes: 100,
      deltaBytes: 40,
      deltasDelivered: 1,
      compactions: 1,
      injections: [
        { at: 1, kind: 'context', bytes: 100 },
        { at: 2, kind: 'delta', bytes: 40 },
        { at: 3, kind: 'compaction', bytes: 70 },
      ],
    });
  });

  test('does not mutate its input', () => {
    const m = emptyMetrics();
    applyInjection(m, { at: 1, kind: 'context', bytes: 5 });
    expect(m).toEqual(emptyMetrics());
  });

  test('keeps only the last 60 injections', () => {
    let m = emptyMetrics();
    for (let i = 0; i < 61; i++) {
      m = applyInjection(m, { at: i, kind: 'delta', bytes: 1 });
    }
    expect(MAX_INJECTIONS).toBe(60);
    expect(m.injections).toHaveLength(60);
    expect(m.injections[0].at).toBe(1);
    expect(m.contextBytes).toBe(61);
  });

  test('the same frozen memory block re-sent on a later step is not counted again', () => {
    let m = applyInjection(emptyMetrics(), { at: 1, kind: 'context', bytes: 190_000 });
    const again = applyInjection(m, { at: 2, kind: 'context', bytes: 190_000 });
    expect(again).toBe(m);
    expect(isRepeat(m, { at: 2, kind: 'context', bytes: 190_000 })).toBe(true);

    m = applyInjection(m, { at: 3, kind: 'delta', bytes: 500 });
    m = applyInjection(m, { at: 4, kind: 'context', bytes: 190_000 });
    expect(m).toMatchObject({ contextBytes: 190_500, memoryBytes: 190_000, deltaBytes: 500 });
    expect(m.injections).toHaveLength(2);
  });

  test('a changed memory block replaces the old size', () => {
    let m = applyInjection(emptyMetrics(), { at: 1, kind: 'context', bytes: 1000 });
    m = applyInjection(m, { at: 2, kind: 'context', bytes: 1200 });
    expect(m).toMatchObject({ contextBytes: 1200, memoryBytes: 1200 });
    expect(m.injections).toHaveLength(2);
  });

  test('a first zero-byte block is still recorded', () => {
    expect(isRepeat(emptyMetrics(), { at: 1, kind: 'context', bytes: 0 })).toBe(false);
    expect(isRepeat(emptyMetrics(), { at: 1, kind: 'delta', bytes: 0 })).toBe(false);
  });
});

describe('createMetricsStore', () => {
  test('load returns empty record for unknown session', async () => {
    const store = createMetricsStore(memoryStorage());
    expect(await store.load('ses_new')).toEqual(emptyMetrics());
  });

  test('load ignores malformed stored values', async () => {
    const store = createMetricsStore(
      memoryStorage({
        'session/ses_a': { x: 1 },
        'session/ses_b': null,
        'session/ses_c': {
          contextBytes: 1,
          memoryBytes: 1,
          deltaBytes: 0,
          deltasDelivered: 0,
          compactions: 0,
          injections: 'no',
        },
      }),
    );
    expect(await store.load('ses_a')).toEqual(emptyMetrics());
    expect(await store.load('ses_b')).toEqual(emptyMetrics());
    expect(await store.load('ses_c')).toEqual(emptyMetrics());
  });

  test('load returns a well-formed stored record', async () => {
    const stored: SessionMetrics = {
      contextBytes: 9,
      memoryBytes: 0,
      deltaBytes: 9,
      deltasDelivered: 2,
      compactions: 1,
      injections: [{ at: 5, kind: 'delta', bytes: 9 }],
    };
    const store = createMetricsStore(memoryStorage({ 'session/ses_x': stored }));
    expect(await store.load('ses_x')).toEqual(stored);
  });

  test('record persists under session/<id>', async () => {
    const storage = memoryStorage();
    const store = createMetricsStore(storage);
    const result = await store.record('ses_1', { at: 10, kind: 'context', bytes: 250 });

    expect(result?.contextBytes).toBe(250);
    expect(storage.data['session/ses_1']).toEqual(result);
  });

  test('record skips a repeated block without writing', async () => {
    const storage = memoryStorage();
    const set = vi.spyOn(storage, 'set');
    const store = createMetricsStore(storage);
    await store.record('ses_1', { at: 1, kind: 'context', bytes: 250 });
    expect(await store.record('ses_1', { at: 2, kind: 'context', bytes: 250 })).toBeUndefined();
    expect(set).toHaveBeenCalledTimes(1);
  });

  test('records serialise per session', async () => {
    const storage = memoryStorage();
    const set = vi.spyOn(storage, 'set');
    const store = createMetricsStore(storage);

    await Promise.all([
      store.record('ses_1', { at: 1, kind: 'context', bytes: 10 }),
      store.record('ses_1', { at: 2, kind: 'delta', bytes: 5 }),
    ]);

    expect(await store.load('ses_1')).toMatchObject({ contextBytes: 15, deltasDelivered: 1 });
    expect(set).toHaveBeenCalledTimes(2);
  });

  test('a failed write does not block later records', async () => {
    const storage = memoryStorage();
    const store = createMetricsStore({
      get: (key) => storage.get(key),
      set: vi
        .fn<MetricsStorage['set']>()
        .mockRejectedValueOnce(new Error('disk full'))
        .mockImplementation((key, value) => storage.set(key, value)),
    });

    await expect(store.record('ses_1', { at: 1, kind: 'context', bytes: 10 })).rejects.toThrow(
      'disk full',
    );
    const next = await store.record('ses_1', { at: 2, kind: 'context', bytes: 3 });
    expect(next?.contextBytes).toBe(3);
  });
});
