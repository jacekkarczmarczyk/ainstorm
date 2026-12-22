# web/src/stores: Pinia stores

## Overview

Shared client state of the web UI, as setup-style Pinia stores. `map` holds the last snapshot received through the
[API layer](../api/EGM.md) and everything derived from it; it is the only store that talks to the API (components may
also call it directly via `../api/inject.ts:useMapApi`, e.g. `../components/BackupSettings.vue` and
`../components/TaskDetail.vue` for `openPlan`). `ui` holds view state and preferences (persisted in `localStorage` or
in the URL query), `dialog` the change waiting for confirmation, `taskSelection` the tasks ticked for a bulk action,
and `toasts` the notification queue. Changes to the map are orchestrated by `../composables/useTaskActions.ts`, which
combines `map`, `ui`, `dialog` and `toasts`; the one exception is restoring a backup (see Invariants).

## Interface

- `map.ts:useMapStore` (id `map`)
  - state: `snapshot`, `loaded`, `loadError` (`'auth' | 'offline' | null`), `connection` (`ConnectionState`)
  - `load()` - loads, then subscribes to live snapshots and connection state
  - derived from the snapshot (mostly core helpers): `index`, `facets`, `marks`, `queued`, `summaries`, `summaryById`,
    `waitingSessions`, `forUser`
  - lookups: `task(id)`, `session(id)`, `project(key)`, `eventsFor(taskId)` (newest first), `sessionIndex(sessionId)`,
    `sessionParam(sessionId)`, `resolveSession(value)`
  - API passthroughs: `reserveChangeId`, `execute(command, changeId?)`, `revert(changeId)`, `markCopied(changeId)`
- `ui.ts:useUiStore` (id `ui`)
  - persisted: `projectKey`, `theme`, `detailWidth`, `notifyAuto`, `notifyWaiting`, `showOutline`, `pluginDir`,
    `promptLanguage`, `confirm` (computed over stored overrides)
  - URL-backed: `filter` (computed from the route query), `patchFilter(patch)`, `resetFilter()`
  - in-memory: `collapsed`, `panelHidden`; `toggleCollapsed(id)`, `expand(ids)`,
    `setConfirm(action, value)`, `cycleTheme()`
  - exports: `ui.ts:Theme`, `ui.ts:DETAIL_WIDTH`, `ui.ts:SESSION_ACTIONS`, `ui.ts:SessionAction`,
    `ui.ts:ConfirmSettings`
- `dialog.ts:useDialogStore` (id `dialog`) - `current: PendingChange | null`, `open(change)`, `close()`; types
  `dialog.ts:PendingChange`, `dialog.ts:PreparedPrompt`.
- `taskSelection.ts:useTaskSelectionStore` (id `taskSelection`) - `ids` (in tick order), `has(id)`, `toggle(id)`,
  `clear()`; used by `../components/TaskRow.vue` (checkbox: `has`, `toggle`) and `../components/BulkActionBar.vue`.
- `toasts.ts:useToastStore` (id `toasts`) - `toasts`, `show(text, actions?, ttl = 9000, detail = null) => id`,
  `dismiss(id)`, `act(toast, action)`, `setPaused(id, paused)`; types `toasts.ts:Toast`, `toasts.ts:ToastAction`.

## Invariants

- Views never mutate the map snapshot; it changes only by replacement from `api.load()` or `api.subscribe`
  (`map.ts:useMapStore` doc and `load`). All writes go through `execute`/`revert`/`markCopied`, except restoring a
  backup: `../components/BackupSettings.vue:restore` calls `api.restore` directly, replacing the whole map outside the
  store and `useTaskActions`.
- `useMapStore` must be created where `MAP_API` is provided (it calls `../api/inject.ts:useMapApi`; `../main.ts`
  provides it with `provide(MAP_API, api)`).
- `load()` sets `loadError` to `'auth'` only for `NotAuthenticatedError`, otherwise `'offline'`, and subscribes only
  after a successful load (`map.ts:load`).
- Per-session task indexes are cached and the cache is dropped whenever `snapshot` changes (`map.ts:sessionIndexes`,
  `sessionIndex`).
- Session ids in URLs are the shortest unique prefix of at least 8 characters (`map.ts:sessionParam`);
  `resolveSession` accepts a full id or a prefix and returns `undefined` unless exactly one session matches.
- `waitingSessions` holds sessions with `status === 'waiting'` that are not archived (`map.ts:waitingSessions`).
- `load()` has no guard: a second call subscribes again (`map.ts:load`).
- Selection (session, task) lives in the URL, not in a store (read from the route by
  `../composables/useSelection.ts:useSelection`); the filter lives in the route query under core's
  `FILTER_QUERY_KEYS` (`@ainstorm/core` `filter.ts:FILTER_QUERY_KEYS`), and `setFilter` keeps other query keys
  (`ui.ts:useUiStore` doc, `setFilter`).
- Stored confirm settings from older versions are merged over `DEFAULT_CONFIRM`, so missing actions get the default
  (but one non-boolean stored value makes the whole stored object fall back to `DEFAULT_CONFIRM`);
  `commit`, `create` and `edit` default to no dialog (`ui.ts:DEFAULT_CONFIRM`, `confirm`).
- A new `SessionAction` must be added to `ui.ts:SESSION_ACTIONS` (it drives `ConfirmSettings`, `DEFAULT_CONFIRM` and
  the confirm list in `../components/SettingsMenu.vue`), and needs a `settings.actions.<action>` i18n key; the key is
  built at runtime, so the type check does not catch a missing one.
- `taskSelection` is not persisted and keeps tick order (Run uses it). It is cleared by
  `../components/BulkActionBar.vue`: after `runMany` and `transferMany` once the change is applied (not when it is
  cancelled or fails: `onDone` is called by `../composables/useTaskActions.ts:perform`'s `commit` only after a
  successful `run`), by its clear button, and on session change
  (`watch(() => props.session.id, …)`, not immediate). The bar is mounted only in the tree view
  (`../views/SessionLayout.vue`), so switching sessions from another view keeps the old ticks (known issue).
- At most `MAX_VISIBLE` (3) toasts are kept, oldest dropped; a paused toast does not count down; an action dismisses
  its toast unless `keepOpen` (`toasts.ts:show`, `tick`, `act`).

## Side Effects

- `map.ts:load` calls the API (`load`, `subscribe`, and `onConnection` when the implementation has it; without it
  `connection` stays `'live'`), keeping a live subscription for the page's life.
- `ui.ts` persisted fields write to `localStorage` under the `ainstorm:` prefix via `../composables/useStoredRef.ts`.
- `ui.ts:setFilter` calls `router.replace` on the app router (`../router.ts:router`), changing the URL query.
- `toasts.ts:show` starts a 100 ms `setInterval` (`TICK_MS`) that is cleared when no toasts remain (`toasts.ts:tick`).

## Verification

- Run: `pnpm --filter @ainstorm/web run typecheck` and `pnpm e2e`. The stores have no unit tests: no test in the `web`
  vitest project creates or exercises a store.
