# packages

## Overview

The three workspace packages under `packages/` (`pnpm-workspace.yaml` lists `packages/*` and also `plugin`, which
has its own contract in [../plugin/scripts/EGM.md](../plugin/scripts/EGM.md)). `core` holds the domain rules and is
shared by the other two; `server` is the daemon that owns the stored map; `web` is the browser UI served by the daemon.

```
web ──HTTP + SSE (/events)──▶ server ──▶ SQLite (~/.ainstorm/ainstorm.db)
 │                              │
 └──────── @ainstorm/core ◀─────┘   (zod schemas, MapEngine, session ops, prompt text)
```

## Subdirectories & Boundaries

- core: [./core/src/EGM.md](./core/src/EGM.md) - `@ainstorm/core`, pure domain logic (zod only, no I/O): the map
  schema (`model.ts:MapSnapshot`), `engine.ts:MapEngine` for undoable UI changes, `sessionOps.ts:applySessionOp` for
  changes from Claude sessions and hooks, tree/filter/status views and prompt/context text builders.
- server: [./server/src/EGM.md](./server/src/EGM.md) - `@ainstorm/server`, the daemon: keeps a `MapEngine` in memory
  (`daemon.ts:Daemon`), writes every change through to SQLite (`store.ts:saveChange`), serves the HTTP API, the
  `/events` stream, the static UI and the MCP tools on `127.0.0.1` only (`config.ts:HOST`); schema in
  `server/migrations/*.sql`.
- web: [./web/src/EGM.md](./web/src/EGM.md) - `@ainstorm/web`, Vue 3 + Pinia UI; reaches the daemon only through
  `api/types.ts:MapApi` (HTTP in production, an in-memory `MapEngine` over a fixture in dev). Child contracts:
  [./web/src/api/EGM.md](./web/src/api/EGM.md), [./web/src/stores/EGM.md](./web/src/stores/EGM.md).
