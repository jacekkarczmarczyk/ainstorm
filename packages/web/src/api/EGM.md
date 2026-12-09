# web/src/api: Map API layer

## Overview

The only boundary between the web UI and the map's data. `MapApi` is one interface with two implementations:
`createHttpApi` talks to the daemon (`packages/server/src/http.ts`) over same-origin HTTP plus an SSE stream, and
`createFixtureApi` runs the same rules in memory over `MapEngine` from `@ainstorm/core` (dev server and the `e2e/`
suite). The app picks one in `../main.ts:createApi` by `import.meta.env.PROD` and provides it through Vue
`provide`/`inject`. `fixtureApi.ts` and the fixture (built from real sessions) are imported there only dynamically, so
they never reach the production bundle; never import them statically from production code. Besides that picker, the
only place outside `api/` that depends on the HTTP implementation is `../stores/map.ts`, which imports
`NotAuthenticatedError` to tell a signed-out UI from an offline daemon. Command and snapshot schemas live in core (`packages/core/src/engine.ts:UserCommand`,
`packages/core/src/model.ts:MapSnapshot`), not here.

## Interface

- `types.ts:MapApi` - `load()`, `reserveChangeId()`, `execute(command, changeId?)`, `revert(changeId)`,
  `markCopied(changeId)`, `subscribe(listener) => unsubscribe`; optional, daemon-only: `onConnection(listener)`,
  `backup(password)`, `restore(file, password)`, `openPlan(taskId)`.
- `types.ts:Command` - alias of core `UserCommand`; `types.ts:CommandResult` - `{ changeId: number | null }` (null for
  commands not delivered to sessions).
- `types.ts:ConnectionState` - `'live' | 'reconnecting' | 'auth'`.
- `httpApi.ts:createHttpApi()` - `MapApi` over the daemon; `httpApi.ts:NotAuthenticatedError` - thrown on HTTP 401.
- `fixtureApi.ts:createFixtureApi(initial, now?)` - in-memory `MapApi` over `MapEngine`, plus `dev`
  (`fixtureApi.ts:FixtureDevTools`): `run(taskId)` and `stop(taskId)` play what the task's session would report (core
  `applySessionOp` `active` + `setRunning`, or `stop`), so a running task can be seen without a session. `../main.ts`
  puts `dev` on `window.ainstorm` in dev mode.
- `inject.ts:MAP_API` - `InjectionKey<MapApi>`; `inject.ts:useMapApi()` - injects it, throws
  `'MapApi is not provided'` when missing.

## Invariants

- Both implementations satisfy the same `types.ts:MapApi`; UI code must not branch on which one is active (the
  `NotAuthenticatedError` check in `../stores/map.ts:load` is the one exception). Features
  that exist only on the daemon are optional members (`onConnection?`, `backup?`, `restore?`, `openPlan?`), so callers
  must check for them (`../stores/map.ts:load` uses `api.onConnection?.(...)`).
- Every snapshot leaving the HTTP client is validated with core `MapSnapshot.parse` (`httpApi.ts:createHttpApi` `load`
  and the `snapshot` SSE handler).
- The fixture never hands out its engine state by reference: `load` and every emit pass a `structuredClone`
  (`fixtureApi.ts:createFixtureApi` `emit`, `load`).
- `reserveChangeId()` comes before `execute(command, changeId)` when a prompt must carry the change id before the change
  exists (`types.ts:MapApi.reserveChangeId` doc).
- Once the state is `'auth'` (any 401), the SSE `error` handler returns early (no `'reconnecting'`, no `recover`), and
  `recover` schedules no retry after a 401 probe; only a new sign-in link brings the UI back
  (`httpApi.ts:createHttpApi` `connect`, `recover`).
- Non-401 HTTP errors throw `Error` with the daemon's `error` field or `HTTP <status>` (`httpApi.ts:checked`); a
  network failure (rejected `fetch`) passes through unwrapped. The map store's `load()` treats every error except
  `NotAuthenticatedError` as offline; its other methods pass errors back to the caller.
- The SSE connection exists only while at least one subscriber exists: the first `subscribe` connects, removing the last
  closes it, and a scheduled retry reconnects only if listeners remain (`httpApi.ts:createHttpApi` `subscribe`,
  `recover`).

## Side Effects

- HTTP, all `credentials: 'same-origin'` (through `httpApi.ts:call`, except `backup`, `restore` and the `recover`
  probe, which call `fetch` directly): `GET /api/snapshot`, `POST /api/reserve`,
  `POST /api/commands` (`{ command, changeId }`), `POST /api/changes/:id/revert`, `POST /api/changes/:id/copied`,
  `POST /api/open-plan` (`{ taskId }`), `POST /api/backup` (`{ password }`, returns a file, name from
  `Content-Disposition`, default `ainstorm.ainbak`), `POST /api/restore` (octet-stream body, password as base64 of UTF-8
  in header `X-Ainstorm-Password`).
- `EventSource('/events')` listening for `snapshot` events; on a closed stream, probes `/api/snapshot` and retries after
  `RETRY_MS` (3000 ms) via `setTimeout` (`httpApi.ts:connect`, `recover`).
- Connection state changes are pushed to `onConnection` listeners only when the state actually changes
  (`httpApi.ts:setState`).
- The fixture mutates only its in-memory `MapEngine`; no network or storage (`fixtureApi.ts:createFixtureApi`). In dev
  mode `../main.ts` sets the global `window.ainstorm` (the fixture's `dev` tools); production builds never load the
  fixture.

## Verification

- Run: `pnpm test --project web` (vitest project `web` in the root `vitest.config.ts`; `fixtureApi.test.ts` lives here)
- Run: `pnpm --filter @ainstorm/web run typecheck`
