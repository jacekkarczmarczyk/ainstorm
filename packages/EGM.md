# packages

## Overview

The three workspace packages under `packages/` (`pnpm-workspace.yaml` lists `packages/*` and also `plugin`, which
has its own contract in [../plugin/scripts/EGM.md](../plugin/scripts/EGM.md)). `core` holds the domain rules and is
shared by the other two; `server` is the daemon that owns the stored map; `web` is the browser UI served by the daemon.
The plugin is the daemon's second client: its hooks ([../plugin/scripts/hooks.ts](../plugin/scripts/hooks.ts)) call
`/api/sessions/<id>/…` and its MCP proxy ([../plugin/scripts/mcpServer.ts](../plugin/scripts/mcpServer.ts)) calls
`GET /api/mcp/tools` and `POST /api/sessions/<id>/tools/<name>`. Hook ops and MCP write tools end in
`Daemon.sessionOp` → `core`'s `applySessionOp`; this is the path of "changes from Claude sessions and hooks".

```
web ──HTTP + SSE (/events)──▶ server ──▶ SQLite (~/.ainstorm/ainstorm.db)
 │                            ▲ │
 │   plugin ──HTTP (/api)─────┘ │   (hooks, MCP proxy)
 └──────── @ainstorm/core ◀─────┘   (zod schemas, MapEngine, session ops, prompt text)
```

The database path comes from `server/src/config.ts:defaultPaths` (`~/.ainstorm`, or `--home` of
`server/src/main.ts`).

## Subdirectories & Boundaries

- core: [./core/src/EGM.md](./core/src/EGM.md) - `@ainstorm/core`, pure domain logic (zod only, no I/O): the map
  schema (`model.ts:MapSnapshot`), `engine.ts:MapEngine` for undoable UI changes, `sessionOps.ts:applySessionOp` for
  changes from Claude sessions and hooks, tree/filter/status views and prompt/context text builders.
- server: [./server/src/EGM.md](./server/src/EGM.md) - `@ainstorm/server`, the daemon: keeps a `MapEngine` in memory
  (`daemon.ts:Daemon`), writes every change through to SQLite (`store.ts:saveChange`), serves the HTTP API, the
  `/events` stream, the static UI and the MCP tools (`mcpTools.ts`, proxied by `plugin/scripts/mcpServer.ts`) on
  `127.0.0.1` only (`config.ts:HOST`); schema in `server/migrations/*.sql`. The static UI is the built
  `packages/web/dist` (`main.ts`, `staticDir`), served only if that directory exists; without it the daemon serves the
  API alone, so `pnpm build` (`vite build`) comes first. Its public API is `exports` `"."` → `src/index.ts`; the
  plugin depends on it as a devDependency only, for its tests (`plugin/test/plugin.test.ts` imports `Daemon`,
  `createHttpServer`, `openDatabase` and others from it).
- web: [./web/src/EGM.md](./web/src/EGM.md) - `@ainstorm/web`, Vue 3 + Pinia UI; reaches the daemon only through
  `api/types.ts:MapApi` (`main.ts` picks by `import.meta.env.PROD`: HTTP via `api/httpApi.ts:createHttpApi` in
  production, an in-memory `MapEngine` over a fixture via `api/fixtureApi.ts:createFixtureApi` in dev). Child
  contracts: [./web/src/api/EGM.md](./web/src/api/EGM.md), [./web/src/stores/EGM.md](./web/src/stores/EGM.md).

## Scripts & Tests

- Root [../package.json](../package.json): `typecheck` runs every package's own `typecheck` (`pnpm -r --parallel`),
  `lint` (eslint), `test` (vitest), `e2e` / `e2e:daemon` (Playwright), `daemon` (`node packages/server/src/main.ts`),
  `daemon:restart`, `build` (`pnpm -r run build`; only `web` has one) and `dev` (the `web` Vite dev server).
- One [../vitest.config.ts](../vitest.config.ts) at the root with the projects `core`, `server`, `plugin` (node) and
  `web` (jsdom, tests next to the code in `packages/web/src`).
- Playwright suites: `e2e/` against the Vite dev server with the fixture (`playwright.config.ts`) and `e2e-daemon/`
  against the built UI served by a real daemon in `.daemon-test/` (`playwright.daemon.config.ts`; `pnpm build` first).
