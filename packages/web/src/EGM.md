# web/src: ainstorm web UI app shell

## Overview

Vue 3 + Pinia + vue-router + vue-i18n single-page UI for the ainstorm task map. In production it is served by the
daemon (`packages/server`) and talks to it over HTTP and SSE (also in the `e2e-daemon/` suite); under the Vite dev
server and the `e2e/` suite (`main.ts:createApi`, `import.meta.env.PROD`) it runs on an in-memory fixture
([fixtures/map.json](./fixtures/map.json), dev data). The UI is desktop-only: there is no phone layout. Model,
commands and derived helpers come from `@ainstorm/core`.
This directory holds the shell: bootstrap, routes, root component, i18n and small pure UI helpers.

- [api/](./api/EGM.md) - `MapApi` interface, daemon HTTP/SSE client, in-memory fixture, injection key.
- [stores/](./stores/EGM.md) - Pinia stores: `map` (snapshot and derived data), `ui`, `dialog`, `taskSelection`,
  `toasts`.
- `components/`, `views/` - UI built on the stores, composables and api (no contract file). Views are the route
  targets in `router.ts`; `App.vue` hosts [AppSidebar](./components/AppSidebar.vue),
  [AppRail](./components/AppRail.vue), [AppHeader](./components/AppHeader.vue),
  [ToastHost](./components/ToastHost.vue), [ConfirmChangeDialog](./components/ConfirmChangeDialog.vue);
  `views/SessionLayout.vue` hosts [SessionStrip](./components/SessionStrip.vue),
  [FilterBar](./components/FilterBar.vue), [BulkActionBar](./components/BulkActionBar.vue),
  [DetailPanel](./components/DetailPanel.vue).
- `styles/` - CSS tokens and base styles, imported once in `main.ts`.

## Interface

- `main.ts:createApi` - `createHttpApi()` when `import.meta.env.PROD`, otherwise `api/fixtureApi.ts:createFixtureApi`
  over [fixtures/map.json](./fixtures/map.json) parsed with core `MapSnapshot.parse`, whose dev tools it puts on `window.ainstorm`
  (`ainstorm.run('PRJ-45')` / `ainstorm.stop(…)` in the browser console, see [api/](./api/EGM.md)); the app is created
  with `provide(MAP_API, api)`, Pinia, `router`, `i18n`, mounted on `#app`.
- `router.ts:router` (web history) and routes: `/` `home`, `/p/:projectKey` `project`, `/s/:sessionId` (layout
  `SessionLayout.vue`, empty child redirects to `tree`) with children `tree|board|focus|history` at
  `<view>/:taskId?`; any other path redirects to `/`.
- `router.ts:SESSION_VIEWS`, `router.ts:SessionView` - the four session view names.
- `App.vue` - root layout (an app shell: the window does not scroll, the sidebar, view and panel do):
  sidebar with the theme and settings pinned at its foot (docked; folded with
  `[` or its button to `AppRail`, a narrow rail with a show button and the settings, its column sliding between the
  two widths, remembered as `sidebarHidden`). There is no top bar: `AppHeader` shows only while the sidebar is not
  (start-up before `map.loaded`, and the blocked screen). Also the blocked screen (`auth`/`offline`), reconnecting
  banner, `RouterView`, toasts, confirm dialog.
- `components/AppSidebar.vue` - a link to the start page; a group of the sessions waiting on the user in all projects
  (`map.waitingSessions`); every project, opened or closed with its twist and remembered in
  `useStoredRef('sidebarProjects')` (the current one open by default), with up to `SESSIONS_SHOWN` (8) sessions and a
  "more" link to the project page. A session row shows its "You" count (`forYou`: open, not deferred tasks that need
  the user) or closed/total. Spinoffs sit indented under the session they came from when it is listed (`nested`,
  `spawnedFrom`); a spinoff that is not active and has all its tasks closed gets an Archive button
  (`useTaskActions.setSessionArchived`).
