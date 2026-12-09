/**
 * OpenTUI views for the TUI part. Layout only: every label, value and tone
 * comes from the tested view models in `./view.ts`.
 */

import { For, Show, createEffect, createMemo, onCleanup, onMount, type Accessor } from 'solid-js';
import { usePlugin } from '@opencode/plugin/tui';
import type { PanelInput } from '@opencode/plugin/tui/context';
import { badgeText, dashboardRows, sidebarRows, statusTone, type Row, type Tone } from './view.js';
import type { TuiState, TuiStore } from './store.js';

function useTone() {
  const { theme } = usePlugin();
  return (tone: Tone) => {
    if (tone === 'base') return theme.text.base;
    if (tone === 'muted') return theme.text.muted;
    return theme.text.feedback[tone].base;
  };
}

function Rows(props: { rows: Row[] }) {
  const color = useTone();
  const { theme } = usePlugin();
  return (
    <For each={props.rows}>
      {(row) => (
        <box flexDirection="row" justifyContent="space-between" gap={1}>
          <text fg={theme.text.muted}>{row.label}</text>
          <text fg={color(row.tone)}>{row.value}</text>
        </box>
      )}
    </For>
  );
}

/** Re-reads the session's metrics on mount and whenever daemon health refreshes. */
function useSessionRefresh(
  store: TuiStore,
  snap: Accessor<TuiState>,
  sessionID: () => string | undefined,
) {
  const health = createMemo(() => snap().health);
  createEffect(() => {
    health();
    const id = sessionID();
    if (id) void store.refreshSession(id);
  });
}

export function Sidebar(props: { store: TuiStore; snap: Accessor<TuiState>; sessionID: string }) {
  const { theme } = usePlugin();
  const color = useTone();
  useSessionRefresh(props.store, props.snap, () => props.sessionID);
  return (
    <box flexDirection="column">
      <text fg={color(statusTone(props.snap()))}>
        <b>● Memory</b>
      </text>
      <Rows rows={sidebarRows(props.snap(), props.sessionID, Date.now())} />
      <text fg={theme.text.faint}>/mdr dashboard · /mdr-search</text>
    </box>
  );
}

export function FooterBadge(props: { snap: Accessor<TuiState>; sessionID?: string }) {
  const color = useTone();
  return (
    <text fg={color(statusTone(props.snap()))}>{badgeText(props.snap(), props.sessionID)}</text>
  );
}

function Section(props: { title: string; rows: Row[] }) {
  const { theme } = usePlugin();
  return (
    <box flexDirection="column" flexGrow={1} minWidth={28} paddingRight={2}>
      <text fg={theme.text.base}>
        <b>{props.title}</b>
      </text>
      <Show when={props.rows.length > 0} fallback={<text fg={theme.text.muted}>—</text>}>
        <Rows rows={props.rows} />
      </Show>
    </box>
  );
}

export function Dashboard(props: { store: TuiStore; snap: Accessor<TuiState>; panel: PanelInput }) {
  const { theme, keymap } = usePlugin();
  const color = useTone();
  onMount(() => {
    props.store.setFast(true);
    // Take input so `f` and `esc` work as soon as the panel opens.
    props.panel.focus();
  });
  onCleanup(() => props.store.setFast(false));
  useSessionRefresh(props.store, props.snap, () => props.panel.sessionID);
  keymap.layer(() => ({
    commands: [
      {
        id: 'geoql.mdr.dashboard.fullscreen',
        title: 'Toggle fullscreen',
        bind: 'f',
        run: props.panel.toggleFullscreen,
      },
      { id: 'geoql.mdr.dashboard.close', title: 'Close', bind: 'escape', run: props.panel.close },
    ],
  }));
  const rows = () => dashboardRows(props.snap(), props.panel.sessionID, Date.now());
  return (
    <box flexDirection="column" padding={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={color(statusTone(props.snap()))}>
          <b>● mdr · memory dashboard</b>
        </text>
        <text fg={theme.text.faint}>f fullscreen · esc close</text>
      </box>
      <box flexDirection="row" flexWrap="wrap">
        <Section title="Daemon" rows={rows().daemon} />
        <Section title="This session" rows={rows().session} />
        <Section title="Memory" rows={rows().memory} />
        <Section title="Schedules" rows={rows().schedules} />
      </box>
    </box>
  );
}
