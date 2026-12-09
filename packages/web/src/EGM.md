# web/src: ainstorm web UI app shell

## Overview

Vue 3 + Pinia + vue-router + vue-i18n single-page UI for the ainstorm task map. In production it is served by the
daemon (`packages/server`) and talks to it over HTTP and SSE (also in the `e2e-daemon/` suite); under the Vite dev
server and the `e2e/` suite (`main.ts:createApi`, `import.meta.env.PROD`) it runs on an in-memory fixture (`fixtures/map.json`, dev data). Model, commands and derived helpers come from `@ainstorm/core`.
This directory holds the shell: bootstrap, routes, root component, i18n and small pure UI helpers.

- [api/](./api/EGM.md) - `MapApi` interface, daemon HTTP/SSE client, in-memory fixture, injection key.
- [stores/](./stores/EGM.md) - Pinia stores: `map` (snapshot and derived data), `ui`, `dialog`, `taskSelection`,
  `toasts`.
- `components/`, `views/` - UI built on the stores, composables and api (no contract file). Views are the route
  targets in `router.ts`; `App.vue` hosts `AppSidebar`, `AppRail`, `AppHeader`, `DetailPanel` (mobile sheet),
  `BottomNav`, `ToastHost`, `ConfirmChangeDialog`; `SessionLayout.vue` hosts the desktop `DetailPanel`.
- `styles/` - CSS tokens and base styles, imported once in `main.ts`.

## Interface

- `main.ts:createApi` - `createHttpApi()` when `import.meta.env.PROD`, otherwise `createFixtureApi` over
  `fixtures/map.json` parsed with core `MapSnapshot.parse`, whose dev tools it puts on `window.ainstorm`
  (`ainstorm.run('PRJ-45')` / `ainstorm.stop(…)` in the browser console, see [api/](./api/EGM.md)); the app is created
  with `provide(MAP_API, api)`, Pinia, `router`, `i18n`, mounted on `#app`.
- `router.ts:router` (web history) and routes: `/` `home`, `/p/:projectKey` `project`, `/s/:sessionId` (layout
  `SessionLayout.vue`, empty child redirects to `tree`) with children `tree|board|focus|history` at
  `<view>/:taskId?`; any other path redirects to `/`.
- `router.ts:SESSION_VIEWS`, `router.ts:SessionView` - the four session view names.
- `App.vue` - root layout (an app shell: the window does not scroll on desktop, the sidebar, view and panel do):
  sidebar of projects and sessions with the theme and settings pinned at its foot (docked on desktop; folded with
  `[` or its button to `AppRail`, a narrow rail with a show button and the settings, its column sliding between the
  two widths, remembered as `sidebarHidden`; a drawer opened from `AppHeader` on mobile). There is no top bar on
  desktop: `AppHeader` shows only on mobile and on the blocked screen. Also the blocked screen (`auth`/`offline`),
  reconnecting banner, `RouterView`, the mobile task sheet, mobile bottom nav, toasts, confirm dialog.
- `views/SessionLayout.vue` - a session's header (`SessionStrip`: name, start date, progress, Resume / Continue /
  Archive / Add task) and toolbar (filters, then the views on the right) stay in place over the scrolling view. On
  desktop the task panel slides in over the view's right side, under the toolbar, without narrowing the view; its
  left edge resizes it (`useResizable`, `ui.detailWidth`).
- `i18n/index.ts:i18n` (Composition API, `legacy: false`), `i18n/index.ts:LOCALES` (`['en-GB']`),
  `i18n/index.ts:Locale`; datetime formats `time`, `date`, `day`, `dateTime`. Messages: `i18n/en-GB.ts:enGB`, typed by
  `i18n/en-GB.ts:MessageSchema`.
- `ui/markdown.ts:renderMarkdown(text, repoUrl)` - sanitized HTML from task markdown, `#123` linked to the repo's
  issues.
- `ui/waiting.ts:describeWaiting(session, findTask)`, `ui/waiting.ts:waitingKind(task)`, types `WaitingKind`,
  `WaitingInfo`.
- `ui/run.ts:sessionBusy(session, taskId)` - the session is active or paused on another task, so a Run sent to it waits
  in its queue (▶+ instead of ▶ in `components/TaskRow.vue` and `components/TaskDetail.vue`, and the `runNext` prompt in
  `useTaskActions`).
- `ui/colors.ts:TYPE_HUE`, `ui/colors.ts:areaHue(name)` - chip hues.
- `env.d.ts` - Vite client types and the `*.vue` module declaration.

