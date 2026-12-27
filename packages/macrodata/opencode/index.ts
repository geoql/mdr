/**
 * OpenCode Macrodata Plugin
 *
 * Provides persistent local memory for OpenCode agents:
 * - Session-stable context injection via system prompt transform
 * - Daemon deltas and state changes injected as user message parts
 * - Compaction hook to preserve memory context
 * - Custom `macrodata` tool for memory operations
 *
 * One default export serves both hosts (#152): OpenCode 1 (>= 1.18.29) calls
 * `server()`, OpenCode 2 calls `setup(ctx)`. The shared core (state root,
 * daemon supervision, tools, context) is identical; only the registration
 * surface differs.
 */

import type { Plugin as V1Plugin, PluginInput } from '@opencode-ai/plugin';
import { Plugin } from '@opencode/plugin';
import type { Context } from '@opencode/plugin/promise/plugin';
import { existsSync, mkdirSync, cpSync, readdirSync, readFileSync, openSync } from 'fs';
import { join, delimiter } from 'path';
import { homedir } from 'os';
import { spawn } from 'child_process';
import { memoryTools } from './tools.js';
import {
  formatContextForPrompt,
  getSessionContext,
  getContextUpdate,
  buildContextPart,
  consumePendingContext,
  initializeStateRoot,
  getStateRoot,
} from './context.js';
import { logger } from './logger.js';
import { bridgeTool, loadBundledSkills, providersFromModels } from './v2.js';
import { createMetricsStore, type InjectionKind } from './metrics.js';
import { Mdr } from './rpc.js';
import { createHandlers } from './rpc-handlers.js';
import { createStatsReader, readHealth } from './status.js';
import { diffChange, listHistory, readHistoryStatus, restoreFile } from '../src/history.js';
import { getMemoryIndexStats, searchMemory } from './search.js';
import { getConversationIndexStats, searchConversations } from './conversations.js';
import { getRemoteEmbeddingConfig } from '../src/embeddings.js';

const LOCAL_EMBEDDING_MODEL = 'all-MiniLM-L6-v2';

/**
 * Check if a process with given PID is running
 */
function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Send SIGHUP to the daemon to reload config
 */
function signalDaemonReload(): void {
  const pidFile = join(homedir(), '.config', 'macrodata', '.daemon.pid');
  if (!existsSync(pidFile)) return;

  try {
    const pid = parseInt(readFileSync(pidFile, 'utf-8').trim(), 10);
    if (isProcessRunning(pid)) {
      process.kill(pid, 'SIGHUP');
    }
  } catch {
    // Ignore errors
  }
}

const HEARTBEAT_STALE_MS = 15 * 60_000;

/**
 * Resolve the runtime that launches the daemon.
 *
 * The daemon imports `node:sqlite`, which Bun does not implement, and a
 * bun-compiled host treats its argv[1] as a directory — so spawning
 * `process.execPath` under a Bun host fails with ENOTDIR and the daemon never
 * starts. Prefer the explicit override, then a `node` on PATH, then the host.
 */
export function resolveNodeBinary(): string {
  if (process.env.MACRODATA_NODE_BIN) return process.env.MACRODATA_NODE_BIN;

  if (process.versions.bun) {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      if (!dir) continue;
      const candidate = join(dir, 'node');
      if (existsSync(candidate)) return candidate;
    }
    logger.warn('No node runtime found on PATH; the macrodata daemon may not start');
  }

  return process.execPath;
}

/**
 * Ensure the macrodata daemon is running and healthy.
 * Starts it when the PID is dead, and restarts it when the PID is alive but
 * the heartbeat file is stale (wedged daemon, see #25).
 */
function ensureDaemonRunning(): void {
  const configDir = join(homedir(), '.config', 'macrodata');
  const pidFile = join(configDir, '.daemon.pid');
  const stateRoot = getStateRoot();
  const heartbeatFile = join(stateRoot, '.daemon.heartbeat');
  const daemonScript = join(import.meta.dirname, '..', 'bin', 'macrodata-daemon.js');

  if (existsSync(pidFile)) {
    try {
      const pid = parseInt(readFileSync(pidFile, 'utf-8').trim(), 10);
      if (isProcessRunning(pid)) {
        if (!isHeartbeatStale(heartbeatFile)) {
          return;
        }
        logger.warn(`Daemon PID ${pid} alive but heartbeat stale, restarting`);
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Already gone
        }
      }
    } catch {
      // Invalid PID file, continue to start daemon
    }
  }

  // Start daemon - it writes its own PID file
  try {
    // Ensure config dir exists for PID file
    mkdirSync(configDir, { recursive: true });

    const logFile = join(getStateRoot(), '.daemon.log');
    const out = openSync(logFile, 'a');
    const err = openSync(logFile, 'a');

    const child = spawn(resolveNodeBinary(), [daemonScript], {
      detached: true,
      stdio: ['ignore', out, err],
      env: { ...process.env, MACRODATA_ROOT: stateRoot },
    });
    child.unref();
  } catch (err) {
    logger.error(`Failed to start daemon: ${String(err)}`);
  }
}

