# plugin/scripts: ainstorm Claude Code plugin runtime

## Overview

The runtime code of the `ainstorm` Claude Code plugin ([`../.claude-plugin/plugin.json`](../.claude-plugin/plugin.json), name `ainstorm`). It connects a Claude Code session to the ainstorm daemon (`packages/server`) over HTTP on `127.0.0.1`. It has three entry points:

- **Hooks**: [`../hooks/hooks.json`](../hooks/hooks.json) runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/hook.ts"` for `SessionStart` (timeout 15 s), `UserPromptSubmit`, `PostToolUse` (matcher `Bash|Edit|Write|MultiEdit|ExitPlanMode`), `PostToolUseFailure` (`*`), `PermissionRequest` (`*`), `Stop` and `SessionEnd` (timeout 5 s each). [`hook.ts`](./hook.ts) parses stdin and hands it to `runHook` in [`hooks.ts`](./hooks.ts).
- **MCP server**: [`../.mcp.json`](../.mcp.json) declares server `ainstorm` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/mcp.ts`. [`mcp.ts`](./mcp.ts) wires `serve` from [`mcpServer.ts`](./mcpServer.ts) to stdio. The server is a thin JSON-RPC proxy. The tool list and the tool logic live in the daemon.
- **`/ainstorm:open`**: [`../commands/open.md`](../commands/open.md) runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/open.ts" "${CLAUDE_SESSION_ID}"` ([`open.ts`](./open.ts)).

Claude Code runs these scripts from its plugin cache, without this repository ([`lib.ts`](./lib.ts) header comment). After a change, `/reload-plugins` picks them up.

Prompts in the plugin. These are not code and are not analysed here:

- [`../commands/backfill.md`](../commands/backfill.md): rebuild this conversation's tasks.
- [`../commands/continue.md`](../commands/continue.md): continue an earlier session here and archive it.
- [`../commands/defer.md`](../commands/defer.md): park a side issue for later.
- [`../commands/focus.md`](../commands/focus.md): set or clear the project focus.
- [`../commands/open.md`](../commands/open.md): one-time browser link (runs `open.ts`).
- [`../commands/spinoff.md`](../commands/spinoff.md): call `session_spinoff` and show the command and the prompt that start a task in a new session.
- [`../commands/status.md`](../commands/status.md): where this session stands in the map.
- [`../commands/sync-plan.md`](../commands/sync-plan.md): sync the plan file with the map.
- [`../skills/ainstorm/SKILL.md`](../skills/ainstorm/SKILL.md): the skill that keeps the map up to date while working.

## Interface

- `lib.ts:DIR` is `~/.ainstorm`. `lib.ts:PORT` is `AINSTORM_PORT` or `4477`.
- `lib.ts:Api` is `(method: 'GET' | 'POST', path, body?) => Promise<T>`.
- `lib.ts:createApi(token?, port = PORT, timeoutMs = 3000)` sends a Bearer request to `http://127.0.0.1:<port><path>`. It throws `Error(data.error ?? 'HTTP <status>')` on a non-2xx response.
- `lib.ts:readToken` returns `token` from `~/.ainstorm/config.json`, or `''`.
- `lib.ts:readJsonFile` returns `null` when the read or the parse fails.
- `lib.ts:currentSessionId(fallback, { dir?, ppid? })` reads the current conversation id from `<CLAUDE_CONFIG_DIR or ~/.claude>/sessions/<ppid>.json`.
- `lib.ts:healthy` calls `GET /health` with an 800 ms timeout.
- `lib.ts:ensureDaemon` starts the daemon if it does not answer.
- `lib.ts:readStdin` reads stdin to the end.
- `hooks.ts:HookInput`, `HookOutput` and `HookDeps { api, ensureDaemon }` are the hook I/O types.
- `hooks.ts:runHook(input, deps)` dispatches on `hook_event_name`. It is pure apart from the injected `deps`.
- `hooks.ts:parseCommit(output)` matches git's `[branch sha] message` line. It returns `{ sha, message }` with the message cut to 500 characters.
- `hooks.ts:planFile(input)` returns `tool_response.filePath`, or else `tool_input.planFilePath`.
- `hooks.ts:permissionDetail(tool, input)` returns `command`, `file_path`, `url` or `pattern`, on one line, cut to 200 characters.
- `mcpServer.ts:McpOptions { api, sessionId: () => string, instructions, ensureDaemon }`.
- `mcpServer.ts:handle(options, request)` answers `initialize`, `ping`, `tools/list` and `tools/call`. Any other method throws `RpcError(-32601)`.
- `mcpServer.ts:serve(options, input, output)` speaks newline-delimited JSON-RPC 2.0 and resolves when input closes. A line that is not valid JSON gets `{ id: null, error: { code: -32700, message: 'Parse error' } }`. An error from `handle` that is not an `RpcError` gets code `-32603`.
- `mcpServer.ts:RpcError(code, message)`.
- `mcp.ts` module constant `INSTRUCTIONS` (not exported) is the MCP `instructions` string that Claude Code shows to the model.
- `open.ts` (script) prints a one-time login URL (followed by a `NO NAME: …` line when the session has no name), a `NOT A PROJECT YET: …` suggestion, or an error line. **These output lines are a contract with the prompt** in [`../commands/open.md`](../commands/open.md), which reacts to `NO NAME` and `NOT A PROJECT YET`; rewording them breaks the command silently.
- Daemon routes used:
  - `hooks.ts`: `POST /api/sessions/:id/ops`, `POST /api/sessions/:id/deliveries`, `GET /api/sessions/:id/context`, `POST /api/sessions/:id/prompt`.
  - `POST /prompt` takes `{ prompt, cwd }` and answers `{ block: string | null, spinoff: boolean }` (`Daemon.checkPrompt` in [`packages/server/src/daemon.ts`](../../packages/server/src/daemon.ts), from `checkPrompt` in [`packages/core/src/sessionOps.ts`](../../packages/core/src/sessionOps.ts)).
  - `mcpServer.ts`: `GET /api/mcp/tools`, `POST /api/sessions/:id/tools/:name`.
  - `open.ts`: `POST /api/open-link`.
  - `lib.ts`: `GET /health`.