- `views/SessionLayout.vue` - a session's header (`SessionStrip`: name, start date, progress, Resume / Continue /
  Archive / Add task) and toolbar (`FilterBar` in the `tree` and `board` views only, then the views on the right; the
  Focus tab is disabled with `useSessionFocus().disabledReason` as its hint when the project focus is not in this
  session) stay in place over the scrolling view. The `tree` view gets `BulkActionBar` under it. The layout sets
  `ui.projectKey` from the session. The task panel slides in over the view's right side, under the toolbar, without
  narrowing the view; its left edge resizes it (`useResizable`, `stores/ui.ts` `detailWidth`, see
  [stores/](./stores/EGM.md)).
- `i18n/index.ts:i18n` (Composition API, `legacy: false`), `i18n/index.ts:LOCALES` (`['en-GB']`),
  `i18n/index.ts:Locale`; datetime formats `time`, `date`, `day`, `dateTime`. Messages: `i18n/en-GB.ts:enGB`, typed by
  `i18n/en-GB.ts:MessageSchema`.
- `ui/markdown.ts:renderMarkdown(text, repoUrl)` - sanitized HTML from task markdown, `#123` linked to the repo's
  issues.
- `ui/waiting.ts:describeWaiting(session, findTask)`, `ui/waiting.ts:waitingKind(task)`, types `WaitingKind`,
  `WaitingInfo`; `ui/waiting.ts:decisionCounts(task)` - `{ decided, total }` of what the user answers in a task (its
  questions, or the user's own decision task without questions), shown in `components/OwnerBadge.vue` and on the
  Decisions tab of `components/TaskDetail.vue`.
- `ui/run.ts:sessionBusy(session, taskId)` - the session is active or paused on another task, so a Run sent to it waits
  in its queue (▶+ instead of ▶ in `components/TaskRow.vue` and `components/TaskDetail.vue`, and the `runNext` prompt in
  `useTaskActions`). Next to Run, both have Run in new session (`useTaskActions.spinoff`).
- `ui/colors.ts:TYPE_HUE`, `ui/colors.ts:areaHue(name)` - chip hues.
- `env.d.ts` - Vite client types and the `*.vue` module declaration.

### composables/

- `useTaskActions.ts:useTaskActions` - the single place where user changes to tasks and sessions are sent (restoring
  a backup calls `MapApi` directly from `components/BackupSettings.vue`). Most go through its `perform()`:
  reserve a change id, build prompts, then per `ui.confirm` (`stores/ui.ts`) either the confirm dialog
  (`stores/dialog.ts`, see [stores/](./stores/EGM.md)), a warning toast to confirm, copying the prompt first
  (`copyNow`), or applying with a toast (Undo / Copy prompt / Always ask). Two changes that notify the session skip
  `perform()` and the confirm setting and are applied at once with an Undo toast: `setTaskSession` and
  `setCommitMessage(…, inDialog = true)`; so are three that are not sent to Claude: `setFocus`, `clearFocus`,
  `setSessionArchived`. A `copyNow` change is recorded only if the copy
  succeeds; a change applied without notify, with target sessions, is marked copied; an explicit empty `sessions`
  list (a move into an ended session) builds no prompt. `requestSession('run', …)` to a session busy with another task
  (`ui/run.ts:sessionBusy`) builds core's `runNext` prompt (`packages/core/src/prompts.ts`, "take it up after your
  current task", `session_queue`) with the `dialog.runNextTitle` title; the command recorded is the same
  `requestSession` `run`. `spinoff(task, from)` goes through `perform()` as action `run` with core's `spinOff` prompt,
  `copyNow` and `session: null`: it copies the command that starts a new Claude session and records `requestSpinoff`.
- `useSelection.ts:useSelection` - `session`, `taskId` and `view` from the route path; `selectTask`, `openSession`
  (without a task or filter it opens the session with the "Open" preset). `useSelection.ts:OPEN_TASKS`,
  `useSelection.ts:OPEN_TASKS_QUERY` - that preset as a filter and as a route query.
- `useScopedIndex.ts:useScopedIndex` - task index of the current session, the whole map outside sessions.
- `useSessionFocus.ts:useSessionFocus` - project focus task as seen from the current session.
- `useStoredRef.ts:useStoredRef` - `localStorage`-backed ref under the `ainstorm:` prefix, guarded and validated.
- `useWaitNotifications.ts:useWaitNotifications` - browser notification when a session starts waiting or switches to
  a different wait (compared by `waitKey`);
  `requestNotifications`, `waitKey`, `notificationsSupported`.
- `useClipboard.ts:useClipboard` - copy with a toast; `copyPreview`.
- `useResizable.ts:useResizable`,
  `useFormat.ts:useFormat`, `usePopover.ts:usePopover`, `useDraggable.ts:useDraggable` - presentation helpers.

## Invariants

- UI code reaches data only through `MapApi` (`api/inject.ts:useMapApi`) and the stores; the fixture is imported
  dynamically so it never ends up in the production bundle (`main.ts:createApi`).
- Path params identify things (project, session, view, task); the query holds only filtering and paging
  (`router.ts` routes comment). Session params are unique id prefixes (`stores/map.ts:sessionParam`).
- The details panel is shown only in a session view with an existing task selected, not while blocked, and only
  when not hidden (`stores/ui.ts` `panelHidden`; `App.vue:showPanel` for Esc, `SessionLayout.vue:panel` for the panel itself).
- When signed out (`map.connection === 'auth'`) or the first load failed, the map is replaced by the sign-in / offline
  screen instead of showing stale data (`App.vue:blocked`).
- The sidebar, like the map, is not shown while blocked or before the first load (`App.vue:showSidebar`).
- Esc closes the innermost layer: the confirm dialog, then the task panel; the panel stays when the key came from a field or a `[role="dialog"]`, `[role="menu"]` or
  `.dd-pop` is open (`App.vue:onKey`, `handledInPlace`).
- Task markdown is untrusted: `renderMarkdown` sanitizes with DOMPurify, forbids `img`, `picture`, `video`, `audio`,
  `source`, `style` (the UI makes no requests outside the daemon, see [docs/security.md](../../../docs/security.md)),
  and forces `target="_blank" rel="noopener noreferrer"` on links (`ui/markdown.ts`).
- Waits that already existed when the page loaded do not notify; notifications need `notifyWaiting` (`stores/ui.ts`) and granted
  permission (`composables/useWaitNotifications.ts:useWaitNotifications`).
- Every user-visible string goes through vue-i18n keys typed by `MessageSchema`; add new keys to `i18n/en-GB.ts`.
- UI changes can break selectors used by the Playwright suites in the repo's `e2e/` and `e2e-daemon/`.

## Side Effects

- `App.vue` sets `document.title` (session or project, plus the count of waiting sessions), toggles
  `data-theme` on `<html>`, and adds/removes a `window` `keydown` listener.
- `App.vue` `onMounted` calls `map.load()` (network in production) and waits for it and `router.isReady()`, then
  clamps `ui.detailWidth`. `App.vue` is also the only place
  that starts `useWaitNotifications()`.
- `composables/useWaitNotifications.ts` creates `Notification`s and navigates on click;
  `requestNotifications` asks for permission.
- `composables/useStoredRef.ts` reads and writes `localStorage`; `composables/useClipboard.ts` writes the clipboard.
- `main.ts` imports fonts and global CSS (`styles/tokens.css`, `styles/base.css`); outside production it sets the
  global `window.ainstorm` (the fixture's dev tools).

## Verification

- Run: `pnpm --filter @ainstorm/web run typecheck` (`vue-tsc -p tsconfig.json && tsc -p tsconfig.node.json`)
- Run: `pnpm test --project web` (vitest project `web` in the root `vitest.config.ts`, jsdom)
- Run: `pnpm lint` (root `eslint .`)
- Run: `pnpm e2e` (Playwright, `e2e/`, fixture UI) and, after `pnpm build`, `pnpm e2e:daemon`
  (`playwright.daemon.config.ts`, `e2e-daemon/`, the built UI on a real daemon)
