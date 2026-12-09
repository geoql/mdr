/**
 * Per-session memory-injection metrics for the OpenCode 2 TUI.
 *
 * The reducer is pure; the store persists one record per session through the
 * host's plugin storage, so totals survive server restarts and resumed
 * sessions. Nothing is written into the macrodata state root.
 */

export type InjectionKind = 'context' | 'delta' | 'compaction';

// Type aliases, not interfaces: the host's storage takes JSON values, and only
// aliases are assignable to its index-signature `Json` type.
export type Injection = {
  at: number;
  kind: InjectionKind;
  bytes: number;
};

export type SessionMetrics = {
  contextBytes: number;
  deltasDelivered: number;
  compactions: number;
  injections: Injection[];
};

export const MAX_INJECTIONS = 60;

export function emptyMetrics(): SessionMetrics {
  return { contextBytes: 0, deltasDelivered: 0, compactions: 0, injections: [] };
}

export function applyInjection(m: SessionMetrics, i: Injection): SessionMetrics {
  return {
    contextBytes: i.kind === 'compaction' ? m.contextBytes : m.contextBytes + i.bytes,
    deltasDelivered: m.deltasDelivered + (i.kind === 'delta' ? 1 : 0),
    compactions: m.compactions + (i.kind === 'compaction' ? 1 : 0),
    injections: [...m.injections, i].slice(-MAX_INJECTIONS),
  };
}

export interface MetricsStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: SessionMetrics): Promise<void>;
}

function isMetrics(value: unknown): value is SessionMetrics {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.contextBytes === 'number' &&
    typeof v.deltasDelivered === 'number' &&
    typeof v.compactions === 'number' &&
    Array.isArray(v.injections)
  );
}

export function createMetricsStore(storage: MetricsStorage) {
  // One promise chain per session so concurrent records never lose an update.
  const queues = new Map<string, Promise<unknown>>();

  async function load(sessionID: string): Promise<SessionMetrics> {
    const stored = await storage.get(`session/${sessionID}`);
    return isMetrics(stored) ? stored : emptyMetrics();
  }

  function record(sessionID: string, injection: Injection): Promise<SessionMetrics> {
    const previous = queues.get(sessionID) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const updated = applyInjection(await load(sessionID), injection);
        await storage.set(`session/${sessionID}`, updated);
        return updated;
      });
    queues.set(sessionID, next);
    return next;
  }

  return { load, record };
}