- Ops sent by `hooks.ts:runHook` (`op` field): `start`, `claudeTitle`, `active`, `addCommit`, `attachPlan`, `waitPermission`, `stop`, `end`.

## Invariants

- **Node built-ins only.** The scripts must not import workspace packages or npm dependencies, because they run from the plugin cache (`lib.ts` header comment, `mcpServer.ts` header comment). The `@ainstorm/server` dev dependency in `plugin/package.json` is used only by `plugin/test`.
- **Fail-open hooks.** `hook.ts` wraps everything in `try/catch` and exits 0 without output on any error. It calls `runHook` only when `session_id` matches `/^[0-9a-f-]{36}$/`.
- **Only one hook decision blocks.** `hooks.ts:runHook` returns `decision: 'block'` only for `UserPromptSubmit`, and only when the daemon's `/prompt` returns `block` (e.g. a prompt copied from the map and pasted into the wrong session or project, twice, or for a change that was undone or never confirmed: `checkPrompt` in [`packages/core/src/sessionOps.ts`](../../packages/core/src/sessionOps.ts)). `PermissionRequest` never returns a decision, so Claude Code shows its usual prompt.
- **The daemon must be up first.** `runHook` awaits `deps.ensureDaemon()` before any event.
  - When the daemon is down, `SessionStart` returns a `systemMessage` and every other event returns `null`.
- **Opt-in tracking.** On `SessionStart`, `runHook` returns only a context notice (`NOT_REGISTERED` or `NOT_TRACKED`) when the daemon reports `project === null` or `!tracked`.
  - `UserPromptSubmit` registers the session (`op: 'start', register: true`) when the prompt matches `PROJECT_PROMPT` (`/^\[ainstorm #\d+ · project · /m`).
  - `POST /prompt` itself adds the session to the map when it is not in it yet, with no op from the plugin, when the prompt is a spinoff prompt (`claimSpinoff`) or the prompt of a move to a session not chosen yet (`claimTransfer`), both in [`packages/core/src/sessionOps.ts`](../../packages/core/src/sessionOps.ts) `checkPrompt`.
  - `/ainstorm:open` is the last way in: with a valid session id, `open.ts` posts `{ sessionId, cwd }` (`cwd` = `CLAUDE_PROJECT_DIR` or `process.cwd()`) to `/api/open-link`, and the daemon registers a session it does not know yet when the folder belongs to a project ([`packages/server/src/http.ts`](../../packages/server/src/http.ts) `route`). Without a valid id it posts `{}` and nothing is registered.
