# @ainstorm/server (daemon)

## Overview

The ainstorm daemon. It holds the task map in memory (`MapEngine` from `@ainstorm/core`), writes every change
through to SQLite, and serves three kinds of clients on `127.0.0.1` only:

- the web UI (static files from `packages/web/dist`, the JSON API, and the `/events` SSE stream), signed in with a
  cookie that a one-time link issues;
- the Claude Code plugin (hooks and the stdio MCP proxy), which authenticates with the bearer token from
  `~/.ainstorm/config.json`;
- the CLI entry point `main.ts`, which can also import a snapshot JSON file.

The domain model, validation schemas, and engine rules (`MapSnapshot`, `UserCommand`, `SessionOp`, `MapEngine`,
`applySessionOp`, `sessionContext`, `takeDeliveries`, `checkPrompt`, task index helpers) live in `packages/core`
(`packages/core/src/index.ts`). This package imports them and does not re-implement them. For the threat model,
see `docs/security.md`, which `config.ts:HOST` and the `security.ts` header comment reference.

Data flow: HTTP request -> `http.ts:createHttpServer` (Host check, auth, routing) -> `daemon.ts:Daemon` (engine call)
-> `store.ts:saveChange` (write-through of the touched rows in one transaction) -> `Daemon` listeners (SSE push of
the full snapshot).

## Interface

Package export (`package.json` `"exports": { ".": "./src/index.ts" }`), re-exported by `index.ts`:

- `config.ts:HOST` (`'127.0.0.1'`), `config.ts:DEFAULT_PORT` (`4477`), `config.ts:defaultPaths(dir?)` returns
  `Paths { dir, config, database, daemon }`, and `config.ts:loadConfig(paths)` returns `{ token }`.
- `index.ts:listenLoopback(server, port)` listens on `HOST`. It throws if the bound address is not `HOST`.
- `daemon.ts:Daemon` has these methods: `snapshot()`, `execute(input, changeId?)`, `revert(changeId)`,
  `markCopied(changeId)`, `reserveChangeId()`, `sessionOp(sessionId, input)`, `context(sessionId)`,
  `takeDeliveries(sessionId)`, `checkPrompt(sessionId, prompt, cwd?)`, `subscribe(listener)`,
  `backup(password, dir)`, and `restore(file, password, dir)`. It also re-exports `EngineError` from core.
  `checkPrompt` returns `{ block, spinoff }`; `spinoff` is `true` only when the prompt is not blocked and core's
  `checkPrompt` claimed a spinoff request.
- `db.ts:openDatabase(path)`. `':memory:'` gives a throwaway database.
- `http.ts:createHttpServer(options: HttpOptions)`. Its options are `daemon`, `token`, `staticDir`, `sessions?`,
  `dataDir?`, and `openFile?`.
- `mcpTools.ts:toolDefinitions()` and `mcpTools.ts:callTool(daemon, sessionId, name, args)`. `callTool` returns
  `ToolResult { text, isError }`.
- `store.ts:loadSnapshot(db)` and `store.ts:saveSnapshot(db, snapshot)`.

The types `Paths`, `HttpOptions` and `ToolResult` and the class `EngineError` are not re-exported by `index.ts`; import
them from their modules inside the package.

Internal modules that `main.ts` and the tests import directly:

