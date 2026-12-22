# panel: ain-panel (WIP Claude Code side pane)

## Overview

`ain-panel` is a Claude Code mod: a hooks module, not command hooks. It shows the ainstorm tasks of the current session in a side pane, so the map can be used without the browser. The pane can tick tasks, add tasks, filter, search, preview a task, answer questions, and switch sessions with `/resume`.

It is WIP and separate from the `ainstorm` plugin. It is planned to be merged into the plugin ([`../plugin/scripts/EGM.md`](../plugin/scripts/EGM.md)) once it is known whether one `hooks.json` can hold both command hooks and `modules` (see [`./README-wip.md`](./README-wip.md), the human-maintained description, test instructions and open points).

It is listed as `ain-panel` (source `./panel`) in the repository's [`.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json). UI strings are Polish.

## Interface

- [`.claude-plugin/plugin.json`](./.claude-plugin/plugin.json): plugin `ain-panel` 0.1.0, `"types": "./types/index.d.ts"`.
- [`hooks/hooks.json`](./hooks/hooks.json): `{ "modules": ["./register.tsx"] }`, which loads the module into the engine.
- [`hooks/register.tsx`](./hooks/register.tsx)`:register` (`Register`) handles four events:
  - `session.start`: registers the command `ain-panel`, starts `refresh`, starts one 3 s poll (`$.clock.every(3000, …)`) and opens pane `ain-list`.
  - `command.run { command: 'ain-panel' }`: refreshes, opens `ain-list` and returns `{ text: 'Panel ainstorm otwarty.' }`.
  - `ui.render { component: 'Pane', requestId: 'ain-list' }`: draws the list pane (header, session picker, "Claude pracuje nad", "Czeka na Ciebie", search `Input`, filter `Select`, task tree, add-task `Input`). Its rules:
    - Header: `projectKey`, a `▾`/`▴` button with `sessionTitle` (or "Ta sesja") that toggles the picker, and `⚠ <error>`. `View.projectName` is computed but not shown.
    - Session picker: each session shows its title, its Polish status (`SESSION_LABEL`, empty for `ended`) and `▶ <runningTaskId>` (`sessionInfo`). Every session but `ended` ones is dimmed. The current one is dim text with "(aktywna)".
    - "Claude pracuje nad": only the current session's `runningTaskId`; a click opens the preview. A running task whose `sessionIds` lack this session is not in `view.tasks`, so its row has no title and its preview shows "Brak zadania.".
    - "Czeka na Ciebie": tasks not closed and not `deferred` with `owner === 'me'` or open questions. Only the first 3 are listed; the heading gives the total.
    - Search: case-insensitive substring match on `` `${id} ${title}` ``.
    - Filter (`FILTERS`, each label with its count): `open` (not done or dropped), `working` (`in_progress`), `queue` (`todo` with owner `claude`), `mine` (owner `me`, not closed), `done` (done or dropped), `all`. An unknown value falls back to `open`.
    - Tree: a task whose parent is not in `view.tasks` goes to the top level. At most `max(3, viewport rows − 16)` rows are shown (30 rows assumed when the viewport is unknown); the rest is cut to "… i N więcej".
    - With `view === null`: the `NOT_A_PROJECT` error as is, any other error as `ainstorm niedostępny: …`, else "Wczytuję mapę…", plus a retry button.
  - `ui.render { component: 'Pane', requestId: 'ain-task' }`: draws the task preview (status, description, defer reason, open questions with answer buttons, criteria, commits, done/reopen, close).
- `hooks/register.tsx` state atoms, all under plugin `ain-panel`: `view` (shape `view-4`), `error`, `filter` (default `'open'`), `query`, `selected`, `picking`.
- Internal functions in `hooks/register.tsx`:
  - `api`: authenticated fetch to the daemon. On an HTTP error it throws the response's `error` field, else `HTTP <status>`; with no token it throws `brak tokenu w ~/.ainstorm/config.json`.
  - `refresh`: reads the snapshot and builds the `View`.
  - `command`: posts a command, shows a toast on failure, then refreshes.
  - `toggle`, `addTask`, `answer`: task actions.
  - `openTask`: sets `selected` and opens pane `ain-task` (`title: id`, `focus: true`, `closeOnEscape: true`).
  - `setQuery`, `setFilter`, `togglePicking`: set the UI atoms; `closeTask` closes `ain-task`.
  - `switchTo`: runs `/resume <id>`.
  - `projectOf` and `norm`: find the project for a folder.
  - Helpers: `isClosed` (done or dropped), `message` (error text), `sessionInfo` (picker label).
- Commands sent to [`POST /api/commands`](../packages/server/src/http.ts) as `{ command }`, in the shape of `UserCommand` ([`packages/core/src/engine.ts`](../packages/core/src/engine.ts)):
  - `setStatus { taskId, to: 'todo' | 'done', notify: true }` (`toggle`): a closed task (done or dropped) goes to `todo`, any other to `done`.
  - `createTask { taskId: nextId, projectKey, sessionId, parentId: null, owner: 'claude', run: false, notify: true, … }` (`addTask`).
  - `answerQuestion { taskId, questionId, answer }` (`answer`).
- [`types/index.d.ts`](./types/index.d.ts) exports `Status`, `Item`, `SessionStatus`, `SessionRow`, `View` and `Filter`. It also augments `claude-code`'s `PluginState['ain-panel']` with the atom types.

## Invariants

