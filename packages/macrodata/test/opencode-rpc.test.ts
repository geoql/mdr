import { describe, expect, test, vi } from 'vitest';
import { createHandlers, type HandlerDeps } from '../opencode/rpc-handlers.js';
import { Mdr, SearchOutput, SessionOutput } from '../opencode/rpc.js';
import { emptyMetrics } from '../opencode/metrics.js';

// The host builds the error value; this fake keeps its observable shape.
const context = {
  signal: new AbortController().signal,
  error: vi.fn((type: string, message: string, data?: unknown) => ({ type, message, data })),
} as never;

function deps(overrides: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    health: () => ({ daemon: { alive: true, pid: 1 }, schedules: [] }),
    stats: async () => ({
      index: { memoryItems: 1, conversationExchanges: 2, model: 'm', remote: false },
      journalToday: 3,
    }),
    session: async () => emptyMetrics(),
    searchMemory: async () => [],
    searchConversations: async () => [],
    history: () => [],
    historyDiff: () => '',
    revert: () => {},
    ...overrides,
  };
}

describe('Mdr contract', () => {
  test('uses a single-segment id and the injected event', () => {
    expect(Mdr.id).toBe('mdr');
    expect(Object.keys(Mdr.methods).sort()).toEqual([
      'health',
      'history',
      'historyDiff',
      'revert',
      'search',
      'session',
      'stats',
    ]);
    expect(Object.keys(Mdr.events)).toEqual(['injected']);
  });

  test('session output accepts an empty record', () => {
    expect(SessionOutput.parse(emptyMetrics())).toEqual(emptyMetrics());
  });
});

describe('createHandlers', () => {
  test('health returns readHealth output', async () => {
    const h = createHandlers(deps());
    expect(await h.health({}, context)).toEqual({ daemon: { alive: true, pid: 1 }, schedules: [] });
  });

  test('health failure maps to unavailable(daemon)', async () => {
    const h = createHandlers(
      deps({
        health: () => {
          throw new Error('EACCES');
        },
      }),
    );
    expect(await h.health({}, context)).toEqual({
      type: 'unavailable',
      message: 'daemon: Error: EACCES',
      data: { component: 'daemon', reason: 'Error: EACCES' },
    });
  });

  test('stats passes through and maps reader errors to unavailable(index)', async () => {
    expect(await createHandlers(deps()).stats({}, context)).toMatchObject({ journalToday: 3 });
    const failing = createHandlers(deps({ stats: () => Promise.reject(new Error('locked')) }));
    expect(await failing.stats({}, context)).toMatchObject({
      type: 'unavailable',
      data: { component: 'index' },
    });
  });

  test('session returns stored metrics and maps failures to unavailable(session)', async () => {
    const stored = { ...emptyMetrics(), contextBytes: 42 };
    const session = vi.fn(async () => stored);
    expect(await createHandlers(deps({ session })).session({ sessionID: 'ses_1' }, context)).toBe(
      stored,
    );
    expect(session).toHaveBeenCalledWith('ses_1');

    const failing = createHandlers(deps({ session: () => Promise.reject(new Error('x')) }));
    expect(await failing.session({ sessionID: 'ses_1' }, context)).toMatchObject({
      data: { component: 'session' },
    });
  });

  test('search returns [] for blank query without touching the index', async () => {
    const searchMemory = vi.fn(async () => []);
    const h = createHandlers(deps({ searchMemory }));
    expect(await h.search({ query: '   ', scope: 'memory' }, context)).toEqual({ results: [] });
    expect(searchMemory).not.toHaveBeenCalled();
  });

  test('search scope=memory maps results with a default limit of 10', async () => {
    const searchMemory = vi.fn(async () => [
      { content: 'x'.repeat(250), source: 'journal', score: 0.5 },
    ]);
    const h = createHandlers(deps({ searchMemory }));
    const out = await h.search({ query: 'dreamtime', scope: 'memory' }, context);

    expect(searchMemory).toHaveBeenCalledWith('dreamtime', 10);
    expect(SearchOutput.parse(out)).toEqual({
      results: [{ title: 'journal', snippet: 'x'.repeat(200), score: 0.5, source: 'journal' }],
    });
  });

  test('search scope=conversations maps exchanges', async () => {
    const searchConversations = vi.fn(async () => [
      {
        exchange: {
          userPrompt: 'p'.repeat(100),
          assistantSummary: 'summary',
          project: 'mdr',
        },
        score: 0.7,
      },
    ]);
    const h = createHandlers(deps({ searchConversations }));
    const out = await h.search({ query: 'port', scope: 'conversations', limit: 3 }, context);

    expect(searchConversations).toHaveBeenCalledWith('port', 3);
    expect(out).toEqual({
      results: [{ title: 'p'.repeat(80), snippet: 'summary', score: 0.7, source: 'mdr' }],
    });
  });

  test('search tolerates missing exchange fields', async () => {
    const h = createHandlers(
      deps({ searchConversations: async () => [{ exchange: {}, score: 0.1 }] }),
    );
    expect(await h.search({ query: 'q', scope: 'conversations' }, context)).toEqual({
      results: [{ title: '', snippet: '', score: 0.1, source: '' }],
    });
  });

  test('search failure maps to unavailable(search)', async () => {
    const h = createHandlers(deps({ searchMemory: () => Promise.reject(new Error('no model')) }));
    expect(await h.search({ query: 'q', scope: 'memory' }, context)).toMatchObject({
      data: { component: 'search' },
    });
  });
});
