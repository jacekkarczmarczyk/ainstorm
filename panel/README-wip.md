# ain-panel (WIP)

A test version of a side pane for Claude Code that shows the ainstorm tasks of the current project, so the map can be
used without switching to the browser. It is a Claude Code mod (a hooks module, `hooks/register.tsx`), not part of the
`ainstorm` plugin yet.

## What it shows

Only the tasks of this session (the task's `sessionIds` hold the session's id); a session not in the map shows a hint
to run `/ainstorm:open`.

- **The header** `AIN ▾ <session name>`: a click on the name lists the project's sessions from the map (not archived, newest first, status and running task; this
  one listed dim as "(aktywna)", not clickable, as no surface has a disabled Button). A click on a session runs the
  built-in `/resume <id>` at once, which switches the conversation in place in the same terminal. A session still open
  in another terminal is not refused: two processes would then write one transcript.
- **Claude pracuje nad**: the task this session is running now (`runningTaskId`).
- **Czeka na Ciebie**: your tasks and tasks with open questions.
- Search and a filter: open, in progress, queue (Claude's todo), yours, done, all, with counts.
- The task tree: `☐`/`☑` sets the task done or back to todo; a click on the title opens the preview.
- **Nowe zadanie** at the bottom: Enter adds a task to this session (owner Claude, no parent).
- The preview opens as a second pane (Escape closes it): status, description, criteria, commits, open questions with
  answer buttons, done/reopen.

Every action is a real change in the map (`POST /api/commands`, delivered to the sessions like a change from the web
UI). The map is read every 3 s from `GET /api/snapshot`.

## How it talks to the daemon

`$.http.fetch` to `http://127.0.0.1:4477` (or `AINSTORM_PORT`) with the token the mod reads itself from
`~/.ainstorm/config.json`; the token stays in a module variable, never in `$.state`. The project is the session's own,
else the one whose `paths` contain the session's root; a folder outside the map shows a hint to run `/ainstorm:open`.

## Trying it

In a terminal session:

```
claude --plugin-dir C:/Users/Jacek/Dev/jacekkarczmarczyk/ainstorm/panel
```

or install it from the repository's local marketplace (it is listed there as `ain-panel`):

```
claude plugin install ain-panel@ainstorm-local
```

Then `/ain-panel` opens the pane (it opens by itself in a terminal of 144 columns or more).

Checks: `claude plugin validate panel`; type-check with a tsconfig that includes the engine's `claude-code.d.ts`
(the engine lays it in `panel/.claude-plugin/types/` once it has loaded the mod).

## Open points

- Not yet seen in the Claude desktop app; `Select` and the preview pane may look different there. The docs do not say
  whether `/resume` works inside a desktop Code session.
- `/resume <id>` reaches a session of another project only when exactly one other project holds that id; a session
  in another worktree resumes there.
- A task added from the pane has owner Claude and no parent; maybe it should ask for owner or parent.
- Merge into the `ainstorm` plugin once it is known whether one `hooks.json` can hold both command hooks and `modules`.
- The whole snapshot (with events) is fetched every 3 s; a smaller endpoint or the `/events` stream would be lighter.
