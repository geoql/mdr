/**
 * Server-side implementation of the `mdr` RPC. Pure over its dependencies so
 * it can be tested without a host; `setup()` wires the real readers in.
 *
 * Any failure inside a handler becomes the declared `unavailable` error, so
 * the TUI can tell "one part failed" (degraded) from "server unreachable"
 * (offline, an undeclared rejection).
 */

import type { RpcCallContext, RpcHandlers } from '@opencode/plugin/promise/rpc';
import type {
  Mdr,
  HealthOut,
  HistoryOut,
  SearchOut,
  SessionOut,
  StatsOut,
  UnavailableComponent,
} from './rpc.js';

type Methods = (typeof Mdr)['methods'];

export interface HandlerDeps {
  health(): HealthOut;
  stats(): Promise<StatsOut>;
  session(sessionID: string): Promise<SessionOut>;
  searchMemory(
    query: string,
    limit: number,
  ): Promise<Array<{ content: string; source: string; score: number }>>;
  searchConversations(
    query: string,
    limit: number,
  ): Promise<
    Array<{
      exchange: { userPrompt?: string; assistantSummary?: string; project?: string };
      score: number;
    }>
  >;
  history(): HistoryOut['changes'];
  historyDiff(id: string, file: string): string;
  /** Put a file back to how it was before a change. */
  revert(id: string, file: string): void;
}

const DEFAULT_LIMIT = 10;

// Every method declares the same `errors` map, so one context type covers all.
async function guard<T>(
  context: RpcCallContext<Methods['health']>,
  component: UnavailableComponent,
  run: () => T | Promise<T>,
) {
  try {
    return await run();
  } catch (err) {
    const reason = String(err);
    return context.error('unavailable', `${component}: ${reason}`, { component, reason });
  }
}

async function search(
  deps: HandlerDeps,
  query: string,
  scope: 'memory' | 'conversations',
  limit: number,
): Promise<SearchOut> {
  if (scope === 'memory') {
    const hits = await deps.searchMemory(query, limit);
    return {
      results: hits.map((h) => ({
        title: h.source,
        snippet: h.content.slice(0, 200),
        score: h.score,
        source: h.source,
      })),
    };
  }
  const hits = await deps.searchConversations(query, limit);
  return {
    results: hits.map((h) => ({
      title: (h.exchange.userPrompt ?? '').slice(0, 80),
      snippet: (h.exchange.assistantSummary ?? '').slice(0, 200),
      score: h.score,
      source: h.exchange.project ?? '',
    })),
  };
}

export function createHandlers(deps: HandlerDeps): RpcHandlers<typeof Mdr> {
  return {
    health: (_input, context) => guard(context, 'daemon', () => deps.health()),
    stats: (_input, context) => guard(context, 'index', () => deps.stats()),
    session: (input, context) => guard(context, 'session', () => deps.session(input.sessionID)),
    search: (input, context) =>
      guard(context, 'search', () =>
        input.query.trim()
          ? search(deps, input.query, input.scope, input.limit ?? DEFAULT_LIMIT)
          : { results: [] },
      ),
    history: (_input, context) => guard(context, 'history', () => ({ changes: deps.history() })),
    historyDiff: (input, context) =>
      guard(context, 'history', () => ({ diff: deps.historyDiff(input.id, input.file) })),
    revert: (input, context) =>
      guard(context, 'history', () => {
        deps.revert(input.id, input.file);
        return {};
      }),
  };
}
