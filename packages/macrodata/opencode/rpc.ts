/**
 * Internal RPC contract between the server part and the TUI part (`geoql.mdr:tui`).
 *
 * Not exported from the package: both parts import it by relative path. The id
 * is a single segment so the event type is exactly `rpc.mdr.injected`.
 */

import { Rpc } from '@opencode/plugin/rpc';
import { z } from 'zod';

const Kind = z.enum(['context', 'delta', 'compaction']);

const Unavailable = z.object({
  component: z.enum(['daemon', 'index', 'session', 'search', 'history']),
  reason: z.string(),
});
const errors = { unavailable: Unavailable };

export const HealthOutput = z.object({
  daemon: z.object({
    alive: z.boolean(),
    pid: z.number().optional(),
    heartbeatAgeMs: z.number().optional(),
    uptimeMs: z.number().optional(),
  }),
  schedules: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      kind: z.enum(['cron', 'once']),
      next: z.string().nullable(),
    }),
  ),
  // Optional: a server started before an upgrade does not send it.
  history: z
    .object({
      state: z.enum(['on', 'off', 'pending', 'error']),
      at: z.number().optional(),
      reason: z.string().optional(),
    })
    .optional(),
});

export const StatsOutput = z.object({
  index: z.object({
    memoryItems: z.number(),
    conversationExchanges: z.number(),
    model: z.string(),
    remote: z.boolean(),
  }),
  journalToday: z.number(),
});

export const SessionOutput = z.object({
  contextBytes: z.number(),
  memoryBytes: z.number(),
  deltaBytes: z.number(),
  deltasDelivered: z.number(),
  compactions: z.number(),
  injections: z.array(z.object({ at: z.number(), kind: Kind, bytes: z.number() })),
});

export const SearchInput = z.object({
  query: z.string(),
  scope: z.enum(['memory', 'conversations']),
  limit: z.number().int().min(1).max(50).optional(),
});

export const SearchOutput = z.object({
  results: z.array(
    z.object({ title: z.string(), snippet: z.string(), score: z.number(), source: z.string() }),
  ),
});

export const HistoryOutput = z.object({
  changes: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      trigger: z.string(),
      files: z.array(z.string()),
    }),
  ),
});

const FileChange = z.object({ id: z.string(), file: z.string() });

export const Injected = z.object({
  sessionID: z.string(),
  kind: Kind,
  bytes: z.number(),
  at: z.number(),
});

export const Mdr = Rpc.define({
  id: 'mdr',
  methods: {
    health: { input: z.object({}), output: HealthOutput, errors },
    stats: { input: z.object({}), output: StatsOutput, errors },
    session: { input: z.object({ sessionID: z.string() }), output: SessionOutput, errors },
    search: { input: SearchInput, output: SearchOutput, errors },
    history: { input: z.object({}), output: HistoryOutput, errors },
    historyDiff: { input: FileChange, output: z.object({ diff: z.string() }), errors },
    revert: { input: FileChange, output: z.object({}), errors },
  },
  events: { injected: { schema: Injected } },
});

export type HealthOut = z.infer<typeof HealthOutput>;
export type StatsOut = z.infer<typeof StatsOutput>;
export type SessionOut = z.infer<typeof SessionOutput>;
export type SearchOut = z.infer<typeof SearchOutput>;
export type HistoryOut = z.infer<typeof HistoryOutput>;
export type InjectedEvent = z.infer<typeof Injected>;
export type UnavailableComponent = z.infer<typeof Unavailable>['component'];
