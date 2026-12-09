/**
 * One shared poller per TUI instance. The sidebar, footer badge and dashboard
 * all read this state, so the server is polled once regardless of how many
 * views are mounted.
 *
 * A declared `unavailable` RPC error means the server answered but one part
 * failed (degraded); any other rejection means the server is unreachable
 * (offline).
 */

import type { HealthOut, SessionOut, StatsOut, UnavailableComponent } from '../rpc.js';

export interface MdrApi {
  health(): Promise<HealthOut>;
  stats(): Promise<StatsOut>;
  session(sessionID: string): Promise<SessionOut>;
}

export interface TuiState {
  conn: 'connecting' | 'ok' | 'offline';
  degraded: UnavailableComponent[];
  health?: HealthOut;
  stats?: StatsOut;
  sessions: Record<string, SessionOut>;
}

export const HEALTH_MS = 5_000;
export const HEALTH_FAST_MS = 2_000;
export const STATS_MS = 60_000;

function unavailableComponent(err: unknown): UnavailableComponent | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as { _tag?: unknown; type?: unknown; data?: { component?: UnavailableComponent } };
  return e._tag === 'RpcError' && e.type === 'unavailable' ? e.data?.component : undefined;
}

export function createTuiStore(api: MdrApi) {
  let state: TuiState = { conn: 'connecting', degraded: [], sessions: {} };
  const listeners = new Set<() => void>();
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  let statsTimer: ReturnType<typeof setInterval> | undefined;
  let running = false;
  let fast = false;

  const update = (patch: (s: TuiState) => TuiState) => {
    state = patch(state);
    for (const listener of listeners) listener();
  };

  async function call<T>(
    component: UnavailableComponent,
    run: () => Promise<T>,
    apply: (s: TuiState, value: T) => TuiState,
  ) {
    try {
      const value = await run();
      update((s) =>
        apply({ ...s, conn: 'ok', degraded: s.degraded.filter((c) => c !== component) }, value),
      );
    } catch (err) {
      const failed = unavailableComponent(err);
      update((s) =>
        failed
          ? {
              ...s,
              conn: 'ok',
              degraded: s.degraded.includes(failed) ? s.degraded : [...s.degraded, failed],
            }
          : { ...s, conn: 'offline' },
      );
    }
  }

  const pollHealth = () =>
    call(
      'daemon',
      () => api.health(),
      (s, health) => ({ ...s, health }),
    );
  const pollStats = () =>
    call(
      'index',
      () => api.stats(),
      (s, stats) => ({ ...s, stats }),
    );

  function armHealth() {
    clearInterval(healthTimer);
    void pollHealth();
    healthTimer = setInterval(() => void pollHealth(), fast ? HEALTH_FAST_MS : HEALTH_MS);
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      running = true;
      armHealth();
      void pollStats();
      clearInterval(statsTimer);
      statsTimer = setInterval(() => void pollStats(), STATS_MS);
    },
    setFast(value: boolean) {
      fast = value;
      if (running) armHealth();
    },
    stop() {
      running = false;
      clearInterval(healthTimer);
      clearInterval(statsTimer);
    },
    refreshSession: (sessionID: string) =>
      call(
        'session',
        () => api.session(sessionID),
        (s, metrics) => ({ ...s, sessions: { ...s.sessions, [sessionID]: metrics } }),
      ),
  };
}

export type TuiStore = ReturnType<typeof createTuiStore>;
