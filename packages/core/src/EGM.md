# @ainstorm/core

## Overview

Domain logic of the ainstorm task map, shared by the daemon (`packages/server`) and the web UI (`packages/web`).
It is pure TypeScript with `zod` as its only dependency (`package.json` `"description": "... no I/O."`):
no `node:` imports, no network, no disk. Consumers import everything through `index.ts`, which re-exports every
module (`"exports": { ".": "./src/index.ts" }`).

Layers, bottom up:

- **Data shape**: zod schemas and the types inferred from them (`model.ts`).
- **Read-only views**: tree index, filters, status checks, session summaries, focus, history (`tree.ts`,
  `filter.ts`, `status.ts`, `sessions.ts`, `focus.ts`, `history.ts`, `text.ts`, `paths.ts`, `github.ts`,
  `commitMessage.ts`).
- **Writes**: `MapEngine` (changes the user makes in the UI, undoable) in `engine.ts`, and `applySessionOp`
  (changes a Claude session makes through MCP tools and hooks) in `sessionOps.ts`. One session op, `spinoff`, goes
  through `MapEngine.execute` as actor `claude` and is undoable like a UI change.
- **Text for Claude**: prompts copied from the UI (`prompts.ts`, `promptLanguages.ts`) and the context a hook
  injects (`context.ts`).

## Interface

- `index.ts`: barrel; re-exports all modules below except `promptLanguages.ts`, of which `prompts.ts` re-exports
  only `PROMPT_LANGUAGES`, `PROMPT_PHRASES`, `isPromptLanguage` and `PromptLanguage` (not `PromptPhrases`).
- `model.ts`: schemas and types `Task`, `Session`, `Project`, `MapEvent`, `MapSnapshot`, `Question`, `Answer`,
  `Commit`, `Criterion`, `Decision`, `DeferReason`, `Waiting`, `Delivery`, id schemas `TaskId`, `ProjectKey`,
  `SessionId`; enums with const lists `TASK_STATUSES`/`TaskStatus`, `TASK_TYPES`/`TaskType`, `TASK_TYPES_BY_NAME`,
  `Owner`, `Ask`, `COMMIT_STATES`/`CommitState`, `SESSION_STATUSES`/`SessionStatus`, `EVENT_TYPES`/`EventType`,
  `Actor`, `DELIVERY_STATES`/`DeliveryState`; predicates `isClosed`, `canRun`.
- `tree.ts`: `buildTaskIndex` → `TaskIndex` (`byId`, `children`, `roots`), `pathTo`, `outlinePosition`,
  `descendants`, `progress`/`Progress`, `inherited`/`Inherited`, `effectiveAreas`, `wouldCreateParentCycle`,
  `possibleParents`, `wouldCreateDepCycle`.
- `status.ts`: `unusualTransition`/`UnusualReason`, `needsUser`, `openDeps`, `openQuestions`.
- `text.ts`: `normalizeText`, `matchesQuery`, `shortId`, `defaultSessionTitle`.
- `filter.ts`: `TaskFilter`, `EMPTY_FILTER`, `Rule`/`RuleSet`, `FACETS`/`Facet`, `nextOwner`, `cycleRule`,
  `QUICK_FILTERS`/`QuickFilter`, `isQuickFilterOn`, `toggleQuickFilter`, `filterToQuery`/`FilterQuery`, `filterFromQuery`,
  `FILTER_QUERY_KEYS`, `isFilterActive`, `matchRuleSet`, `facetValues`/`FacetValues`, `taskMatches`, `facetCounts`,
  `treeRows`/`TreeRow`/`TreeRowsOptions`.
- `sessions.ts`: `isSessionOpen`, `pendingTransferText`, `isPendingTransfer`, `transferText`, `isTransfer`,
  `pendingSpinoffText`, `isSpinoffRequest`, `transferTask`, `sessionStatusKey`, `projectStats`, `lastActivityAt`,
  `summarizeSession`/`SessionSummary`, `listSessions`/`SessionListOptions`/`SessionSort`, `runMarks`/`RunMark`,
  `isWorking`, `queuedRuns`/`QueuedRun`, `sessionTasks`, `sessionHighlights`/`SessionHighlights`, `currentSessionId`,
  `continuedIn`, `taskSession`, `targetSessions`.