### composables/

- `useTaskActions.ts:useTaskActions` - the single place where user changes to tasks and sessions are sent (restoring
  a backup calls `MapApi` directly from `components/BackupSettings.vue`). Most go through its `perform()`:
  reserve a change id, build prompts, then per `ui.confirm` either the confirm dialog, a warning toast to confirm,
  copying the prompt first (`copyNow`), or applying with a toast (Undo / Copy prompt / Always ask). Two changes that
  notify the session skip `perform()` and the confirm setting and are applied at once with an Undo toast:
  `setTaskSession` and `setCommitMessage(…, inDialog = true)`. A `copyNow` change is recorded only if the copy
  succeeds; a change applied without notify, with target sessions, is marked copied; an explicit empty `sessions`
  list (a move into an ended session) builds no prompt. `requestSession('run', …)` to a session busy with another task
  (`ui/run.ts:sessionBusy`) builds core's `runNext` prompt ("take it up after your current task", `session_queue`)
  with the `dialog.runNextTitle` title; the command recorded is the same `requestSession` `run`.
- `useSelection.ts:useSelection` - current session, task and view from the route path; `selectTask`, `openSession`.
- `useScopedIndex.ts:useScopedIndex` - task index of the current session, the whole map outside sessions.
- `useSessionFocus.ts:useSessionFocus` - project focus task as seen from the current session.
- `useStoredRef.ts:useStoredRef` - `localStorage`-backed ref under the `ainstorm:` prefix, guarded and validated.
- `useWaitNotifications.ts:useWaitNotifications` - browser notification when a session starts waiting or switches to
  a different wait (compared by `waitKey`);
  `requestNotifications`, `waitKey`.
- `useClipboard.ts:useClipboard` - copy with a toast; `copyPreview`.
- `useMediaQuery.ts:useIsMobile` (`MOBILE_QUERY` `(max-width: 760px)`), `useResizable.ts:useResizable`,
  `useFormat.ts:useFormat`, `usePopover.ts:usePopover`, `useDraggable.ts:useDraggable` - presentation helpers.

## Invariants

- UI code reaches data only through `MapApi` (`api/inject.ts:useMapApi`) and the stores; the fixture is imported
  dynamically so it never ends up in the production bundle (`main.ts:createApi`).
- Path params identify things (project, session, view, task); the query holds only filtering and paging
  (`router.ts` routes comment). Session params are unique id prefixes (`stores/map.ts:sessionParam`).
- The details panel is shown only in a session view with an existing task selected, not while blocked, and on desktop
  only when not hidden (`App.vue:showPanel` for the mobile sheet and Esc, `SessionLayout.vue:panel` for the desktop
  panel).
- When signed out (`map.connection === 'auth'`) or the first load failed, the map is replaced by the sign-in / offline
  screen instead of showing stale data (`App.vue:blocked`).
- The sidebar, like the map, is not shown while blocked (`App.vue:showSidebar`).
- Esc closes the innermost layer: the confirm dialog, then the mobile navigation drawer (not while a dialog opened from
  it, the settings, is open: that closes itself and the drawer), then the mobile sheet, then the desktop task panel; the panel stays when the key came from a field or a `[role="dialog"]`, `[role="menu"]` or
  `.dd-pop` is open (`App.vue:onKey`, `handledInPlace`).
- Task markdown is untrusted: `renderMarkdown` sanitizes with DOMPurify, forbids `img`, `picture`, `video`, `audio`,
  `source`, `style` (the UI makes no requests outside the daemon, see [docs/security.md](../../../docs/security.md)),
  and forces `target="_blank" rel="noopener noreferrer"` on links (`ui/markdown.ts`).
- Waits that already existed when the page loaded do not notify; notifications need `ui.notifyWaiting` and granted
  permission (`composables/useWaitNotifications.ts:useWaitNotifications`).
- Every user-visible string goes through vue-i18n keys typed by `MessageSchema`; add new keys to `i18n/en-GB.ts`.
- UI changes can break selectors used by the Playwright suites in the repo's `e2e/` and `e2e-daemon/`.

## Side Effects

- `App.vue` sets `document.title` (session or project, plus the count of waiting sessions), toggles
  `data-theme` on `<html>`, and adds/removes a `window` `keydown` listener.
- `App.vue` `onMounted` calls `map.load()` (network in production) and waits for it and `router.isReady()`, then
  clamps `ui.detailWidth` and on mobile opens the sheet when the URL names a task. `App.vue` is also the only place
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
