/**
 * Pure view models for the TUI: every label, value and tone the views draw.
 * The `.tsx` files only map these rows onto OpenTUI elements.
 */

import { approxTokens, formatAge, formatBytes, sparkline } from './format.js';
import type { TuiState } from './store.js';

export type Tone = 'base' | 'muted' | 'success' | 'warning' | 'error';
export interface Row {
  label: string;
  value: string;
  tone: Tone;
}

const PENDING: Row['value'] = '…';
const NONE: Row['value'] = '—';

export function statusTone(s: TuiState): Tone {
  if (s.conn === 'connecting') return 'muted';
  if (s.conn === 'offline' || s.health?.daemon.alive === false) return 'error';
  return s.degraded.length > 0 ? 'warning' : 'success';
}

function sessionBytes(s: TuiState, sessionID: string | undefined): number {
  return (sessionID && s.sessions[sessionID]?.contextBytes) || 0;
}

export function badgeText(s: TuiState, sessionID: string | undefined): string {
  if (s.conn === 'offline') return 'mdr ○ offline';
  return `mdr ● ${approxTokens(sessionBytes(s, sessionID))}`;
}

function contextValue(bytes: number): string {
  return `${formatBytes(bytes)} (${approxTokens(bytes)})`;
}

function embeddingsRow(s: TuiState): Row {
  const index = s.stats?.index;
  if (!index) return { label: 'Embeddings', value: NONE, tone: 'muted' };
  return index.remote
    ? { label: 'Embeddings', value: `remote · ${index.model}`, tone: 'warning' }
    : { label: 'Embeddings', value: `local · ${index.model}`, tone: 'muted' };
}

function daemonRow(s: TuiState): Row {
  const daemon = s.health?.daemon;
  if (!daemon) return { label: 'Daemon', value: PENDING, tone: 'muted' };
  if (!daemon.alive) return { label: 'Daemon', value: 'down', tone: 'error' };
  const beat =
    daemon.heartbeatAgeMs === undefined ? '' : ` · beat ${formatAge(daemon.heartbeatAgeMs)}`;
  return { label: 'Daemon', value: `up${beat}`, tone: 'success' };
}

function historyRow(s: TuiState, now: number): Row {
  const history = s.health?.history;
  if (!history || history.state === 'pending') {
    return { label: 'History', value: PENDING, tone: 'muted' };
  }
  if (history.state === 'off') return { label: 'History', value: 'off', tone: 'muted' };
  if (history.state === 'error') {
    return { label: 'History', value: `not saving · ${history.reason}`, tone: 'warning' };
  }
  return { label: 'History', value: `saved ${formatAge(now - history.at!)} ago`, tone: 'base' };
}

function nextRun(next: string, now: number): string {
  return `in ${formatAge(Date.parse(next) - now)}`;
}

export function sidebarRows(s: TuiState, sessionID: string | undefined, now: number): Row[] {
  if (s.conn === 'offline') return [{ label: 'mdr', value: 'server offline', tone: 'error' }];

  const metrics = sessionID ? s.sessions[sessionID] : undefined;
  const upcoming = s.health?.schedules.find((x) => x.next !== null);
  const index = s.stats?.index;

  return [
    daemonRow(s),
    { label: 'Added', value: contextValue(sessionBytes(s, sessionID)), tone: 'base' },
    { label: 'Deltas', value: String(metrics?.deltasDelivered ?? 0), tone: 'base' },
    {
      label: 'Next',
      value: upcoming?.next ? `${upcoming.id} ${nextRun(upcoming.next, now)}` : NONE,
      tone: 'muted',
    },
    s.degraded.includes('index')
      ? { label: 'Index', value: 'unavailable', tone: 'warning' }
      : {
          label: 'Index',
          value: index
            ? `${index.memoryItems} items · ${index.conversationExchanges} chats`
            : PENDING,
          tone: 'muted',
        },
    embeddingsRow(s),
  ];
}

export function dashboardRows(s: TuiState, sessionID: string | undefined, now: number) {
  const daemon = s.health?.daemon;
  const daemonRows: Row[] = !daemon
    ? [{ label: 'Status', value: PENDING, tone: 'muted' }]
    : [
        {
          label: 'Status',
          value: daemon.alive ? 'up' : 'down',
          tone: daemon.alive ? 'success' : 'error',
        },
        ...(daemon.pid === undefined
          ? []
          : [{ label: 'PID', value: String(daemon.pid), tone: 'muted' as const }]),
        ...(daemon.uptimeMs === undefined
          ? []
          : [{ label: 'Uptime', value: formatAge(daemon.uptimeMs), tone: 'muted' as const }]),
        ...(daemon.heartbeatAgeMs === undefined
          ? []
          : [
              {
                label: 'Heartbeat',
                value: `${formatAge(daemon.heartbeatAgeMs)} ago`,
                tone: 'muted' as const,
              },
            ]),
      ];

  const metrics = sessionID ? s.sessions[sessionID] : undefined;
  const bars = sparkline((metrics?.injections ?? []).map((i) => i.bytes));
  const deltas = metrics?.deltasDelivered ?? 0;
  const deltaBytes = metrics?.deltaBytes ?? 0;
  const sessionRows: Row[] = [
    { label: 'Added', value: contextValue(metrics?.contextBytes ?? 0), tone: 'base' },
    { label: 'Memory block', value: formatBytes(metrics?.memoryBytes ?? 0), tone: 'muted' },
    {
      label: 'Deltas',
      value: deltas ? `${deltas} · ${formatBytes(deltaBytes)}` : '0',
      tone: 'base',
    },
    { label: 'Compactions', value: String(metrics?.compactions ?? 0), tone: 'base' },
    bars
      ? { label: 'Injections', value: bars, tone: 'base' }
      : { label: 'Injections', value: NONE, tone: 'muted' },
  ];

  const stats = s.stats;
  const count = (label: string, value: number | undefined): Row =>
    value === undefined
      ? { label, value: PENDING, tone: 'muted' }
      : { label, value: String(value), tone: 'base' };
  const memoryRows: Row[] = [
    count('Memory items', stats?.index.memoryItems),
    count('Conversations', stats?.index.conversationExchanges),
    count('Journal (24h)', stats?.journalToday),
    historyRow(s, now),
    embeddingsRow(s),
  ];

  const scheduleRows: Row[] = (s.health?.schedules ?? []).map((x) =>
    x.next
      ? { label: x.id, value: nextRun(x.next, now), tone: 'base' }
      : { label: x.id, value: 'done', tone: 'muted' },
  );

  return { daemon: daemonRows, session: sessionRows, memory: memoryRows, schedules: scheduleRows };
}