- `focus.ts`: `focusView` → `FocusView` (`FocusLevel`, `Blocker`).
- `history.ts`: `closedHistory` → `ClosedEntry[]`.
- `paths.ts`: `normalizePath`/`PathOptions`, `isInside`, `suggestProject`/`ProjectSuggestion`, `matchProject`.
- `github.ts`: `GITHUB_REPO`, `issueNumber`, `issueUrl`, `issueDraft`/`IssueDraft`, `newIssueUrl`,
  `NEW_ISSUE_URL_MAX`, `linkIssues`/`TextPart`.
- `commitMessage.ts`: `splitCommit`, `withCommit`.
- `engine.ts`: `MapEngine` (`state`, `reserveChangeId`, `changeFate`, `execute` (actor `user` unless given; the
  session op `spinoff` passes `claude`), `revert`, `markCopied`, `task`, `session`, `question`, `record`,
  `resolveWaiting`), `UserCommand` (zod union of UI commands), `ChangeRecord`,
  `UserChangeRecord`, `ChangeContext`, `NewEvent`, `EngineError`/`EngineErrorCode`.
- `sessionOps.ts`: `SessionOp` (zod union of session operations), `applySessionOp`/`SessionOpResult`,
  `takeDeliveries`, `checkPrompt`/`PromptCheck` (`block` null to let the prompt through or the reason to stop it,
  the `record` to save, and `spinoff: true` when the prompt made this session a spinoff, which
  [`Daemon.checkPrompt`](../../server/src/daemon.ts) hands on to the hook), `projectAreas`, `nextTaskId`.
- `prompts.ts`: `buildPrompt`, `PromptKind`, `PromptTarget`, `formatHeader`, `parseHeader`/`PromptHeader`,
  `quoteSafe`, `resumeCommand`, `newSessionCommand`; re-exports `PROMPT_LANGUAGES`, `PROMPT_PHRASES`,
  `isPromptLanguage`, `PromptLanguage`.
- `promptLanguages.ts`: `PromptPhrases` (one sentence set per language) and `PROMPT_PHRASES` for 15 languages, each
  language in its own file `promptLanguages/<code>.ts` (e.g. `promptLanguages/pt-BR.ts` exports `ptBR`).
- `context.ts`: `sessionContext`, `deliveriesText`.

## Invariants

- **Schemas are the single source of the data shape** (`model.ts`, top comment): add a field to the zod schema and
  infer the type; do not declare parallel TS types. New optional fields on stored rows use `.default(...)` so older
  snapshots still parse (`model.ts:Session.continuedFrom`, `Session.claudeTitle`, `Session.spawnedFrom`,
  `Project.areas`, `Project.repoUrl`, `Question.dismissed`, `Delivery.deliveredTo`).
- **No I/O.** The only import outside the package is `zod`; time comes from the injected clock
  (`engine.ts:MapEngine` constructor `now`). The daemon persists what a change reports in `ChangeRecord`
  (`engine.ts:ChangeRecord`: "the daemon writes exactly these rows"; saved by
  [`Daemon.commit`](../../server/src/daemon.ts)).
- **Closed means `done` or `dropped`**, decided only by `model.ts:isClosed`; filters, history and status checks derive
  from it, so a new status needs no change there (`filter.ts:QUICK_FILTERS`, `history.ts:leftOpen`).
- **The engine never mutates the caller's snapshot**: `MapSnapshot.parse` makes a deep copy (`engine.ts:MapEngine`
  constructor).
