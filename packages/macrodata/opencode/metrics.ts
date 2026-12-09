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
  /** What mdr currently adds to this session's prompt: memoryBytes + deltaBytes. */
  contextBytes: number;
  /** Size of the frozen memory block in the system prompt (replaced, not summed). */
  memoryBytes: number;
  /** Total size of the delta reminders delivered so far. */
  deltaBytes: number;
  deltasDelivered: number;
  compactions: number;
  injections: Injection[];
};

export const MAX_INJECTIONS = 60;

export function emptyMetrics(): SessionMetrics {
  return {
    contextBytes: 0,
    memoryBytes: 0,
    deltaBytes: 0,
    deltasDelivered: 0,
    compactions: 0,
    injections: [],
  };
}

/**
 * The host runs the context hook on every model step, re-sending the same
 * frozen memory block. A context injection with the size already recorded is
 * therefore the same block again, not new context.
 */
export function isRepeat(m: SessionMetrics, i: Injection): boolean {
  return i.kind === 'context' && m.memoryBytes === i.bytes && m.injections.length > 0;
}

export function applyInjection(m: SessionMetrics, i: Injection): SessionMetrics {
  if (isRepeat(m, i)) return m;
  const memoryBytes = i.kind === 'context' ? i.bytes : m.memoryBytes;
  const deltaBytes = m.deltaBytes + (i.kind === 'delta' ? i.bytes : 0);
  return {
    contextBytes: memoryBytes + deltaBytes,
    memoryBytes,
    deltaBytes,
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
    typeof v.memoryBytes === 'number' &&
    typeof v.deltaBytes === 'number' &&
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

  /** Resolves to the updated record, or `undefined` when the injection was a repeat. */
  function record(sessionID: string, injection: Injection): Promise<SessionMetrics | undefined> {
    const previous = queues.get(sessionID) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const current = await load(sessionID);
        if (isRepeat(current, injection)) return undefined;
        const updated = applyInjection(current, injection);
        await storage.set(`session/${sessionID}`, updated);
        return updated;
      });
    queues.set(sessionID, next);
    return next;
  }

  return { load, record };
}
