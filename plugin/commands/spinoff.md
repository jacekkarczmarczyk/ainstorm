---
description: Give the prompt that starts a task in a new Claude session (a spinoff of this one)
argument-hint: "<task id, e.g. AIN-123>"
---

The user wants to run the ainstorm task $ARGUMENTS in a new, short Claude session (a spinoff of this one).

1. Call `session_spinoff` with `taskId` set to that id. If no id was given, ask the user for it. If the tool refuses,
   tell the user why and stop.
2. Show the user, each in its own block to copy: the `command` (starts a new session in the project folder with the
   prompt; run it in a terminal) and the `prompt` (to paste into a new Claude session started in the project folder).
3. Say in one line that the new session registers itself in the map when the prompt arrives, and that the task stays in
   this session too. Do nothing more; do not start the task here.