- **Every UI change has a change id and is undoable as a whole**: `engine.ts:MapEngine.change` snapshots the tasks,
  sessions and focus it touches before mutating; `revert` restores them, removes the change's events and archives
  tasks it created. The restored copies carry their old `version` and `updatedAt`, so versions go back down after an
  undo and an `expectedVersion` read before the change matches again. Change ids start at 1000 and are reserved before execution (`reserveChangeId`) so a prompt can be
  shown first.
- **Undo lives in memory only**: the undo log and the set of undone ids are private to the `MapEngine` instance
  (`engine.ts:MapEngine` `undo`, `reverted`), so after a daemon restart no earlier change can be undone, and
  `nextChangeId` is rebuilt from the stored events. `revert` writes the saved copies back over the current rows, so it
  also drops any later change to the same tasks or sessions, including changes made by sessions.
- **Session changes are not undoable**: they go through `engine.ts:MapEngine.record` with `changeId: null`. The one
  exception is the op `spinoff`: it runs the UI command `requestSpinoff` through `MapEngine.execute` with actor
  `claude`, so it gets a change id (its prompt carries it) and an undo entry, and the user can undo it like a UI
  change (`sessionOps.ts:applySessionOp` case `spinoff`). The comment on `ChangeRecord.changeId` ("null for changes
  made by sessions and hooks") does not mention this.
- **The session id comes from the MCP proxy or hook input, never from the model** (`sessionOps.ts` top comment,
  [`Daemon.sessionOp`](../../server/src/daemon.ts)); every write checks that the task belongs to the session's
  project and is not archived (`sessionOps.ts:applySessionOp` inner `task`). Every session write to a task (running,
  queue, wait, update, link, commit, plan, decision, criterion, question, dismissing a question, continue) also adds
  the session to the task's `sessionIds` (`sessionOps.ts` inner `join`); those ids decide where later UI changes are
  delivered.
- **Archived sessions cannot change the map**; only `WHILE_ARCHIVED` ops (`start`, `end`, `active`, `stop`,
  `waitPermission`, `claudeTitle`, `archive`, `restore`) are allowed (`sessionOps.ts:WHILE_ARCHIVED`).
- **Sessions join the map only on request**: `start` registers a new session only with `register: true`
  (`sessionOps.ts:SessionOp` `start`, `applySessionOp` case `start`). The other paths that add a session are also
  explicit user actions: `continue` with `confirm`, `createProject`, `checkPrompt` → `claimTransfer` when the
  prompt of a move to a session not chosen yet is pasted into a session the map does not have, and `checkPrompt` →
  `claimSpinoff` for a pasted spinoff prompt (no `register` flag there; `sessionOps.ts:claimTransfer`, `claimSpinoff`).
- **A `deferReason` parks the task**: a session `createTask` with a `deferReason` and no status gets `deferred`, and
  so does `updateTask` with a `deferReason` and no status (`sessionOps.ts:applySessionOp` cases `createTask`,
  `updateTask`).
- **Moving tasks between sessions** (`engine.ts` case `transferTasks`): the target must be another session of the same
  project and not archived; an ended target takes them and is not told; every task must belong to the source
  session. Without a target the tasks wait for the prompt to be pasted; `sessionOps.ts:claimTransfer` then refuses
  it when the tasks were already taken over, in the source session, in a folder of no or another project, or in an
  archived session.
- **Spinoffs** (`engine.ts` case `requestSpinoff`, from the UI or the session op `spinoff`): an open task of the session's
  project is started in a new session and stays in the asking one. Only a `session` event is recorded, `copied` to
  the asking session; its prompt names no session. Pasted, `sessionOps.ts:claimSpinoff` sets `spawnedFrom` and
  `runningTaskId` on the pasting session, adds it to the task's `sessionIds`, names it `<id> <title>` of the task
  while it has the default title and no `claudeTitle`, and marks the event delivered to it alone. It refuses a
  spinoff already taken, the asking session itself, a folder of no or another project, an archived session, and a
  session already in the map that is no spinoff and has a running task. A subtask a spinoff creates under a task of
  its parent session joins the parent too (`sessionOps.ts:applySessionOp` case `createTask`); a spinoff that ends
  with tasks, all of its unarchived ones closed, archives itself (case `end`).
- **Task ids are never reused**: `sessionOps.ts:nextTaskId` counts archived tasks too; a UI `createTask` with a stale
  id is a `conflict` (`engine.ts:MapEngine.execute` case `createTask`).
- **No cycles**: parent moves are checked with `tree.ts:wouldCreateParentCycle`, dependencies with
  `tree.ts:wouldCreateDepCycle` (`engine.ts` cases `moveTask`, `moveMany`; `sessionOps.ts` cases `updateTask`,
  `link`). Tree walks are cycle-safe for corrupted data (`tree.ts:pathTo`, `descendants`).
- **Archived tasks are not in the index**; a task whose parent is archived or missing becomes a root
  (`tree.ts:buildTaskIndex`).
- **Areas must be known to the project** (registered or used by a live task) before they are added
  (`sessionOps.ts:applySessionOp` `checkAreas`, `engine.ts` case `setAreaMany`, `sessionOps.ts:projectAreas`).
- **Optimistic concurrency**: every touched task gets `version + 1` and a new `updatedAt` (`engine.ts:MapEngine.touch`);
  `updateTask` with a stale `expectedVersion` throws `conflict` (`sessionOps.ts:applySessionOp` case `updateTask`).
- **Errors are `EngineError` with `not_found` | `invalid` | `conflict`**, mapped by the daemon to 404/409/409
  (`engine.ts:EngineErrorCode`; the mapping is in the error handler of [`http.ts`](../../server/src/http.ts)
  `createServer`).
- **Closing a task releases sessions waiting on it** (`engine.ts:MapEngine.resolveWaiting`, called from
  `setStatus`, `setStatusMany`, `answerQuestion`, `decideTask` and `sessionOps.ts` `updateTask`).
- **A proposal becomes the user's decision once its question is asked** (`owner` `claude` → `me`, `ask`
  `proposal` → `decision`) (`sessionOps.ts:applySessionOp` cases `askQuestion`, `createTask`).