function isHeartbeatStale(heartbeatFile: string): boolean {
  if (!existsSync(heartbeatFile)) {
    return false;
  }
  try {
    const lastBeat = parseInt(readFileSync(heartbeatFile, 'utf-8').trim(), 10);
    return Number.isFinite(lastBeat) && Date.now() - lastBeat > HEARTBEAT_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * Install plugin skills to ~/.config/opencode/skills/
 * Skills are copied from the plugin's skills directory on first load
 */
function installSkills(): void {
  const globalSkillsDir = join(homedir(), '.config', 'opencode', 'skills');
  // import.meta.dirname is the opencode/ folder
  const pluginSkillsDir = join(import.meta.dirname, 'skills');

  /* v8 ignore next 3 -- the skills/ directory always ships next to the built
     plugin, so this missing-dir bail-out is defensive only. */
  if (!existsSync(pluginSkillsDir)) {
    return;
  }

  // Ensure global skills directory exists
  if (!existsSync(globalSkillsDir)) {
    mkdirSync(globalSkillsDir, { recursive: true });
  }

  // Copy each skill directory
  const skills = readdirSync(pluginSkillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const skill of skills) {
    const src = join(pluginSkillsDir, skill);
    const dest = join(globalSkillsDir, skill);

    // Always update skills (overwrite existing)
    try {
      cpSync(src, dest, { recursive: true });
    } catch {
      // Silently fail - non-critical
    }
  }
}

/**
 * Runtime-agnostic startup shared by both hosts.
 */
function bootstrap(): void {
  // Initialize state directories
  initializeStateRoot();

  // Ensure daemon is running for scheduled reminders
  ensureDaemonRunning();

  // Signal daemon to reload config (in case it was started with old config)
  signalDaemonReload();
}

export const MacrodataPlugin: V1Plugin = async (ctx: PluginInput) => {
  bootstrap();

  // Install skills to global config on plugin load (V1 has no skill API)
  installSkills();

  return {
    // Inject memory context into the system prompt, frozen per session so the
    // provider's prompt cache stays valid across turns
    'experimental.chat.system.transform': async (input, output) => {
      try {
        const memoryContext = await getSessionContext(input.sessionID, { client: ctx.client });
        /* v8 ignore next 3 -- outside compaction getSessionContext always
           returns a string (onboarding or full context), never null. */
        if (memoryContext) {
          output.system.push(memoryContext);
        }
      } catch (err) {
        logger.error(`System context injection error: ${String(err)}`);
      }
    },

    // Deliver daemon deltas and state changes as a part of the incoming user
    // message — appended to the transcript tail, so the cached prefix is
    // untouched
    'chat.message': async (input, output) => {
      try {
        const updates: string[] = [];

        const pendingContext = consumePendingContext();
        if (pendingContext) {
          updates.push(pendingContext);
        }

        const contextUpdate = await getContextUpdate(input.sessionID);
        if (contextUpdate) {
          updates.push(contextUpdate);
        }

        if (updates.length > 0) {
          output.parts.push(buildContextPart(updates.join('\n\n'), output.message));
        }
      } catch (err) {
        logger.error(`Context update injection error: ${String(err)}`);
      }
    },

    // Inject memory context before compaction
    'experimental.session.compacting': async (_input, output) => {
      try {
        const memoryContext = await formatContextForPrompt({ forCompaction: true });

        if (memoryContext) {
          output.context.push(memoryContext);
        }
      } catch (err) {
        logger.error(`Compaction hook error: ${String(err)}`);
      }
    },

    // Provide memory tools
    tool: memoryTools,
  };
};

/**
 * OpenCode 2 registration. Same hooks as V1 mapped onto the domain APIs:
 * system.transform → session 'context', chat.message → session 'prompt',
 * session.compacting → session 'compaction'; the tool map → tool transform;
 * bundled skills → skill transform (no copy into the user's config dir).
 */
async function setup(ctx: Context): Promise<() => void> {
  bootstrap();

  const client = {
    config: {
      providers: async () => ({
        data: { providers: providersFromModels((await ctx.model.list()).data) },
      }),
    },
  };

  // Per-session injection metrics and the `mdr` RPC the TUI part reads.
  const metrics = createMetricsStore({
    get: (key) => ctx.storage.get(key),
    set: (key, value) => ctx.storage.set(key, value),
  });
  const readStats = createStatsReader({
    memoryCount: async () => (await getMemoryIndexStats()).itemCount,
    conversationCount: async () => (await getConversationIndexStats()).exchangeCount,
    journalDir: () => join(getStateRoot(), 'journal'),
    now: () => Date.now(),
    embedding: () => {
      const remote = getRemoteEmbeddingConfig();
      return remote
        ? { model: remote.model, remote: true }
        : { model: LOCAL_EMBEDDING_MODEL, remote: false };
    },
  });
  const rpc = await ctx.rpc.register(
    Mdr,
    createHandlers({
      health: () => ({
        ...readHealth(getStateRoot(), Date.now()),
        history: readHistoryStatus(getStateRoot()),
      }),
      history: () => listHistory(getStateRoot(), { limit: 100 }),
      historyDiff: (id, file) => diffChange(getStateRoot(), id, file),
      revert: (id, file) => restoreFile(getStateRoot(), file, id, { before: true }),
      stats: readStats,
      session: (sessionID) => metrics.load(sessionID),
      searchMemory: (query, limit) => searchMemory(query, { limit }),
      searchConversations: (query, limit) => searchConversations(query, { limit }),
    }),
  );

  // Fire-and-forget: metrics must never delay or block an injection.
  const track = (sessionID: string, kind: InjectionKind, text: string) => {
    const injection = { at: Date.now(), kind, bytes: Buffer.byteLength(text) };
    void metrics
      .record(sessionID, injection)
      .then((updated) =>
        updated ? rpc.events.emit('injected', { sessionID, ...injection }) : undefined,
      )
      .catch((err: unknown) => logger.error(`Injection metrics error: ${String(err)}`));
  };

  // Inject memory context into the system prompt, frozen per session so the
  // provider's prompt cache stays valid across turns
  await ctx.session.hook('context', async (event) => {
    try {
      const memoryContext = await getSessionContext(event.sessionID, { client });
      /* v8 ignore next 3 -- outside compaction getSessionContext always
         returns a string (onboarding or full context), never null. */
      if (memoryContext) {
        event.system.push({ type: 'text', text: memoryContext });
        track(event.sessionID, 'context', memoryContext);
      }
    } catch (err) {
      logger.error(`System context injection error: ${String(err)}`);
    }
  });

  // Deliver daemon deltas and state changes with the incoming prompt, as a
  // synthetic session message — never by editing `event.prompt`, which is the
  // user's own input and renders as what they typed (#178). The prompt hook
  // runs before durable admission, so the synthetic is admitted just ahead of
  // the user's message; `resume: false` lets that prompt start the execution
  // instead of waking the session a second time. Either way the reminder sits
  // in the transcript tail and the cached prefix is untouched.
  await ctx.session.hook('prompt', async (event) => {
    try {
      const updates: string[] = [];

      const pendingContext = consumePendingContext();
      if (pendingContext) {
        updates.push(pendingContext);
      }

      const contextUpdate = await getContextUpdate(event.sessionID);
      if (contextUpdate) {
        updates.push(contextUpdate);
      }

      if (updates.length > 0) {
        const text = `<system-reminder>\n${updates.join('\n\n')}\n</system-reminder>`;
        await ctx.session.synthetic({
          sessionID: event.sessionID,
          text,
          description: 'Memory context updated',
          delivery: 'steer',
          resume: false,
        });
        track(event.sessionID, 'delta', text);
      }
    } catch (err) {
      logger.error(`Context update injection error: ${String(err)}`);
    }
  });

  // Inject memory context before compaction
  await ctx.session.hook('compaction', async (event) => {
    try {
      const memoryContext = await formatContextForPrompt({ forCompaction: true });

      if (memoryContext) {
        event.system.push({ type: 'text', text: memoryContext });
        track(event.sessionID, 'compaction', memoryContext);
      }
    } catch (err) {
      logger.error(`Compaction hook error: ${String(err)}`);
    }
  });

  // Provide memory tools under their V1 names. Bridged before the transform
  // so the callback stays synchronous and replayable.
  const tools = Object.entries(memoryTools).map(([name, definition]) =>
    bridgeTool(name, definition, ctx.location),
  );
  await ctx.tool.transform((editor) => {
    for (const definition of tools) editor.add(definition);
  });

  // Register bundled skills through the host instead of copying files
  const skills = loadBundledSkills(join(import.meta.dirname, 'skills'));
  await ctx.skill.transform((editor) => {
    for (const skill of skills) editor.add(skill);
  });

  // Hook and transform registrations are disposed by the host. The daemon is
  // a detached, shared process (both hosts and the CLI supervise it), so it
  // is deliberately left running on unload.
  return () => {
    logger.log('OpenCode 2 plugin unloaded');
  };
}

/**
 * Default export for both OpenCode plugin systems: V2 reads `id` + `setup`,
 * V1 (>= 1.18.29) calls `server()`.
 */
export default {
  ...Plugin.define({ id: 'geoql.mdr', setup }),
  server: MacrodataPlugin,
};
