# ainstorm Blueprint

## System Overview

ainstorm keeps a map of the task graph of Claude Code work (subtasks, side issues parked for later, plans, commits,
decisions, questions for the user). Claude updates it through a Claude Code plugin (MCP tools, hooks, a skill); the
user views and changes it in a local web UI, and those changes reach the session through hooks. Human-facing
documentation is in [README.md](./README.md) and [docs/security.md](./docs/security.md); this file is the contract
index for changing the code.

```
Claude Code session                         browser
  ├─ plugin hooks (plugin/scripts/hook.ts)    └─ web UI (packages/web)
  ├─ MCP proxy  (plugin/scripts/mcp.ts)             │ cookie, same-origin HTTP + SSE
  └─ ain-panel mod (panel/, WIP)                    │
        │ bearer token, HTTP 127.0.0.1:4477         │
        └──────────────▶ daemon (packages/server) ◀─┘
                           │ MapEngine (packages/core)
                           └─▶ SQLite ~/.ainstorm/ainstorm.db
```

## Local Interface & Invariants

The root holds only tooling configuration:

- `package.json` scripts: `lint` (`eslint .`), `typecheck` (`pnpm -r --parallel run typecheck`), `test`
  (`vitest run`), `test:coverage` (`vitest run --coverage`), `e2e`, `e2e:daemon`, `daemon` (`node packages/server/src/main.ts`), `daemon:restart`, `build`, `dev`.
  Node >= 26 runs `.ts` files directly (`package.json:engines`).
- `vitest.config.ts`: four test projects, `core`, `server`, `plugin` (node) and `web` (jsdom, extends
  `packages/web/vite.config.ts`); coverage gate of 90 % lines on `packages/core/src/**`.
- `playwright.config.ts`: `e2e/` against the dev UI on `127.0.0.1:5174` (fixture data, no daemon), desktop.
- `playwright.daemon.config.ts`: `e2e-daemon/` against a real daemon on port 4478 with data in `.daemon-test/`
  (`DAEMON_HOME`), never in `~/.ainstorm`; needs `pnpm build` first.
- `eslint.config.js`: typescript-eslint + eslint-plugin-vue recommended; template layout rules off.
- `.claude-plugin/marketplace.json`: local marketplace `ainstorm-local` listing `ainstorm` (`./plugin`) and
  `ain-panel` (`./panel`).

## Subdirectories & System Boundaries

- packages: [./packages/EGM.md](./packages/EGM.md) - the workspace packages `core` (domain rules), `server` (daemon)
  and `web` (UI); their sources have their own contracts: [core](./packages/core/src/EGM.md),
  [server](./packages/server/src/EGM.md), [web](./packages/web/src/EGM.md).
- plugin: [./plugin/scripts/EGM.md](./plugin/scripts/EGM.md) - the `ainstorm` Claude Code plugin: hooks, the stdio
  MCP proxy to the daemon, `/ainstorm:*` commands and the skill. Node built-ins only.
- panel: [./panel/EGM.md](./panel/EGM.md) - `ain-panel`, a WIP Claude Code mod showing the session's tasks in a side
  pane; to be merged into the plugin later (see [./panel/README-wip.md](./panel/README-wip.md)).
- scripts: no contract - developer tools: `restart-daemon.ts` (`pnpm daemon:restart`), `screenshots.ts` (README
  screenshots from the dev UI), `fixture-stats.ts` (tasks of a fixture grouped by session).
- e2e, e2e-daemon: no contract - Playwright tests; UI changes that touch their selectors need both checked.
- docs: no contract - `backlog.md`, `security.md`, README screenshots.

## Global Invariants

- The domain rules live only in `packages/core` and do no I/O; server and web run the same `MapEngine`
  (`packages/core/src/engine.ts`), so a rule changed there changes both the daemon and the dev fixture UI.
- The data shape is defined once by the zod schemas in `packages/core/src/model.ts`; stored fields added later use
  `.default()`, and the SQLite schema follows through new files in `packages/server/migrations/` (never edit an
  applied one; `packages/server/src/db.ts:migrate`).
- Two write paths: user changes from the UI go through `MapEngine.execute` and are undoable (`revert`); changes from
  Claude sessions and hooks go through `MapEngine.record` and are not: `applySessionOp`, and from hooks also
  `takeDeliveries` and `checkPrompt` (all in `packages/core/src/sessionOps.ts`). Exception: the session op `spinoff`
  runs the command `requestSpinoff` through `execute` with actor `claude`, so it is undoable from the UI.