- **Deliveries.** Map changes reach Claude only through hooks: `SessionStart` (tracked sessions, after the `GET /context` text), `UserPromptSubmit` and `PostToolUse` call `POST /deliveries` and return them as `additionalContext`. When `/prompt` answers `spinoff: true`, `UserPromptSubmit` also fetches `GET /context` and puts the map before the deliveries, because a spinoff knows nothing of the conversation it came from. `PostToolUse` runs only for the `hooks.json` matcher, so other tool calls and `PostToolUseFailure` deliver nothing.
- **Session titles.** The title from Claude Code wins (`syncTitle` sends `claudeTitle`, trimmed and cut to 200 characters). Only a title that exists only in the map comes back as `hookSpecificOutput.sessionTitle` (`hooks.ts:context`).
- **Plans.** A plan is attached only from `PostToolUse` of `ExitPlanMode`, which runs only for approved plans. When `attachPlan` returns no `taskId`, `runHook` adds the `PLAN_UNATTACHED` hint.
- **Commits.** A commit is recorded only for a `Bash` command that matches `\bgit\b[^\n]*\bcommit\b` and whose output parses with `parseCommit`.
- **`Notification` is deliberately not handled.** It arrives late and would mark the session as waiting again (comment in `runHook`). `PermissionRequest` sets the wait instead. `PostToolUseFailure` clears it.
- **The session id comes from Claude Code, never from the model.**
  - `mcp.ts` passes `sessionId: () => currentSessionId(CLAUDE_CODE_SESSION_ID)`, which is read again on every `tools/call` so that `/resume` and `/clear` are followed.
  - `currentSessionId` returns the fallback unless the record's `pid` equals `ppid` and `sessionId` is a UUID. It reads only `<ppid>.json` (the folder also holds secret `*.key` files).
  - `open.ts` accepts `argv[2]` or `CLAUDE_CODE_SESSION_ID` only when it matches its UUID regex.
  - The three checks are not the same: `hook.ts` accepts any 36 chars of `[0-9a-f-]`, `lib.ts:UUID` ignores case, `open.ts:UUID` is lowercase only. The daemon's session route is the strictest (lowercase UUID, [`packages/server/src/http.ts`](../../packages/server/src/http.ts) `route`), so an id that passes the plugin can still get a 404.
- **Tool names must match the daemon.** The daemon route accepts `tools/[a-z_]{1,40}`; widening the name check in `mcpServer.ts:handle` alone breaks tool calls.
- **Tool names.** `mcpServer.ts:handle` rejects names that do not match `/^[a-z_]{1,40}$/` with `RpcError(-32602)`.
- **Tool errors are content, not RPC errors.**
  - A failing `tools/call` returns `isError: true` content. A refused connection becomes `UNAVAILABLE`.
  - A failing `tools/list` returns `{ tools: [] }`.
  - Notifications (requests without `id`) get no reply.
- **One retry, only on `fetch failed`.** `mcpServer.ts:call` retries once, only when the error message is `fetch failed` and `ensureDaemon()` then returns true; otherwise it rethrows. A timeout, which means a hung daemon, is not retried.
- **MCP protocol versions.** `initialize` echoes the requested `protocolVersion` if it is in `SUPPORTED_VERSIONS` (`2025-06-18`, `2025-03-26`, `2024-11-05`). Otherwise it uses `2025-06-18`.
- **Fresh token.** `createApi()` without a token reads it on every call. On the very first session the token exists only after the daemon has started (`lib.ts` comment).
- **Loopback only.** All daemon URLs are `http://127.0.0.1:<PORT>` (`lib.ts:BASE`, `createApi`).

## Side Effects

- **Network.** HTTP to `127.0.0.1:<PORT>` (`lib.ts:createApi`, `lib.ts:healthy`), with a 3 s timeout per call and 800 ms for `/health`.
- **Disk reads:**
  - `~/.ainstorm/config.json` (token, `lib.ts:readToken`).
  - `~/.ainstorm/daemon.json` (`entry`, `lib.ts:ensureDaemon`).
  - `<CLAUDE_CONFIG_DIR or ~/.claude>/sessions/<ppid>.json` (`lib.ts:currentSessionId`).
  - Nothing is written to disk.
- **Process spawn.** `lib.ts:ensureDaemon` spawns `process.execPath <entry>` detached, with `stdio: 'ignore'` and `windowsHide`, then `unref()`. It then polls `/health` up to 20 times, 150 ms apart.
  - Every hook (`runHook`), an MCP call that gets a refused connection (`mcpServer.ts:call`), and `open.ts` can start the daemon this way.
- **Map state changes in the daemon** come from the hook ops listed above. A hook's stdout carries `HookOutput` JSON (`hook.ts`), which Claude Code turns into context, a block, a system message or a session title.
- **Stdio.** `mcpServer.ts:serve` reads JSON-RPC lines from stdin and writes one JSON line per response to stdout. `open.ts` writes its result with `console.log`.

## Verification

- Tests ([`plugin/test/plugin.test.ts`](../test/plugin.test.ts), vitest project `plugin` in the root [`vitest.config.ts`](../../vitest.config.ts)): `pnpm test --project plugin`
- Type-check: `pnpm --filter @ainstorm/plugin typecheck` (`tsc -p` on [`plugin/tsconfig.json`](../tsconfig.json)), or `pnpm typecheck` for the whole workspace.
- Plugin manifest and hooks: `claude plugin validate plugin`
- Live check: run `/reload-plugins` in Claude Code, then try a hook or MCP call against the running daemon.
