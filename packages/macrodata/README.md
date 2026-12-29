# @geoql/mdr

> Persistent, self-maintaining memory and autonomous scheduling for coding agents (OpenCode, Claude Code).

[![npm](https://img.shields.io/npm/v/@geoql/mdr)](https://www.npmjs.com/package/@geoql/mdr)
[![JSR](https://jsr.io/badges/@geoql/mdr)](https://jsr.io/@geoql/mdr)
[![Pipeline](https://github.com/geoql/mdr/actions/workflows/pipeline.yml/badge.svg)](https://github.com/geoql/mdr/actions/workflows/pipeline.yml)
[![codecov](https://codecov.io/gh/geoql/mdr/graph/badge.svg?token=GHLOD2ZG0N)](https://codecov.io/gh/geoql/mdr)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**[Website](https://mdr.geoql.in/?utm_source=github&utm_medium=readme&utm_campaign=mdr)** · [npm](https://www.npmjs.com/package/@geoql/mdr) · [JSR](https://jsr.io/@geoql/mdr)

Macrodata gives an AI coding agent layered, local-first memory: a searchable journal, entity files for people and projects, always-injected state files, semantic search across every past session, a background daemon for scheduled reminders, and overnight self-maintenance. All memory is plain markdown and JSON on disk — nothing phones home, and the whole system runs inside the agent's existing permission model with no new APIs or attack surface.

## Hard fork of ascorbic/macrodata

`@geoql/mdr` is a **hard fork of [ascorbic/macrodata](https://github.com/ascorbic/macrodata) by [Matt Kane](https://github.com/ascorbic)** (published upstream as [`@macrodata/opencode`](https://www.npmjs.com/package/@macrodata/opencode)). The layered-memory architecture, the tools, the skills, and the design are Matt's work — this fork stands entirely on that foundation.

### Why this fork

- **Node/pnpm runtime alignment.** OpenCode no longer ships Bun. Upstream targets the Bun runtime (`bun:sqlite`, `bun:test`, bundled-Bun daemon); this fork replaces those with Node equivalents (`node:sqlite`) so the plugin runs on the same Node runtime as its host, in a pnpm workspace.
- **Merged daemon-hardening + incremental-indexing fixes** ([upstream PR #34](https://github.com/ascorbic/macrodata/pull/34), fixes #25). Hung scheduled children can no longer wedge the daemon forever; a heartbeat lets a stale daemon self-heal on the next session.
- **`@huggingface/transformers` replacing `sharp` postinstall pain** ([upstream PR #35](https://github.com/ascorbic/macrodata/pull/35)). Kills the native-binary postinstall failure under blocked-lifecycle-script package managers. Same model, same 384-dim embeddings; existing indexes stay valid.
- **Optional remote OpenAI-compatible embeddings** ([upstream PR #36](https://github.com/ascorbic/macrodata/pull/36)). Offload embedding generation to an API instead of running the local model.
- **Full Vitest suite at 100% coverage.** Migrated off `bun:test`, with a hard statements/branches/functions/lines gate.
- **geoql release automation.** release-please → npm (OIDC provenance) + JSR, coverage gate, husky/commitlint/lint-staged.

The **data directory (`~/.config/macrodata/`), the MCP server id (`macrodata`), the `macrodata_*` tool names, and the `MACRODATA_*` environment variables are unchanged** from upstream — an existing install keeps its memories and index across the migration.

## Requirements

- macOS or Linux (WSL on Windows is untested).
- [Node.js](https://nodejs.org/) `>=26.15.0`.
- OpenCode 2 builds are tested against `2.6.7`.

## Installation

### OpenCode

One package serves both OpenCode generations. Add it to **`~/.config/opencode/opencode.json`** under the key your host reads:

| Host       | Minimum version | Config key | Entry the host calls        |
| ---------- | --------------- | ---------- | --------------------------- |
| OpenCode 1 | `1.18.29`       | `plugin`   | `server()`                  |
| OpenCode 2 | `2.0.15`        | `plugins`  | `setup()` (`Plugin.define`) |

```jsonc
{
  // OpenCode 1
  "plugin": ["@geoql/mdr@latest"],
  // OpenCode 2 (also merges the V1 `plugin` array, so either works there)
  "plugins": ["@geoql/mdr@latest"],
}
```

Launch OpenCode and ask it to set up Macrodata.

#### Terminal UI (OpenCode 2)

On OpenCode 2 the same `plugins` entry also loads a TUI part, `geoql.mdr:tui`. It shows what mdr does on every prompt:

- **Sidebar → Memory**: daemon status and heartbeat, how much context mdr added to this session (bytes and ≈ tokens), deltas delivered, the next scheduled job, index size and the embedding model.
- **Footer badge**: `mdr ● ≈48.7k`. The dot is green when healthy, amber when one part is degraded, red when the daemon is down or the server is unreachable.
- **`/mdr`**: a live dashboard panel with the daemon, this session, memory totals and every schedule. `f` toggles fullscreen, `esc` closes it.
- **`/mdr-search <query>`**: search memory and past conversations from the prompt.
- **`/mdr-history`**: see what changed in your memory files, view the diff, and restore a file to how it was before a change.

![mdr sidebar and footer badge in the OpenCode 2 TUI, dark theme](https://raw.githubusercontent.com/geoql/mdr/main/packages/macrodata/docs/tui-sidebar-dark.png)
![mdr memory dashboard opened with /mdr, dark theme](https://raw.githubusercontent.com/geoql/mdr/main/packages/macrodata/docs/tui-dashboard-dark.png)

<details>
<summary>Light theme</summary>

![mdr sidebar, light theme](https://raw.githubusercontent.com/geoql/mdr/main/packages/macrodata/docs/tui-sidebar-light.png)
![mdr memory dashboard, light theme](https://raw.githubusercontent.com/geoql/mdr/main/packages/macrodata/docs/tui-dashboard-light.png)

</details>

The numbers come from the server part over the plugin RPC channel, so they also work against a remote OpenCode server. "Added" counts the frozen memory block once plus every delta, and persists per session across restarts. Token counts are estimates (bytes ÷ 4). To turn the TUI off, disable its part in `~/.config/opencode/cli.json`:

```json
{ "plugins": ["*", "-geoql.mdr:tui"] }
```

On OpenCode 2 the bundled skills register through the host (`ctx.skill.transform`) instead of being copied into `~/.config/opencode/skills/`. Conversation indexing reads both store generations — OpenCode 1 `session`/`message`/`part` and OpenCode 2 `session_v2`/`session_message` — from the store named by `OPENCODE_DB` (default `~/.local/share/opencode/opencode.db`).

### Claude Code

```bash
/plugin marketplace add geoql/mdr
/plugin install refiner@mdr
```

Needs Node 26 or newer. The first session downloads the plugin's packages (about 1 GB on disk), which can take a few minutes. Memory tools are missing until that finishes. Then run `/mcp` and reconnect `macrodata`, or start a new session.

### Share memory with your browser

Your coding agent and your browser can share one memory, stored on your computer. The [Aside](https://aside.com) browser can connect in two ways. You can use both.

**Read the notes.** In Aside, open `Settings > Memories > Sources`, add a **Folder**, pick `~/.config/macrodata`, and set write access to **Never**. Aside then searches your Markdown notes. It uses its own index. With **Always allow**, Aside edits notes without asking and adds an `Aside/` folder.

**Use the memory tools.** In Aside, open `Settings > Capabilities > MCPs > Add connector`, choose **Command**, and enter:

```bash
npx -y @geoql/mdr mcp
```

This adds journal search, new journal entries and reminders, so Aside can also write to memory. It needs Node 26 or newer. Reminders run while the mdr daemon is running, which OpenCode or Claude Code starts.

The same command works in any app that starts local MCP servers. Set `MACRODATA_ROOT` if your memory is in another folder.

When Aside uses a note, that text goes to the AI model Aside runs on. Keep passwords and keys out of memory.

## What it does

Every session starts with context injection — identity, current projects, daily focus, and recent activity — so the agent knows who you are and what you're doing before you type anything.

- **Working memory (state files).** A small, always-present working set: `identity.md` (how the agent behaves), `human.md` (who you are), `today.md` (daily focus), `workspace.md` (project context), and topic files. State is a bounded working set, byte-capped per section on injection, with a `flags.md` channel that carries items to you across sessions.
- **Journal.** Observations, decisions, and learnings get appended to a searchable, date-partitioned JSONL journal.
- **Entities.** People, projects, and researched topics live as markdown files under `entities/`, indexed for semantic search.
- **Search by meaning and by exact words.** Ask in plain language, or search for a name, id or version. A [Vectra](https://github.com/Stevenic/vectra) vector index over the journal, entities, and past conversations. By default embeddings are generated locally and offline with `all-MiniLM-L6-v2` (384-dim) via [`@huggingface/transformers`](https://github.com/huggingface/transformers.js). The model (about 23 MB) downloads once to `~/.cache/macrodata/models`. Embedding is optionally offloaded to a remote endpoint.
- **Conversation analysis.** Indexes past OpenCode and Claude Code sessions so the agent can retrieve relevant context from prior work.
- **Scheduling & autonomy.** A background daemon (a cron runner built on [croner](https://github.com/hexagon/croner)) fires reminders, morning prep, distillation, and overnight "dream time" reflection through the same agent instance with the same permissions you already granted.

## Architecture

```
packages/macrodata/
├── .claude-plugin/plugin.json   # Claude Code plugin manifest (hooks + MCP server)
├── opencode/                    # OpenCode plugin variant
│   ├── index.ts                 # Plugin entry: context injection + tools + daemon supervision
│   ├── tools.ts                 # macrodata_* memory tools
│   ├── context.ts               # State-file context builder
│   └── skills/                  # Distill, dreamtime, memory-maintenance, onboarding
├── src/                         # MCP server + shared core
│   ├── index.ts                 # MCP server (server id: "macrodata")
│   ├── cli.ts                   # `mdr` command
│   ├── daemon.ts                # Scheduler / reminder logic
│   ├── indexer.ts               # Vectra index management
│   ├── embeddings.ts            # Local + optional remote embedding generation
│   └── config.ts                # Root + config-path resolution
└── bin/
    ├── mdr.ts                   # `npx @geoql/mdr mcp`
    ├── macrodata-daemon.ts      # Background daemon entry point
    └── index-conversations.ts   # One-shot conversation indexer
```

**Storage** (default `~/.config/macrodata/`):

```
identity.md          # Agent persona
state/               # human.md, today.md, workspace.md, flags.md
entities/            # people/, projects/, topics/ as markdown
journal/             # date-partitioned JSONL
.index/              # Vectra embeddings cache
reminders/           # scheduled reminder definitions
config.json          # optional (remote embedding provider, etc.)
```

### Repeated and conflicting facts

`macrodata_find_overlaps` (`find_overlaps` in Claude Code) lists sections of your people, project and topic files that say nearly the same. The evening maintenance job checks files that changed, merges repeats, and keeps the newer fact when two disagree. When it cannot tell which is right, it changes neither and writes both in the journal.

### Undo and history

Agents edit memory files directly, so mdr keeps a local history of them. The daemon records `state/`, `entities/`, `topics/`, `journal/` and `reminders/` a few seconds after edits stop, and before and after every scheduled job. `config.json` is never recorded, because it can hold API keys.

| Tool                      | What it does                                                              |
| ------------------------- | ------------------------------------------------------------------------- |
| `macrodata_history`       | Lists changes, or shows the diff of one change                            |
| `macrodata_undo`          | Reverses the latest change, except to the journal. Undo again to redo.    |
| `macrodata_restore`       | Restores one file to its version at a change                              |
| `macrodata_clear_history` | Deletes all old versions, for example after a secret was saved by mistake |

In Claude Code the same tools are named `history`, `undo`, `restore` and `clear_history`. In OpenCode 2 you can also use `/mdr-history`.

History needs git, and lives in `<memory root>/.history`, separate from any repository of your own. It stays on the same disk, so it is not a backup. Text you delete from memory stays in history until you clear it. If git is missing, memory works as before and the `/mdr` dashboard shows that history is not saving.

## Configuration

### Environment variables

| Variable                     | Purpose                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `MACRODATA_ROOT`             | Override the memory root directory (default `~/.config/macrodata`).                                   |
| `MACRODATA_CONFIG_PATH`      | Override the path to `config.json` (default `~/.config/macrodata/config.json`).                       |
| `MACRODATA_CHILD_TIMEOUT_MS` | Hard timeout for scheduled agent children before the daemon kills the process group (default 10 min). |
| `MACRODATA_NODE_BIN`         | Node binary that launches the daemon (default: `node` on `PATH` under a Bun host, else the host).     |
| `MACRODATA_OPENCODE_DB_PATH` | Absolute path to the OpenCode store to index; overrides `OPENCODE_DB`.                                |
| `MACRODATA_HISTORY`          | Set to `off` to stop recording memory history (default: on).                                          |

### Remote embedding provider (optional)

By default embeddings run locally and offline. To offload them to an OpenAI-compatible endpoint, add an `embedding` block to `~/.config/macrodata/config.json`:

```json
{
  "embedding": {
    "provider": "openai-compatible",
    "endpoint": "https://api.example.com/v1",
    "api_key": "sk-...",
    "model": "baai/bge-m3",
    "input_type": "passage",
    "query_input_type": "query",
    "batch_size": 64,
    "extra_body": {}
  }
}
```

Use `api_key_env` instead of `api_key` to read the key from an environment variable. When an `embedding` block is present, the local model is never loaded. Switching to a provider with a different embedding dimension requires rebuilding existing indexes.

## Security

Macrodata runs inside the agent's existing permission model. It uses only the tools you've already installed and approved — no external APIs (unless you opt into a remote embedding endpoint), no third-party skill downloads, no new attack surface. Scheduled tasks run through the same agent instance with the same permissions. The daemon is a simple cron runner that spawns the agent when reminders fire. All state is local markdown and JSON. Nothing phones home.

## Development

```sh
pnpm install
pnpm run lint        # oxlint
pnpm run typecheck   # oxlint --type-aware --type-check
pnpm run build       # vite-plus (vp pack)
pnpm run coverage    # vitest run --coverage (100% gate)
```

Requires Node `>=26.15.0` and pnpm `12.28.0`.

## Inspiration

The layered-memory architecture is inspired by [Letta](https://www.letta.com/), and particularly the [Void](https://cameron.stream/blog/void/) bot by Cameron Pfiffer. The ambient-compute and dream-time concepts are inspired by [Strix](https://timkellogg.me/blog/2025/12/15/strix) by Tim Kellogg. These ideas were first explored by Matt Kane in his Acme agent and released as [ascorbic/macrodata](https://github.com/ascorbic/macrodata).

## License

[MIT](./LICENSE) © [Matt Kane](https://github.com/ascorbic) (original author) and [Vinayak Kulkarni](https://vinayakkulkarni.dev) (fork).