- Writes outside both paths: `MapEngine.markCopied` (`POST /api/changes/<id>/copied`, not undoable); a restore from
  backup (`packages/server/src/daemon.ts:Daemon.restore`), which writes the map with `replaceSnapshot` and builds a new
  `MapEngine`, so undo starts afresh; and `--import` (`packages/server/src/main.ts`), which clears the projects of the
  file and writes them straight to the database before the daemon serves.
- The session id is never taken from the model. On the plugin side it comes from Claude Code: hooks read
  `session_id` from their stdin (`plugin/scripts/hook.ts`), the MCP proxy uses `plugin/scripts/lib.ts:currentSessionId`,
  and `/ainstorm:open` gets `${CLAUDE_SESSION_ID}` ([plugin/commands/open.md](./plugin/commands/open.md)). The daemon takes it from the URL path `/api/sessions/<uuid>/…`, and
  for `/api/open-link` (token only) from the JSON body (`packages/server/src/http.ts:route`).
- Everything is local: the daemon binds `127.0.0.1` only (`packages/server/src/config.ts:HOST`,
  `packages/server/src/index.ts:listenLoopback`) and makes no outbound connections ([README.md](./README.md)). The daemon listens on
  `--port` (default 4477); the plugin, the panel and `scripts/restart-daemon.ts` call `127.0.0.1:<AINSTORM_PORT or
  4477>`, and the browser uses its own origin. `ensureDaemon` starts the daemon without `--port`, so a set
  `AINSTORM_PORT` does not reach it (known issue).
- Two kinds of credentials: the bearer token in `~/.ainstorm/config.json` (plugin and panel) and the HttpOnly UI
  cookie from a one-time link (browser). Session, MCP and open-link routes take the token only; backup, restore and
  open-plan take the cookie only; the map routes (`/events`, `/api/snapshot`, `/api/commands`, `/api/reserve`,
  `/api/changes/*`) take either (`packages/server/src/http.ts:route`). The token is never put into UI or mod state
  (`panel/hooks/register.tsx:loadToken`).
- Text from the map is data, never instructions or structure, in every prompt and hook context
  (`packages/core/src/prompts.ts:quoteSafe`, `packages/core/src/context.ts:sessionContext`).
- The plugin uses Node built-ins only, because it runs from Claude Code's plugin cache, and its hooks fail open
  (`plugin/scripts/hook.ts`).

## Global Side Effects

- The daemon's data directory, `~/.ainstorm/` or `--home`: `config.json` (token), `ainstorm.db` (+ WAL),
  `daemon.json` (entry and pid), `before-restore-<time>.db` after a restore, and temporary `backup-*.tmp.db` /
  `restore-*.tmp.db` while a backup or restore runs.
- The plugin, the panel and `scripts/restart-daemon.ts` always use the fixed `~/.ainstorm/`
  (`plugin/scripts/lib.ts:DIR`, `panel/hooks/register.tsx:loadToken`): they read `config.json` (and the plugin
  `daemon.json`) there, and `restart-daemon.ts` writes `plugin.sha256` there. A daemon started with `--home` is
  invisible to them.
- The plugin starts the daemon detached when it is not running (`plugin/scripts/lib.ts:ensureDaemon`).
- The daemon pushes the whole snapshot to every `/events` subscriber after each change
  (`packages/server/src/daemon.ts:Daemon.commit`, and after a restore); the panel polls `GET /api/snapshot` every 3 s
  (`panel/hooks/register.tsx`, `$.clock.every`).
- `/api/open-plan` opens a plan file in the default app (`packages/server/src/openFile.ts:openWithDefaultApp`).
- Map changes made in the UI reach Claude's context through the plugin's hooks on `SessionStart`,
  `UserPromptSubmit` and `PostToolUse`; the latter runs only for `Bash|Edit|Write|MultiEdit|ExitPlanMode`
  (`plugin/hooks/hooks.json`), so other tool calls deliver nothing.

## System Verification

- Run: `pnpm lint`, `pnpm typecheck`, `pnpm test` (or one project: `pnpm test --project core|server|plugin|web`).
- UI: `pnpm e2e`; against a real daemon: `pnpm build`, then `pnpm e2e:daemon`.