- **Session continuation is a single chain**: a session is continued once and continues one session
  (`sessionOps.ts:applySessionOp` case `continue`); deliveries follow the chain (`sessions.ts:currentSessionId`,
  `engine.ts:MapEngine.sessionDelivery`). `continue` with `confirm` takes over the old session's open tasks (not
  closed, not archived) and its running task, archives the old session, and resets it from waiting to `idle`. A
  continued session cannot be restored, from the UI (`restoreSession`) or by itself (`restore`); the refusal, the
  archived-session refusal and its hook context name the end of the chain (`sessions.ts:continuedIn`).
- **Where UI changes go**: to the open sessions linked to the task or any of its ancestors, through continuations
  (`sessions.ts:targetSessions`). The delivery is `pending` with `notify`, `copied` without it, and `none` with no
  open target (`engine.ts:MapEngine.delivery`). Pasting the prompt adds the pasting session and marks the change
  delivered to it (`sessionOps.ts:checkPrompt`).
- **Other rules worth knowing**: `archiveTask` archives the whole subtree as one change; answering the last open
  question of a user's `decision` task closes it as `done` and records the answer, and `decideTask` "no" drops the
  task (`engine.ts` cases `archiveTask`, `answerQuestion`, `decideTask`); `stop` clears a permission wait but keeps a
  wait on a user's task; `addCommit` ignores a sha the task already has and defaults to the running task
  (`sessionOps.ts` cases `stop`, `addCommit`); bulk commands and `editTask` that would change nothing are refused as
  `invalid`.
- **The title from Claude Code wins** over `setTitle` (`sessionOps.ts:applySessionOp` cases `setTitle`,
  `claudeTitle`).