- **The token never goes into engine state.** It is held in the module variable `token` (`register.tsx:loadToken`) and never put in an atom or `$.state`.
- **A held token is never re-read**, not even after a 401: `loadToken` runs only while `token` is `null`, and leaves it `null` when `config.json` cannot be read, does not parse or has no `token`. A new daemon token needs a module reload. The port and home folder are read in `loadToken` too, so only while no token is held.
- **No imports from the monorepo.** The module imports only `claude-code` and `../types`, so these are hand-made copies of `packages/core` code and types that must be kept in step with it:
  - `register.tsx:norm` and `projectOf` copy [`packages/core/src/paths.ts`](../packages/core/src/paths.ts) (`normalizePath`, `isInside`, `matchProject`). The copy is not exact: `norm` always applies the Windows rules (drive letters, lowercase), even on macOS or Linux where the daemon compares case-sensitively, and it skips `~` expansion when `home` is empty.
  - `register.tsx:Raw` restates the fields it reads of `MapSnapshot`, `Project`, `Task`, `Question`, `Commit` and `Session` from [`packages/core/src/model.ts`](../packages/core/src/model.ts) (for example `sessionIds`, `deferReason.summary`, `commits[].state`, `questions[].answer`/`dismissed`, `runningTaskId`, `startedAt`).
  - `types/index.d.ts:Status` and `SessionStatus` copy `TASK_STATUSES` and `SESSION_STATUSES` (`model.ts`); `register.tsx:isClosed` copies `model.ts:isClosed`. A new status also needs an entry in `GLYPH`, `LABEL`, `COLOR` and `SESSION_LABEL`.
  - The command objects in `toggle`, `addTask` and `answer` copy the `setStatus`, `createTask` and `answerQuestion` variants of `UserCommand` ([`packages/core/src/engine.ts`](../packages/core/src/engine.ts)).
- **Ids are read on every refresh.** `refresh` reads `$.session.id()` and `$.session.root()` each time, because `/resume` switches the conversation under the same loaded module.
- **One poll per loaded module.** The `polling` flag in `session.start` keeps a second timer from starting when `session.start` fires again for a resumed conversation.
- **Which project is shown.** It is the session's own project, else the longest-prefix match of the session root among the projects' `paths` (`projectOf`). No other project stands in: a folder outside the map gets `view = null` and the error `` `${NOT_A_PROJECT} (${root})` ``, recognised with `startsWith`.
- **Which tasks are shown.** Only tasks of that project with `archivedAt === null` whose `sessionIds` include the current session (`refresh`).
  - Only unanswered, undismissed questions and only `state === 'live'` commits are kept. A commit keeps a 7-character `sha` and the first line of its `message`; `deferReason` is flattened to its `summary`.
  - The session list holds up to 15 non-archived sessions of the project, newest first.
- **Task ids.** `nextId` is `<projectKey>-<max numeric suffix + 1>`, computed over all of the project's tasks, archived ones included.
- **Every change to a task is a real map command** through `POST /api/commands`. The pane never edits its own copy of the map. After each command it re-reads the snapshot (`command` calls `refresh`). Only the pane's own UI atoms (`query`, `filter`, `selected`, `picking`) change locally.
- **A session not in the map** gets the header and session list of the project its folder belongs to and a warning, but normally no tasks, because only tasks whose `sessionIds` include its id are shown (`refresh`). A task added there is sent with `sessionId: null`, gets no session and never appears in the pane (`addTask`).
- **On a failed refresh** (network, HTTP error, no token) `view` keeps its last value and only `error` is set, so the pane shows the old data with a warning.
- **The current session is not clickable in the picker.** It is rendered as dim text marked "(aktywna)", because no surface has a disabled `Button`.
- **Surface limits.** The list pane needs `Input` and `Select`, which the mobile surface does not draw. Only questions with `options` can be answered; there is no free-text answer input.
- **Changing types.** Changing the shape of `View` should come with a new `shape` key on the `view` atom (currently `view-4`), together with `types/index.d.ts`.

## Side Effects

- **Network.** `$.http.fetch` to `http://127.0.0.1:<AINSTORM_PORT or 4477>` with `Authorization: Bearer <token>` (`register.tsx:api`), served by the daemon's [`packages/server/src/http.ts`](../packages/server/src/http.ts) (see [`../packages/server/src/EGM.md`](../packages/server/src/EGM.md)):
  - `GET /api/snapshot` every 3 s, after each action, on `session.start`, on `/ain-panel` and from the retry button. It returns the whole snapshot (open point in README-wip).
  - `POST /api/commands`.
- **Disk read.** `<USERPROFILE or HOME>/.ainstorm/config.json` through `$.fs.read`, whenever `api` is called with no token held, for example after a module load or after a failed read (`loadToken`). It also reads the env variables `USERPROFILE`, `HOME` and `AINSTORM_PORT`.
- **Engine effects:**
  - `$.command.register` (`/ain-panel`).
  - `$.ui.open` for panes `ain-list` and `ain-task`; `$.ui.close` only for `ain-task`.
  - `$.ui.toast` on a failed command or `/resume`.
  - `$.command.run({ command: 'resume', args: id })` switches the conversation in place. A session still open in another terminal is not refused (README-wip).
- **Map changes in the daemon.** Task status, new tasks and answers. The daemon delivers them to the sessions like changes made in the web UI.

## Verification

- `claude plugin validate panel`
- Type-check with a tsconfig that includes the engine's `claude-code.d.ts`. The engine puts it in `panel/.claude-plugin/types/` once it has loaded the mod (README-wip). `panel/` is not a pnpm workspace package and has no tests.
- Manual check: `claude --plugin-dir <repo>/panel`, then `/ain-panel`. The pane opens by itself in a terminal of 144 columns or more.