- `db.ts:transaction(db, work)` (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`) and `db.ts:latestSchemaVersion()`.
- `store.ts:saveChange(db, state, record)`, `store.ts:clearProject(db, key)`,
  `store.ts:replaceSnapshot(db, snapshot)`, and `store.ts:uiSessionStore(db)`, which returns a `UiSessionStore`.
- `security.ts`: `COOKIE` (`'ainstorm_ui'`), `allowedHost`, `allowedOrigin`, `sameSecret`, `bearer`, `readCookie`,
  `newSecret`, `UI_SESSION_TTL_MS` (30 days), `UiSessionStore`, `SECURITY_HEADERS`, and the `UiSessions` class.
  `UiSessions` has `issueCode(target)`, `usable(code)`, `targetOf(code)`, `redeem(code)`, `valid(session)`, and
  `sessionTtlMs`. A one-time code lives for the `ttlMs` constructor argument, which defaults to 60 s.
- `backup.ts`: `BackupError`, `encryptBackup`, `decryptBackup`, `databaseCopy`, `createBackup`, `readBackup`, and
  `stamp`.
- `merge.ts:planProjectImport(current, incoming, only?)` returns `ProjectImport { clear, data }`.
- `openFile.ts:openWithDefaultApp(path)` and `openFile.ts:ENCODED_SCRIPT`.

CLI (`main.ts`):
`node packages/server/src/main.ts [--port 4477] [--home dir] [--import snapshot.json [--project KEY ...] [--import-only]]`.

HTTP routes (`http.ts:createHttpServer` `route`):

| Route | Caller | Notes |
| --- | --- | --- |
| `GET /health` | anyone (after the Host check) | `{ name: 'ainstorm', ok: true }` |
| `GET /open?code=` | anyone | Shows a button page when the code is usable, otherwise 403 with a "used or expired" page. It does not redeem the code. |
| `POST /open` (form) | same Origin | Needs `application/x-www-form-urlencoded` (else 415). Redeems the code, sets the `ainstorm_ui` cookie, and answers with a 303 redirect to the target. |
| `GET /events` | token or UI | SSE `event: snapshot` with the full map on connect and on each change, plus a ping every 25 s |
| `GET /api/snapshot` | token or UI | Returns the full `MapSnapshot`. |
| `GET /api/mcp/tools` | token only | `{ tools: toolDefinitions() }` |
| `/api/sessions/<uuid>/{ops,context,deliveries,prompt,tools/<name>}` | token only | `context` is GET. The others are POST. `context` and `deliveries` return `{ context }`, `prompt` returns `Daemon.checkPrompt`'s `{ block, spinoff }`, and `tools/<name>` returns `ToolResult`; `tools/project_create` adds `openUrl` (`http.ts:route`). |
| `POST /api/open-link` | token only | Optional JSON body `{ sessionId, cwd }`. Registers a session the map does not know (`op: 'start'`, `source: 'resume'`, `register: true`); returns `{ project: null, suggestion }` when the folder is in no project, else `{ url, unnamed }`. |
| `POST /api/backup`, `POST /api/restore` | UI only | Needs `dataDir`. The restore password arrives base64-encoded in the `x-ainstorm-password` header. |
| `POST /api/open-plan` | UI only | Opens the task's own or inherited `planPath` in the default app. |
| `POST /api/reserve`, `POST /api/commands`, `POST /api/changes/<id>/{revert,copied}` | token or UI | UI commands (`UserCommand`), undo, and the copied-prompt mark |
| any other `GET` | none | A static file from `staticDir`, falling back to `index.html`; 404 when `staticDir` is `null` |
| any other non-`GET` outside `/api/` | none | 405 |

MCP tools (`mcpTools.ts:TOOLS`): `context_get`, `task_get`, `task_search`, and `task_tree` only read, and only the
session's own project (`mcpTools.ts:scope`). An unregistered session gets the `NOT_REGISTERED` text: as an error from
`task_get`, `task_search` and `task_tree`, as a plain result from `context_get`. The write tools in
`mcpTools.ts:WRITE_TOOLS` each map 1:1 to a core `SessionOp` `op`: `task_create`, `task_update`, `task_link`,
`task_commit`, `decision_add`, `criterion_set`, `question_ask`, `question_dismiss`, `session_set_running`,
`session_queue`, `session_wait`, `session_archive`, `session_restore`, `session_continue`, `session_spinoff`,
`session_set_title`,
`area_create`, `project_set_repo`, `project_set_focus`, and `project_create`.

Database schema (`packages/server/migrations/*.sql`). It is applied by `db.ts:migrate`, which `db.ts:openDatabase`
calls each time the database opens:

- `001_init.sql` creates `projects`, `project_paths`, `tasks`, `task_areas`, `task_deps`, `criteria`, `decisions`,
  `commits`, `task_sessions`, `questions`, `sessions`, `events`, and `event_deliveries`. It also creates the
  indexes `tasks_project`, `tasks_parent`, `task_sessions_session`, `sessions_project`, `events_task`, and
  `events_change`.
- `002_project_areas.sql` creates `project_areas`.
- `003_project_repo.sql` adds `projects.repo_url`.
- `004_ui_sessions.sql` creates `ui_sessions` (`hash`, `expires_at`).
- `005_session_continued_from.sql` adds `sessions.continued_from`.
- `006_session_claude_title.sql` adds `sessions.claude_title`.
- `007_session_spawned_from.sql` adds `sessions.spawned_from` (the session a spinoff was started from; `spawnedFrom`
  in `store.ts`).

## Invariants

Network and authentication:

- The daemon binds to `127.0.0.1` only. The address is not configurable (`config.ts:HOST`). `index.ts:listenLoopback`
  closes the server and throws if the socket is bound elsewhere. `--home` changes only the data directory
  (`main.ts`).
- Every request first passes `security.ts:allowedHost`. The Host header must be exactly `127.0.0.1:<port>` or
  `localhost:<port>`, otherwise the response is 403. This blocks DNS rebinding (`http.ts:route`).
- `http.ts:authenticate` accepts one of two credentials:
  - The bearer token gives caller `'token'`. `security.ts:bearer` accepts only `Bearer <64 hex>`, and
    `security.ts:sameSecret` compares in constant time through SHA-256.
  - A valid `ainstorm_ui` cookie gives caller `'ui'`. With the cookie, every non-GET request also needs
    `security.ts:allowedOrigin`, which accepts only `http://127.0.0.1:<port>` or `http://localhost:<port>`. This is
    the CSRF check; a foreign or missing Origin gets 403 `Foreign origin`.
  - No valid credential gets 401.
- Each caller type has its own routes (`http.ts:route`):
  - Only the token may call session routes (`/api/sessions/...`), `/api/mcp/tools`, and `/api/open-link`.
  - Only the UI may call `/api/backup`, `/api/restore`, and `/api/open-plan`.
  - Keep these splits when you add routes.
- The session id in session routes comes from the URL, which is matched against a strict UUID regex. It never comes
  from tool arguments (`http.ts:route`, `daemon.ts:Daemon.sessionOp`). The one exception is `/api/open-link`
  (token only), which takes `sessionId` from its JSON body and can register that session.
- One-time codes behave as follows:
  - Only an authenticated client can get one (`/api/open-link`, `project_create`).
  - A code expires after 60 s (`UiSessions` constructor) and works once (`security.ts:UiSessions.redeem`).
  - `GET /open` must not use the code, because browsers prefetch links. Only `POST /open`, with an allowed Origin,
    redeems it.
  - The redirect target is built by the daemon (`http.ts:openUrl`) and is never taken from a request.
- The cookie is `HttpOnly; SameSite=Strict; Path=/` with `Max-Age` = `sessionTtlMs / 1000` (`http.ts:route` `POST /open`).
  Only the SHA-256 hash of the cookie value is stored, in memory and in `ui_sessions` (`security.ts:hashOf`,
  `store.ts:uiSessionStore`). The database never holds a usable cookie.
- The token is 256 bits (`randomBytes(32)`). It must match `/^[0-9a-f]{64}$/` (`config.ts:Config`), and it is never
  logged (`config.ts:loadConfig`).
- Every response carries `security.ts:SECURITY_HEADERS`: a strict CSP, `nosniff`, `X-Frame-Options: DENY`, COOP,
  CORP, and `Referrer-Policy: same-origin`. The Referrer-Policy must not become `no-referrer`, because browsers then
  send `Origin: null` on form posts and the CSRF check refuses them.

Input limits and errors:

- Routes that read a JSON body need `Content-Type: application/json` and at most 1 MiB (`http.ts:MAX_BODY`);
  `deliveries`, `/api/reserve` and `/api/changes/...` read no body, and `/api/open-link` works without one. A restore
  upload needs `application/octet-stream` and may be at most 64 MiB (`http.ts:MAX_BACKUP`, also checked early on
  `Content-Length`). The `/open` form body may be at most 1000 chars (`http.ts:readCode`).
- A backup password must be 8-1024 chars (`http.ts:BackupBody`). The restore password header must be base64 of at
  most 4096 chars that decodes to 1-1024 chars; there is no minimum of 8 (`http.ts`, restore header schema).
- Errors map to these statuses: `HttpError` gives its own status, `ZodError` and `BackupError` give 400,
  `EngineError` gives 404 for `not_found` and 409 otherwise, and anything else gives 500. A 500 is returned as
  `Internal error` without details, and a `ZodError` as `Invalid input` (`http.ts:createHttpServer`). Exception:
  `/api/sessions/<uuid>/tools/<name>` answers 200 with `{ text, isError: true }` for every error thrown inside
  `mcpTools.ts:callTool`, internal ones included, and the text is the raw error message; the "500 without details"
  rule does not apply there. Errors before `callTool` keep their HTTP status: 405 for a method other than POST, and
  415, 413 or 400 `Invalid JSON` from `http.ts:readJson`.

Static files:

- A static path is resolved and must stay inside `staticDir`. Otherwise the server falls back to `index.html`
  (`http.ts:serveStatic`). When `staticDir` is `null`, the server serves only the API and every other GET gets 404.
- A path that `decodeURIComponent` cannot decode gets 400 `Malformed path`.
- Files under an `assets` directory get `Cache-Control: public, max-age=31536000, immutable`; every other file,
  `index.html` included, gets `no-cache`.
- Any other method than GET outside `/api/` gets 405 (`http.ts:route`).

Opening a plan file:

- `/api/open-plan` opens only the `planPath` stored in the map for a known task, not a path from the request.
  The task's own value wins over an inherited one (`inherited`). A leading `~/` or `~\` is expanded. The path must be
  absolute, end in `.md` (any case), and be an existing file. An unknown task or a task without a plan gives 404;
  other failures give 400 or 404 (`http.ts:route`).
- `openFile.ts:openWithDefaultApp` passes the path as data and never through a shell command line:
  - On Windows, the path goes in the `AINSTORM_OPEN_FILE` environment variable to a fixed PowerShell script run with
    `-EncodedCommand`.
  - Elsewhere, the path is an `open` or `xdg-open` argument.
  - The promise resolves on `exit` or `error`, so a missing opener does not crash the daemon.

Store and engine:

- While serving, every map change goes through `daemon.ts:Daemon.commit`, which runs `store.ts:saveChange` (one
  transaction, only the rows named in the `ChangeRecord`) and then notifies listeners. `checkPrompt` commits only
  when it does not block. `takeDeliveries` commits only when there are events. Other writers: `main.ts --import`
  (before a `Daemon` exists), `UiSessions` (`ui_sessions` through `store.ts:uiSessionStore`), and
  `Daemon.restore`, which calls `replaceSnapshot` and notifies listeners itself, bypassing `commit`.
- Child lists of a task (`task_areas`, `task_deps`, `criteria`, `decisions`, `commits`, `task_sessions`, and
  `questions`) are deleted and rewritten on each `writeTask`, as are `project_paths`, `project_areas` and
  `event_deliveries`. Only `task_areas`, `criteria`, `decisions`, `commits`, `task_sessions` and `questions` store the
  array index in `position`. `task_deps`, `project_areas` and `event_deliveries` are de-duplicated (`task_deps` is
  loaded sorted by id); `project_paths` is written as given and a duplicate path breaks its primary key
  (`store.ts:writeTask`, `001_init.sql`).
- **Events are upserted with `delivery_state` only**: `store.ts:writeEvent` inserts a new event in full, but for an
  existing id it updates only `delivery_state` (and rewrites its `event_deliveries`). Any other field the engine
  changes on an existing event (text, type, …) is not stored and is lost on restart.
  `packages/core/src/sessionOps.ts:claimTransfer` and `packages/core/src/sessionOps.ts:claimSpinoff` change `text`
  this way (known issue): the rewritten text of a claimed spinoff request is lost on restart.
- `loadSnapshot` validates database contents with `MapSnapshot.parse`, like any other input (`store.ts:loadSnapshot`).
- `projects.next_number`, `sessions.cwd` and `sessions.transcript_path` exist in `001_init.sql` but `store.ts` never
  reads or writes them.
- `PRAGMA foreign_keys = ON` and `busy_timeout = 5000` are set on every connection. `journal_mode = WAL` is set
  except for `:memory:` (`db.ts:openDatabase`). Task child rows cascade, but `tasks` and `sessions` reference
  `projects` without CASCADE and `events.task_id` has no foreign key, so `store.ts:clearProject` and
  `store.ts:replaceSnapshot` delete events, tasks, sessions and projects explicitly, in that order.

Migrations:

- Only files that match `/^\d{3}_.+\.sql$/` are migrations, sorted by name. Each one whose number is greater than
  `PRAGMA user_version` runs in its own `transaction` and then sets `user_version` to its number
  (`db.ts:migrationFiles`, `db.ts:migrate`).
- To change the schema, add a new numbered file. Never edit an applied file.

Backups:

- The file format is `AINBAK | version 1 | salt 16 | IV 12 | AES-256-GCM ciphertext | tag 16`, with the header as
  AAD; the plaintext is the gzip of the database copy (`backup.ts:createBackup`). The key is
  `scrypt(password.normalize('NFC'), salt, N=2^17, r=8, p=1)` (`backup.ts:encryptBackup`, `backup.ts:key`).
- `ui_sessions` is stripped from every backup (`backup.ts:databaseCopy`).
- `backup.ts:readBackup` refuses a backup with any of these problems:
  - a decompressed size over 512 MiB (`MAX_DATABASE`);
  - a missing SQLite magic;
  - a failed `integrity_check`;
  - `user_version > latestSchemaVersion()`;
  - a map that does not validate.

  A backup from an older version is migrated through `openDatabase`.
- `Daemon.restore` runs synchronously from start to end, so no other change can come in between. A bad file or
  password throws `BackupError` (in `readBackup`) before anything changes. After that, `VACUUM INTO` the
  `before-restore` file and `replaceSnapshot` can still fail with a 500; `replaceSnapshot` rolls back its
  transaction, but the `before-restore` file is already written. The restore resets undo by building a new
  `MapEngine`.

Imports:

- An import replaces whole projects. The selected projects are cleared, and other projects stay untouched. Imported
  event ids continue after the kept ones. `changeId` and `delivery` are dropped (`merge.ts:planProjectImport`).

## Side Effects

- Data directory: `config.ts:defaultPaths` uses `~/.ainstorm`, or the `--home` directory. `config.ts:loadConfig`
  does the following:
  - Only when the directory does not exist yet, it creates it with mode `0700` and `config.ts:restrictDir` restricts
    access; an existing directory (e.g. a given `--home`) is left as it is. On Windows `restrictDir` runs
    `icacls <dir> /inheritance:r /grant:r <user>:(OI)(CI)F` with fixed arguments; elsewhere `chmodSync(0o700)`.
  - Whenever `config.json` is missing, it writes it (a new token) with mode `0600` and flag `wx`.
- `ainstorm.db`, plus its `-wal` and `-shm` files, is opened or created by `db.ts:openDatabase`. Startup may apply
  migrations.
- `main.ts` writes `daemon.json` (`{ entry, pid }`) on every serving start; mode `0600` applies only when the file
  is created. The plugin's hooks (`plugin/scripts/lib.ts`) and `scripts/restart-daemon.ts` read it.
- `main.ts --import` deletes the imported projects (`store.ts:clearProject`) and writes the file's data before
  serving. With `--import-only`, it exits without serving. Stop a running daemon first, because it keeps the map in
  memory.
- Every map change writes to SQLite synchronously and pushes the full snapshot to every SSE client
  (`daemon.ts:Daemon.commit` and `Daemon.restore`, `http.ts:serveEvents`).
- UI sign-in adds rows to `ui_sessions`. Expired rows are deleted on load and on lookup (`security.ts:UiSessions`).
- A backup writes a temporary `backup-<pid>-<hex>.tmp.db` in the data directory through `VACUUM INTO` and always
  removes it with its `-wal`, `-shm`, and `-journal` files (`backup.ts:databaseCopy`, `backup.ts:removeDatabase`).
  The archive is sent as `ainstorm-<stamp>.ainbak` and is not stored by the daemon (`daemon.ts:Daemon.backup`).
- A restore writes a temporary `restore-<pid>-<hex>.tmp.db` with mode `0600` and removes it afterwards
  (`backup.ts:readBackup`). It also keeps the previous map as `before-restore-<stamp>.db` in the data directory,
  which is never deleted automatically. It then replaces all map tables, keeping `ui_sessions`
  (`daemon.ts:Daemon.restore`, `store.ts:replaceSnapshot`).
- `/api/open-plan` starts a process: `powershell.exe` on Windows, `open` on macOS, or `xdg-open` elsewhere. The
  Windows script also brings the opened window to the front, using a synthetic Alt key press and `SetForegroundWindow`
  (`openFile.ts:openWithDefaultApp`).
- Console output: the listening URL and import summaries go to `main.ts`'s stdout. The error itself is printed for
  500 errors only (`http.ts:createHttpServer`).

## Verification

- Unit and integration tests (the vitest project `server` in the root `vitest.config.ts`,
  `packages/server/test/**/*.test.ts`):
  `pnpm test --project server`, or the whole suite with `pnpm test`.
- Type check: `pnpm --filter @ainstorm/server run typecheck` (`tsc -p tsconfig.json`), or `pnpm typecheck` for all
  packages.
- Real daemon with the built UI: run `pnpm build` first, then `pnpm e2e:daemon`. It starts
  `main.ts --port 4478 --home .daemon-test --import packages/web/src/fixtures/map.json`
  (`playwright.daemon.config.ts` in the repo root).