- **Text from the map is data, never structure**: user and session text in prompts and hook context goes through
  `prompts.ts:quoteSafe` (one line, bounded, `[ainstorm` defused) or `quoteBlock` (several lines, each prefixed
  with `> `); `prompts.ts:fill` substitutes
  placeholders in one pass; hook context is fenced in `<ainstorm-map-data>` (`context.ts:fence`).
- **The prompt header format is language-independent** and parsed by `prompts.ts:parseHeader` (`HEADER_RE`);
  `sessionOps.ts:checkPrompt` relies on it to block a prompt pasted into the wrong session or project, twice, after
  undo, or for an unconfirmed change. A prompt naming no session goes to `claimSpinoff` when its change has a spinoff
  event, checked before `claimTransfer`, as both are `session` events.
- **Every phrase key is required in every language**: `promptLanguages.ts:PromptPhrases` is the type of each of the
  15 language objects (`promptLanguages/*.ts`); a new key must be added to all of them. Keys do not map one to one onto `PromptKind` (some
  kinds use two keys, some share one; see `prompts.ts:buildPrompt`).
- **Event texts are parsed back**: `history.ts:leftOpen` reads `"<from> → <to>"` and `decided: ` texts, and
  `context.ts:deliveriesText` reads `decided:` too; `sessions.ts:queuedRuns` reads `run`, `run i/n`, `queued i/n`.
  Changing those texts where `engine.ts` or `sessionOps.ts` writes them breaks these readers. The transfer prefixes
  (`moved from `, `to a new session from `) and the spinoff prefix (`spinoff of `) are written and read in
  `sessions.ts` itself (`pendingTransferText`/`transferText`, `isPendingTransfer`/`isTransfer`,
  `pendingSpinoffText`/`isSpinoffRequest`). `sessionOps.ts:claimSpinoff` rewrites the spinoff text outside
  `sessions.ts` and must keep the prefix, since `checkPrompt` finds the event by `isSpinoffRequest`.
- **The commit message lives at the end of the description** after the last `Commit: ` line
  (`commitMessage.ts:splitCommit`); `editTask` keeps it when the description changes (`engine.ts` case `editTask`).
- **Only a plain `https://github.com/<owner>/<repo>` is a valid repository** (`github.ts:GITHUB_REPO`, used by
  `model.ts:Project.repoUrl` and `sessionOps.ts:SessionOp` `setRepo`); the package builds GitHub URLs but never
  calls GitHub (`github.ts` top comment).

## Side Effects

- No external side effects: no network, disk, process or timers anywhere in `src` (imports are relative or `zod`).
- `engine.ts:MapEngine.execute`, `revert`, `markCopied`, `record`, `resolveWaiting`, `reserveChangeId` mutate the in-memory
  `MapEngine.state` and the engine's private undo log, event id and change id counters.
- `sessionOps.ts:applySessionOp`, `takeDeliveries`, `checkPrompt` mutate `MapEngine.state` through
  `MapEngine.record` (the op `spinoff` through `MapEngine.execute`, which also adds to the undo log) and report the
  touched rows in the returned `ChangeRecord`; `takeDeliveries` marks events
  delivered to the session so each change reaches it once.
- `sessions.ts:transferTask` replaces the given task's `sessionIds` with a new array.
- `engine.ts:MapEngine` reads the wall clock (`new Date().toISOString()`) only when no `now` is injected.
- All other exports are pure functions of their arguments.

## Verification

- Tests: `pnpm test --project core` (vitest project `core`, `packages/core/test/**/*.test.ts`). One file per module,
  named after it (`engine.test.ts` for `MapEngine`, `sessionOps.test.ts` for session ops and `checkPrompt`);
  `model.ts`, `text.ts` and `promptLanguages.ts` have no file of their own.
- Coverage: `pnpm test:coverage` checks the 90 % lines threshold for `packages/core/src/**` (`vitest.config.ts`);
  `pnpm test` does not.
- Types: `pnpm --filter @ainstorm/core typecheck` (`tsc -p tsconfig.json`).
- Lint: `pnpm lint`.
