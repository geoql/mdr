/**
 * OpenCode 2 TUI part of @geoql/mdr (`geoql.mdr:tui`).
 *
 * Shows what mdr does on every prompt: a sidebar Memory block, a footer
 * badge, a live dashboard panel (`/mdr`), memory search (`/mdr-search`)
 * and recorded changes to memory files (`/mdr-history`).
 * All data comes from the server part over the internal `mdr` RPC, so it
 * also works against a remote server. To turn it off, disable the TUI part
 * with the host's own switch in `cli.json`: `"plugins": ["*", "-geoql.mdr:tui"]`.
 */

import { Show, createSignal } from 'solid-js';
import { Plugin } from '@opencode/plugin/tui';
import type { Context } from '@opencode/plugin/tui/context';
import { Mdr } from './rpc.js';
import { createTuiStore } from './tui/store.js';
import { failureReason, hasEarlierVersion, historyOptions, restoreMessage } from './tui/history.js';
import { Dashboard, FooterBadge, Sidebar } from './tui/views.js';

const PANEL = 'geoql.mdr.dashboard';

async function searchMemory(context: Context, input: string | undefined) {
  const query =
    input?.trim() ||
    (await context.ui.dialog.prompt({
      title: 'Search memory',
      placeholder: 'what did we decide about…',
    }));
  if (!query?.trim()) return;

  try {
    const mdr = context.client.rpc(Mdr);
    const [memory, conversations] = await Promise.all([
      mdr.search({ query, scope: 'memory', limit: 8 }),
      mdr.search({ query, scope: 'conversations', limit: 8 }),
    ]);
    const hits = [
      ...memory.results.map((r) => ({ ...r, category: 'Memory' })),
      ...conversations.results.map((r) => ({ ...r, category: 'Conversations' })),
    ];
    if (hits.length === 0) {
      context.ui.toast.show({
        title: 'mdr',
        message: `No memory matches “${query}”.`,
        variant: 'info',
      });
      return;
    }
    const picked = await context.ui.dialog.select({
      title: `Memory · ${query}`,
      options: hits.map((h, i) => ({
        title: h.title || h.source || '(untitled)',
        description: h.snippet.replace(/\s+/g, ' ').trim(),
        footer: h.score.toFixed(2),
        category: h.category,
        value: i,
      })),
    });
    if (picked !== undefined) {
      const hit = hits[picked];
      await context.ui.dialog.alert({ title: hit.title || hit.category, message: hit.snippet });
    }
  } catch (err) {
    context.ui.toast.show({
      title: 'mdr',
      message: `Search failed: ${String(err)}`,
      variant: 'error',
    });
  }
}

async function browseHistory(context: Context) {
  const toast = (message: string, variant: 'info' | 'success' | 'error') =>
    context.ui.toast.show({ title: 'mdr', message, variant });
  try {
    const mdr = context.client.rpc(Mdr);
    const options = historyOptions((await mdr.history({})).changes, Date.now());
    if (options.length === 0) {
      toast('No memory changes recorded yet.', 'info');
      return;
    }
    const picked = await context.ui.dialog.select({ title: 'Memory history', options });
    if (!picked) return;

    const { diff } = await mdr.historyDiff(picked);
    if (!hasEarlierVersion(diff)) {
      toast(`${picked.file} has no earlier version than this one.`, 'info');
      return;
    }
    const confirmed = await context.ui.dialog.confirm({
      title: picked.file,
      message: restoreMessage(diff),
      label: { confirm: 'Restore', cancel: 'Keep current' },
    });
    if (!confirmed) return;

    await mdr.revert(picked);
    toast(`Restored ${picked.file}.`, 'success');
  } catch (err) {
    toast(`History failed: ${failureReason(err)}`, 'error');
  }
}

export default Plugin.define({
  id: 'geoql.mdr:tui',
  setup(context) {
    // Read the client per call: it changes after a server restart.
    const store = createTuiStore({
      health: () => context.client.rpc(Mdr).health({}),
      stats: () => context.client.rpc(Mdr).stats({}),
      session: (sessionID) => context.client.rpc(Mdr).session({ sessionID }),
    });
    const [snap, setSnap] = createSignal(store.get(), { equals: false });
    const unsubscribe = store.subscribe(() => setSnap(store.get()));
    store.start();

    const stopEvents = context.client
      .rpc(Mdr)
      .events.on('injected', (event) => void store.refreshSession(event.data.sessionID));

    const releases = [
      context.ui.slot({
        append: 'sidebar.content',
        render: ({ sessionID }) => <Sidebar store={store} snap={snap} sessionID={sessionID} />,
      }),
      context.ui.slot({
        append: 'prompt.footer.status',
        render: (input) => <FooterBadge snap={snap} sessionID={input.sessionID} />,
      }),
      context.ui.slot({
        append: 'session.panel',
        render: (panel) => (
          <Show when={panel.name === PANEL}>
            <Dashboard store={store} snap={snap} panel={panel} />
          </Show>
        ),
      }),
    ];

    context.keymap.layer(() => ({
      mode: 'global',
      commands: [
        {
          id: 'geoql.mdr.dashboard',
          title: 'mdr: memory dashboard',
          group: 'mdr',
          palette: true,
          slash: { name: 'mdr' },
          run: () => {
            if (!context.ui.panel.open(PANEL)) {
              context.ui.toast.show({
                title: 'mdr',
                message: 'Open a session first.',
                variant: 'info',
              });
            }
          },
        },
        {
          id: 'geoql.mdr.search',
          title: 'mdr: search memory',
          group: 'mdr',
          palette: true,
          slash: { name: 'mdr-search', arguments: true },
          run: (input) => searchMemory(context, input),
        },
        {
          id: 'geoql.mdr.history',
          title: 'mdr: memory history',
          group: 'mdr',
          palette: true,
          slash: { name: 'mdr-history' },
          run: () => browseHistory(context),
        },
      ],
    }));

    return () => {
      stopEvents();
      unsubscribe();
      store.stop();
      for (const release of releases) release();
    };
  },
});
