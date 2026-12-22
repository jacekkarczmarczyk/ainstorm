import { z } from 'zod';
import { EngineError, type ChangeContext, type ChangeRecord, type MapEngine } from './engine.ts';
import { continuedIn, isPendingTransfer, isSessionOpen, isSpinoffRequest, isTransfer, transferTask, transferText } from './sessions.ts';
import {
  Ask, isClosed, Owner, ProjectKey, TaskId, TaskStatus, TaskType,
  type EventType, type MapEvent, type MapSnapshot, type Project, type Session, type Task,
} from './model.ts';
import { GITHUB_REPO } from './github.ts';
import { matchProject, type PathOptions } from './paths.ts';
import { buildPrompt, newSessionCommand, parseHeader } from './prompts.ts';
import { defaultSessionTitle, shortId } from './text.ts';
import { buildTaskIndex, wouldCreateDepCycle, wouldCreateParentCycle } from './tree.ts';

/**
 * Changes made by a Claude session: through MCP tools (Claude decides) and hooks (automatic).
 * Every operation names its session; the daemon takes the session id from the MCP proxy or the hook input,
 * never from the model, so a session cannot write as another one.
 */

const Text = (max: number) => z.string().trim().min(1).max(max);
const Sha = z.string().regex(/^[0-9a-f]{7,40}$/);

const TaskFields = {
  description: z.string().max(20000).optional(),
  type: TaskType.nullable().optional(),
  areas: z.array(Text(60)).max(20).optional(),
  owner: Owner.optional(),
  ask: Ask.nullable().optional(),
  planPath: z.string().max(1000).nullable().optional(),
  planRef: z.string().max(200).nullable().optional(),
  branch: z.string().max(200).nullable().optional(),
  issue: z.string().max(100).nullable().optional(),
  pr: z.string().max(100).nullable().optional(),
  deferReason: z.object({ summary: Text(200), detail: z.string().max(5000).default('') }).nullable().optional(),
  criteria: z.array(Text(500)).max(30).optional(),
};

export const SessionOp = z.discriminatedUnion('op', [
  /**
   * A session starts (SessionStart hook) or asks to be tracked. Sessions join the map only on request: a session the map
   * already has goes on being tracked; a new one is registered only with `register` (/ainstorm:open, a prompt copied
   * from the map), otherwise the result only says which project its folder belongs to.
   */
  z.object({
    op: z.literal('start'), cwd: z.string().min(1).max(1000), source: z.enum(['startup', 'resume', 'clear', 'compact']),
    register: z.boolean().default(false),
  }),
  /** SessionEnd hook */
  z.object({ op: z.literal('end') }),
  /** UserPromptSubmit and PostToolUse hooks: the session works (and is no longer waiting) */
  z.object({ op: z.literal('active') }),
  /** Stop hook: the turn ended; the session stays "waiting" if Claude said it waits on the user */
  z.object({ op: z.literal('stop') }),
  /** The user asked to archive this session; its tasks stay as they are */
  z.object({ op: z.literal('archive') }),
  /** The user asked to restore this archived session, so it can change the map again */
  z.object({ op: z.literal('restore') }),
  /**
   * This session continues an earlier one (/ainstorm:continue), given by its id or the first 8 characters of it.
   * Without confirm only what that session is, for the user to confirm; with it, this session takes over its open
   * tasks and the task it was running, and the old session is archived.
   */
  z.object({
    op: z.literal('continue'),
    from: z.string().regex(/^[0-9a-f]{8}[0-9a-f-]{0,28}$/, 'Expected a session id or its first 8 characters'),
    confirm: z.boolean().default(false),
  }),
  /**
   * The prompt (and the shell command) that starts a task in a new session, a spinoff of this one. The task stays in this
   * session too. Only on the user's request (/ainstorm:spinoff, or asking for it in words).
   */
  z.object({ op: z.literal('spinoff'), taskId: TaskId }),
  z.object({ op: z.literal('setTitle'), title: Text(200) }),
  /**
   * SessionStart and UserPromptSubmit hooks: the name Claude Code shows for the session (null while it has none). A new
   * name there becomes the title; a title Claude Code lacks comes back as `push`, for the hook to give it to Claude Code.
   */
  z.object({ op: z.literal('claudeTitle'), title: z.string().trim().max(200).nullable() }),
  z.object({ op: z.literal('setRunning'), taskId: TaskId.nullable() }),
  /** The tasks the session takes up next, in order (the user asked for several in the conversation) */
  z.object({ op: z.literal('queue'), taskIds: z.array(TaskId).min(1).max(20) }),
  /** Claude ends its turn and waits for the user on this task (a decision, an action or approval to start) */
  z.object({ op: z.literal('wait'), taskId: TaskId }),
  /** Notification hook: Claude Code shows a permission prompt in the terminal */
  z.object({ op: z.literal('waitPermission'), tool: Text(200), detail: z.string().max(500).default('') }),
  z.object({
    op: z.literal('createTask'), title: Text(200), parentId: TaskId.nullable().optional(), fromId: TaskId.nullable().optional(), status: TaskStatus.optional(), ...TaskFields,
    /** A decision comes with its question: the options (and the question, the title by default), asked right away */
    options: z.array(Text(300)).min(2).max(20).optional(), multi: z.boolean().optional(), question: Text(5000).optional(),
  }),
  z.object({ op: z.literal('updateTask'), taskId: TaskId, expectedVersion: z.number().int().positive().optional(), title: Text(200).optional(), status: TaskStatus.optional(), parentId: TaskId.nullable().optional(), ...TaskFields }),
  z.object({ op: z.literal('link'), taskId: TaskId, dependsOn: TaskId, remove: z.boolean().default(false) }),
  /** PostToolUse hook on `git commit`, or Claude; without a task, the task the session is running */
  z.object({ op: z.literal('addCommit'), taskId: TaskId.optional(), sha: Sha, message: z.string().max(500) }),
  /** PostToolUse hook on ExitPlanMode (the user approved the plan): the plan file goes to the task the session is running */
  z.object({ op: z.literal('attachPlan'), path: z.string().trim().min(1).max(1000) }),
  z.object({ op: z.literal('addDecision'), taskId: TaskId, summary: Text(200), detail: z.string().max(5000).default('') }),
  z.object({ op: z.literal('setCriterion'), taskId: TaskId, index: z.number().int().nonnegative(), done: z.boolean() }),
  z.object({ op: z.literal('askQuestion'), taskId: TaskId, text: Text(5000), options: z.array(Text(300)).min(2).max(20).nullable().default(null), multi: z.boolean().default(false) }),
  /** The question no longer applies (e.g. after "Still relevant?"); the reason is shown to the user */
  z.object({ op: z.literal('dismissQuestion'), taskId: TaskId, questionId: Text(100), reason: Text(1000) }),
  /** A new area for the project (MCP tool with "ask" permission): only after the user agreed to it */
  z.object({ op: z.literal('createArea'), name: Text(60) }),
  /** The project's GitHub repository (MCP tool with "ask" permission); null removes it */
  z.object({ op: z.literal('setRepo'), url: z.string().regex(GITHUB_REPO, 'Expected https://github.com/<owner>/<repo>').nullable() }),
  /** The user's focus in the project (/ainstorm:focus): only on the user's request; null clears it */
  z.object({ op: z.literal('setFocus'), taskId: TaskId.nullable() }),
  /** Register a project (MCP tool with "ask" permission); the session is registered with it right away */
  z.object({ op: z.literal('createProject'), key: ProjectKey, name: Text(100), path: z.string().min(1).max(1000) }),
]);
export type SessionOp = z.infer<typeof SessionOp>;

export interface SessionOpResult {
  record: ChangeRecord;
  /** Created task id, registered project key, etc. */
  value: Record<string, unknown>;
}

// Sessions join the map only on request
const SESSION_UNKNOWN = 'This session is not tracked in ainstorm. Use the ainstorm tools only if the user wants it: they run /ainstorm:open, which adds this session to the map (and offers to register the folder as a project when it is none), or /ainstorm:continue <session id> to continue an earlier session here.';

// An archived session reads the map but changes nothing in it until the user restores it; hooks still track its state
const SESSION_ARCHIVED = 'This session is archived in ainstorm, so it cannot change the map. Tell the user what you wanted to change, and ask whether to restore the session (session_restore) and go on.';
const WHILE_ARCHIVED = new Set<SessionOp['op']>(['start', 'end', 'active', 'stop', 'waitPermission', 'claudeTitle', 'archive', 'restore']);
/** A continued session cannot be restored: the work goes on at the end of its chain */
const SESSION_CONTINUED = (next: Session) => `This session is continued in ainstorm by session „${next.title}” (${shortId(next.id)}), so it cannot change the map, `
  + 'nor be restored: the work goes on there. Tell the user what you wanted to change and that they can do it in that session.';

/** Apply one operation of a session. Throws EngineError for unknown ids, broken rules and stale versions. */
export function applySessionOp(engine: MapEngine, sessionId: string, input: unknown, paths: PathOptions = {}): SessionOpResult {
  const op = SessionOp.parse(input);
  const state = engine.state;
  const findSession = () => state.sessions.find(s => s.id === sessionId);
  if (!WHILE_ARCHIVED.has(op.op) && findSession()?.archivedAt) {
    const next = continuedIn(state.sessions, sessionId);
    throw new EngineError(next ? SESSION_CONTINUED(next) : SESSION_ARCHIVED, 'invalid');
  }
  const session = (): Session => {
    const s = findSession();
    if (!s) throw new EngineError(SESSION_UNKNOWN, 'not_found');
    return s;
  };
  /** A task of the session's project, for writing */
  const task = (id: string): Task => {
    const t = engine.task(id);
    if (t.projectKey !== session().projectKey) throw new EngineError(`${id} belongs to another project`, 'invalid');
    if (t.archivedAt !== null) throw new EngineError(`${id} is deleted`, 'invalid');
    return t;
  };
  /** Areas must be known to the project; a new one is proposed to the user and added with area_create */
  const checkAreas = (areas: readonly string[] | undefined) => {
    if (!areas?.length) return;
    const known = projectAreas(state, session().projectKey);
    const unknown = areas.filter(a => !known.includes(a));
    if (unknown.length) {
      throw new EngineError(`Unknown area: ${unknown.join(', ')}. Known areas: ${known.join(', ') || 'none yet'}. `
        + 'Use a known one, or propose the new area to the user and add it with area_create.', 'invalid');
    }
  };
  const join = (ctx: ChangeContext, t: Task) => {
    if (!t.sessionIds.includes(sessionId)) t.sessionIds.push(sessionId);
    ctx.task(t);
  };
  const run = <R extends Record<string, unknown>>(actor: 'claude' | 'hook', work: (ctx: ChangeContext) => R): SessionOpResult => {
    const { record, result } = engine.record(sessionId, actor, work);
    return { record, value: result };
  };

  switch (op.op) {
    case 'start': {
      const existing = findSession();
      const project = existing ? state.projects.find(p => p.key === existing.projectKey) : matchProject(op.cwd, state.projects, paths);
      if (!project) return { record: emptyRecord(), value: { project: null, tracked: false } };
      if (!existing && !op.register) return { record: emptyRecord(), value: { project: project.key, tracked: false } };
      return run('hook', ctx => {
        const s = existing ?? newSession(state, sessionId, project.key, ctx.now);
        s.status = 'active';
        s.waiting = null;
        if (op.source === 'compact') s.compactions += 1;
        ctx.session(s);
        return { project: project.key, tracked: true, created: !existing };
      });
    }
    case 'end':
      return run('hook', ctx => {
        const s = session();
        s.status = 'ended';
        s.waiting = null;
        // A spinoff that ends with all its tasks closed has nothing left to do: it archives itself
        const mine = state.tasks.filter(t => t.archivedAt === null && t.sessionIds.includes(s.id));
        if (s.spawnedFrom !== null && s.archivedAt === null && mine.length > 0 && mine.every(t => isClosed(t.status))) s.archivedAt = ctx.now;
        ctx.session(s);
        return {};
      });
    case 'active':
      return run('hook', ctx => {
        const s = session();
        s.status = 'active';
        s.waiting = null;
        ctx.session(s);
        return {};
      });
    case 'stop':
      return run('hook', ctx => {
        const s = session();
        // A turn cannot end while a permission prompt is open: it was answered (a refusal runs no tool, so
        // PostToolUse never cleared it). Waiting on a task of the user's lasts beyond the turn.
        if (s.waiting?.kind === 'permission') s.waiting = null;
        s.status = s.waiting ? 'waiting' : 'idle';
        ctx.session(s);
        return { status: s.status };
      });
    case 'archive':
      return run('claude', ctx => {
        const s = session();
        s.archivedAt ??= ctx.now;
        ctx.session(s);
        // Tasks of the session still open, for Claude to name to the user
        const open = state.tasks.filter(t => t.sessionIds.includes(s.id) && t.archivedAt === null && !isClosed(t.status)).map(t => t.id);
        return { archived: true, openTasks: open };
      });
    case 'restore': {
      const next = continuedIn(state.sessions, sessionId);
      if (next) throw new EngineError(SESSION_CONTINUED(next), 'invalid');
      return run('claude', ctx => {
        const s = session();
        s.archivedAt = null;
        ctx.session(s);
        return { archived: false };
      });
    }
    case 'continue': {
      const matches = state.sessions.filter(s => s.id.startsWith(op.from));
      if (matches.length === 0) throw new EngineError(`No session ${op.from} in the map`, 'not_found');
      if (matches.length > 1) throw new EngineError(`${op.from} matches ${matches.length} sessions; give more of its id`, 'invalid');
      const old = matches[0]!;
      const existing = findSession();
      if (old.id === sessionId) throw new EngineError('This is that session; continue it from a new Claude Code session', 'invalid');
      // One line of work: a session is continued once, and a session continues one session
      const next = state.sessions.find(s => s.continuedFrom === old.id);
      if (next && next.id !== sessionId) {
        throw new EngineError(`„${old.title}” is already continued in „${next.title}” (${shortId(next.id)}); continue that one`, 'invalid');
      }
      if (existing?.continuedFrom && existing.continuedFrom !== old.id) {
        throw new EngineError(`This session already continues session ${shortId(existing.continuedFrom)}`, 'invalid');
      }
      if (existing && existing.projectKey !== old.projectKey) {
        throw new EngineError(`„${old.title}” belongs to project ${old.projectKey}, this session to ${existing.projectKey}`, 'invalid');
      }
      // Closed tasks stay with the old session; changes to them reach this one through the continuation
      const open = state.tasks.filter(t => t.sessionIds.includes(old.id) && t.archivedAt === null && !isClosed(t.status));
      const running = open.find(t => t.id === old.runningTaskId) ?? null;
      const about = {
        session: old.id, title: old.title, project: old.projectKey, openTasks: open.length,
        running: running ? `${running.id} ${running.title}` : null,
      };
      if (!op.confirm) return { record: emptyRecord(), value: { ...about, confirmed: false } };
      return run('claude', ctx => {
        const s = existing ?? newSession(state, sessionId, old.projectKey, ctx.now);
        if (s.title === defaultSessionTitle(s.id)) s.title = old.title;
        s.status = 'active';
        s.continuedFrom = old.id;
        if (running) s.runningTaskId = running.id;
        ctx.session(s);
        open.forEach(t => join(ctx, t));
        old.archivedAt ??= ctx.now;
        if (old.waiting) {
          old.waiting = null;
          old.status = 'idle';
        }
        ctx.session(old);
        return { ...about, confirmed: true };
      });
    }
    case 'spinoff': {
      const s = session();
      const t = task(op.taskId);
      const project = state.projects.find(p => p.key === s.projectKey)!;
      const record = engine.execute({ type: 'requestSpinoff', taskId: t.id, sessionId }, undefined, 'claude');
      const prompt = buildPrompt({ kind: 'spinOff', task: t, from: s }, record.changeId, { sessionId: null, projectName: project.name });
      const command = newSessionCommand(prompt, 'posix', { projectPath: project.paths[0] ?? null, pluginDir: '' });
      return { record, value: { prompt, command } };
    }
    case 'setTitle': {
      const s = session();
      // The name in Claude Code wins: the user changes it there
      if (s.claudeTitle !== null && op.title !== s.claudeTitle) {
        throw new EngineError(`Claude Code names this session „${s.claudeTitle}”, and that name is its title in the map. `
          + 'Keep it, or suggest the user rename the session with /rename <title>.', 'invalid');
      }
      return run('claude', ctx => {
        s.title = op.title;
        ctx.session(s);
        return {};
      });
    }
    case 'claudeTitle': {
      const s = findSession();
      if (!s) return { record: emptyRecord(), value: { push: null } };
      const title = op.title || null;
      // Claude Code has no name for the session: it gets the title of the map, once it has one
      const push = title === null && s.title !== defaultSessionTitle(s.id) ? s.title : null;
      if (s.claudeTitle === title && (title === null || s.title === title)) return { record: emptyRecord(), value: { push } };
      return run('hook', ctx => {
        s.claudeTitle = title;
        if (title !== null) s.title = title;
        ctx.session(s);
        return { push };
      });
    }
    case 'setRunning':
      return run('claude', ctx => {
        const s = session();
        if (op.taskId !== null) join(ctx, task(op.taskId));
        s.runningTaskId = op.taskId;
        ctx.session(s);
        if (op.taskId !== null) ctx.log({ taskId: op.taskId, type: 'run', text: 'running', delivery: null });
        return {};
      });
    case 'queue': {
      const tasks = [...new Set(op.taskIds)].map(task);
      return run('claude', ctx => {
        // One "queued" event per task, in order; the map shows them like a Run queue until the session starts each
        tasks.forEach((t, i) => { join(ctx, t); ctx.log({ taskId: t.id, type: 'run', text: `queued ${i + 1}/${tasks.length}`, delivery: null }); });
        return {};
      });
    }
    case 'wait':
      return run('claude', ctx => {
        const s = session();
        const t = task(op.taskId);
        join(ctx, t);
        s.waiting = { kind: 'task', taskId: t.id, since: ctx.now };
        s.status = 'waiting';
        ctx.session(s);
        ctx.log({ taskId: t.id, type: 'wait', text: t.title, delivery: null });
        return {};
      });
    case 'waitPermission':
      return run('hook', ctx => {
        const s = session();
        s.waiting = { kind: 'permission', tool: op.tool, detail: op.detail, since: ctx.now };
        s.status = 'waiting';
        ctx.session(s);
        return {};
      });
    case 'createTask': {
      const s = session();
      for (const ref of [op.parentId, op.fromId]) if (ref) task(ref);
      checkAreas(op.areas);
      return run('claude', ctx => {
        const id = nextTaskId(state.tasks, s.projectKey);
        const deferred = op.deferReason ? 'deferred' : undefined;
        const t: Task = {
          id, projectKey: s.projectKey, title: op.title, description: op.description ?? '', status: op.status ?? deferred ?? 'todo',
          type: op.type ?? null, areas: op.areas ?? [], owner: op.owner ?? 'claude', ask: op.ask ?? null,
          parentId: op.parentId ?? null, fromId: op.fromId ?? null, deps: [], planPath: op.planPath ?? null, planRef: op.planRef ?? null,
          branch: op.branch ?? null, issue: op.issue ?? null, pr: op.pr ?? null, deferReason: op.deferReason ?? null,
          criteria: (op.criteria ?? []).map(text => ({ text, done: false })), decisions: [], commits: [], sessionIds: [sessionId],
          questions: [], archivedAt: null, createdAt: ctx.now, updatedAt: ctx.now, version: 0,
        };
        // A subtask of a task the spinoff works on belongs to its parent session too, which sees it in its own tree
        const parent = op.parentId ? engine.task(op.parentId) : null;
        if (s.spawnedFrom && parent?.sessionIds.includes(s.spawnedFrom)) t.sessionIds.push(s.spawnedFrom);
        state.tasks.push(t);
        ctx.task(t);
        ctx.log({ taskId: id, type: t.status === 'deferred' ? 'defer' : 'create', text: t.title, delivery: null });
        if (op.options) {
          const text = op.question ?? op.title;
          t.questions.push({ id: 'q1', sessionId, text, options: op.options, multi: op.multi ?? false, askedAt: ctx.now, answer: null, dismissed: null });
          // As with question_ask: a proposal with its question on the table is the user's decision
          if (t.owner === 'claude' && t.ask === 'proposal') {
            t.owner = 'me';
            t.ask = 'decision';
          }
          ctx.log({ taskId: id, type: 'wait', text, delivery: null });
          return { taskId: id, questionId: 'q1' };
        }
        // A bare yes/no is vague for most decisions: say so while the session can still add the question
        if (t.owner === 'me' && t.ask === 'decision') {
          return { taskId: id, warning: `${id} is a decision without a question. Ask it now with question_ask (taskId ${id}) and options, each one clear course, so the user's answer is unambiguous.` };
        }
        return { taskId: id };
      });
    }
    case 'updateTask': {
      const t = task(op.taskId);
      checkAreas(op.areas?.filter(a => !t.areas.includes(a)));
      if (op.expectedVersion !== undefined && op.expectedVersion !== t.version) {
        throw new EngineError(`${t.id} changed meanwhile (version ${t.version}, expected ${op.expectedVersion}); read it again`, 'conflict');
      }
      if (op.parentId !== undefined) {
        if (op.parentId !== null) task(op.parentId);
        if (wouldCreateParentCycle(buildTaskIndex(state.tasks), t.id, op.parentId)) throw new EngineError(`${t.id} cannot be moved under its own subtask`, 'invalid');
      }
      return run('claude', ctx => {
        const from = t.status;
        const { op: _op, taskId: _id, expectedVersion: _v, criteria, ...fields } = op;
        Object.assign(t, Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)));
        if (criteria) t.criteria = criteria.map(text => ({ text, done: t.criteria.find(c => c.text === text)?.done ?? false }));
        if (op.deferReason && op.status === undefined) t.status = 'deferred';
        join(ctx, t);
        if (t.status !== from) {
          ctx.log({ taskId: t.id, type: statusEvent(t.status), text: `${from} → ${t.status}`, delivery: null });
          if (isClosed(t.status)) engine.resolveWaiting(t).forEach(ctx.session);
        }
        // Done with unticked criteria looks unfinished in the map: tell Claude, which can tick them or reopen
        const unticked = t.status === 'done' ? t.criteria.filter(c => !c.done).map(c => c.text) : [];
        return unticked.length
          ? { version: t.version, warning: `${t.id} is done but these "done when" criteria are not ticked: ${unticked.join('; ')}. Tick the ones you verified with criterion_set.` }
          : { version: t.version };
      });
    }
    case 'link': {
      const t = task(op.taskId);
      task(op.dependsOn);
      if (!op.remove && wouldCreateDepCycle(buildTaskIndex(state.tasks), t.id, op.dependsOn)) {
        throw new EngineError(`${t.id} → ${op.dependsOn} would make a dependency cycle`, 'invalid');
      }
      return run('claude', ctx => {
        t.deps = op.remove ? t.deps.filter(d => d !== op.dependsOn) : [...new Set([...t.deps, op.dependsOn])];
        join(ctx, t);
        return {};
      });
    }
    case 'addCommit': {
      const s = session();
      const taskId = op.taskId ?? s.runningTaskId;
      if (!taskId) return { record: emptyRecord(), value: { attached: false } };
      const t = task(taskId);
      if (t.commits.some(c => c.sha === op.sha)) return { record: emptyRecord(), value: { attached: false } };
      return run(op.taskId ? 'claude' : 'hook', ctx => {
        t.commits.push({ sha: op.sha, message: op.message, state: 'live', intoSha: null, note: null });
        join(ctx, t);
        ctx.log({ taskId: t.id, type: 'commit', text: `${op.sha.slice(0, 9)} ${op.message}`.trim(), delivery: null });
        return { attached: true, taskId: t.id };
      });
    }
    case 'attachPlan': {
      const s = session();
      if (!s.runningTaskId) return { record: emptyRecord(), value: { attached: false } };
      const t = task(s.runningTaskId);
      if (t.planPath === op.path) return { record: emptyRecord(), value: { attached: false, taskId: t.id } };
      return run('hook', ctx => {
        t.planPath = op.path;
        join(ctx, t);
        return { attached: true, taskId: t.id };
      });
    }
    case 'addDecision': {
      const t = task(op.taskId);
      return run('claude', ctx => {
        t.decisions.push({ at: ctx.now, summary: op.summary, detail: op.detail });
        join(ctx, t);
        return {};
      });
    }
    case 'setCriterion': {
      const t = task(op.taskId);
      const criterion = t.criteria[op.index];
      if (!criterion) throw new EngineError(`${t.id} has no criterion ${op.index}`, 'not_found');
      return run('claude', ctx => {
        criterion.done = op.done;
        join(ctx, t);
        return {};
      });
    }
    case 'askQuestion': {
      const t = task(op.taskId);
      return run('claude', ctx => {
        const id = `q${t.questions.length + 1}`;
        t.questions.push({ id, sessionId, text: op.text, options: op.options, multi: op.multi, askedAt: ctx.now, answer: null, dismissed: null });
        // The proposal is on the table: from now on the task waits for the user's decision
        if (t.owner === 'claude' && t.ask === 'proposal') {
          t.owner = 'me';
          t.ask = 'decision';
        }
        join(ctx, t);
        ctx.log({ taskId: t.id, type: 'wait', text: op.text, delivery: null });
        return { questionId: id };
      });
    }
    case 'dismissQuestion': {
      const t = task(op.taskId);
      const question = engine.question(t, op.questionId);
      if (question.answer || question.dismissed) throw new EngineError(`Question ${question.id} is already closed`, 'invalid');
      return run('claude', ctx => {
        question.dismissed = { at: ctx.now, reason: op.reason };
        join(ctx, t);
        ctx.log({ taskId: t.id, type: 'answer', text: `closed: ${op.reason}`, delivery: null });
        return {};
      });
    }
    case 'createArea': {
      const s = session();
      const project = state.projects.find(p => p.key === s.projectKey)!;
      if (projectAreas(state, project.key).includes(op.name)) return { record: emptyRecord(), value: { area: op.name, created: false } };
      return run('claude', ctx => {
        project.areas = [...project.areas, op.name];
        ctx.project(project);
        return { area: op.name, created: true };
      });
    }
    case 'setRepo': {
      const s = session();
      const project = state.projects.find(p => p.key === s.projectKey)!;
      return run('claude', ctx => {
        project.repoUrl = op.url;
        ctx.project(project);
        return { repoUrl: project.repoUrl };
      });
    }
    case 'setFocus': {
      const s = session();
      const project = state.projects.find(p => p.key === s.projectKey)!;
      const t = op.taskId === null ? null : task(op.taskId);
      return run('claude', ctx => {
        project.focusTaskId = t?.id ?? null;
        ctx.project(project);
        if (t) ctx.log({ taskId: t.id, type: 'focus', text: 'project focus', delivery: null });
        return { focus: project.focusTaskId };
      });
    }
    case 'createProject': {
      if (state.projects.some(p => p.key === op.key)) throw new EngineError(`Project ${op.key} already exists`, 'invalid');
      return run('claude', ctx => {
        const project: Project = { key: op.key, name: op.name, paths: [op.path], focusTaskId: null, areas: [], repoUrl: null };
        state.projects.push(project);
        ctx.project(project);
        const s = findSession() ?? newSession(state, sessionId, project.key, ctx.now);
        s.status = 'active';
        ctx.session(s);
        return { project: project.key };
      });
    }
  }
}

/**
 * Changes from the UI the session has not seen yet, as events. Marks them delivered to this session,
 * so each change reaches the session once (via a hook's additional context).
 */
export function takeDeliveries(engine: MapEngine, sessionId: string): { events: MapEvent[]; record: ChangeRecord } {
  const { record, result } = engine.record(sessionId, 'hook', ctx => {
    const due = engine.state.events.filter(e => e.delivery?.state === 'pending'
      && e.delivery.sessionIds.includes(sessionId) && !e.delivery.deliveredTo.includes(sessionId));
    due.forEach(e => markDelivered(ctx, e, sessionId));
    return due;
  });
  return { events: result, record };
}

function markDelivered(ctx: ChangeContext, e: MapEvent, sessionId: string) {
  const delivery = e.delivery!;
  if (!delivery.deliveredTo.includes(sessionId)) delivery.deliveredTo.push(sessionId);
  if (delivery.sessionIds.every(id => delivery.deliveredTo.includes(id))) delivery.state = 'delivered';
  ctx.event(e);
}

/** `spinoff`: the prompt made this session the spinoff of another (it gets the map context along with its first prompt) */
export type PromptCheck = { block: null; record: ChangeRecord; spinoff?: true } | { block: string; record: ChangeRecord };

/**
 * UserPromptSubmit: a prompt copied from the UI carries a header naming its change and target.
 * Blocks it when pasted into another session or project, twice, or after the change was undone.
 * A message without the header is an ordinary prompt and passes. A session not in the map is checked against the
 * project of its folder (`place`).
 *
 * Tasks moved to a session not chosen yet (transferTasks without a target) move here, to the session the prompt is
 * pasted into; one not in the map yet is added to it. The source session learns it with its next hook.
 */
export function checkPrompt(engine: MapEngine, sessionId: string, prompt: string, place?: { cwd: string; paths?: PathOptions }): PromptCheck {
  const header = parseHeader(prompt);
  const pass = (): PromptCheck => ({ block: null, record: emptyRecord() });
  if (!header) return pass();
  const state = engine.state;
  const session = state.sessions.find(s => s.id === sessionId);
  const project = session
    ? state.projects.find(p => p.key === session.projectKey)
    : (place?.cwd ? matchProject(place.cwd, state.projects, place.paths) ?? undefined : undefined);
  const block = (reason: string): PromptCheck => ({ block: `ainstorm: ${reason}`, record: emptyRecord() });

  if (header.sessionShort !== null && header.sessionShort !== shortId(sessionId)) {
    const target = state.sessions.find(s => shortId(s.id) === header.sessionShort);
    return block(`this prompt is for another session${target ? ` („${target.title}”, ${header.sessionShort})` : ` (${header.sessionShort})`}. Paste it there.`);
  }
  if (project && header.projectName !== project.name) return block(`this prompt is for project ${header.projectName}, this session works in ${project.name}.`);
  const events = state.events.filter(e => e.changeId === header.changeId);
  if (events.length === 0) {
    const fate = engine.changeFate(header.changeId);
    if (fate === 'undone') return block(`change #${header.changeId} was undone in the map, so there is nothing to do.`);
    if (fate === 'unconfirmed') {
      return block(`change #${header.changeId} was never confirmed in the map: its dialog was closed without confirming, so nothing changed. `
        + 'Make the change again in the map, confirm it, and paste the new prompt.');
    }
    return block(`change #${header.changeId} does not exist in the map.`);
  }
  if (events.every(e => e.delivery?.deliveredTo.includes(sessionId))) return block(`change #${header.changeId} was already delivered to this session.`);
  if (header.sessionShort === null && events.some(isSpinoffRequest)) return claimSpinoff(engine, sessionId, events, project, block);
  if (header.sessionShort === null && events.some(e => e.type === 'session')) return claimTransfer(engine, sessionId, events, project, block);

  const { record } = engine.record(sessionId, 'hook', ctx => {
    for (const e of events) {
      if (!e.delivery) continue;
      if (!e.delivery.sessionIds.includes(sessionId)) e.delivery.sessionIds.push(sessionId);
      markDelivered(ctx, e, sessionId);
      // A move gives a prompt only to the session taking the tasks over: the one they left learns it with its next hook
      if (isTransfer(e) && e.delivery.state === 'copied') e.delivery.state = 'pending';
    }
  });
  return { block: null, record };
}

/**
 * The prompt of a move into a session not chosen yet, pasted here: the tasks move to this session, which is added to
 * the map when it is not in it yet. Once taken over, the prompt is refused anywhere else.
 */
function claimTransfer(
  engine: MapEngine, sessionId: string, events: MapEvent[], project: Project | undefined, block: (reason: string) => PromptCheck,
): PromptCheck {
  const state = engine.state;
  const claimedBy = events.find(e => !isPendingTransfer(e))?.delivery?.deliveredTo.find(id => id !== sessionId);
  if (claimedBy) {
    const by = state.sessions.find(s => s.id === claimedBy);
    return block(`these tasks were already taken over by session ${by ? `„${by.title}” (${shortId(by.id)})` : shortId(claimedBy)}.`);
  }
  const fromId = events[0]!.delivery!.sessionIds[0]!;
  const from = engine.session(fromId);
  if (fromId === sessionId) return block('these tasks come from this session. Paste the prompt into the Claude session that should take them over.');
  if (!project) return block('this folder belongs to no project in the map. Paste the prompt into a Claude session started in the project folder.');
  if (project.key !== from.projectKey) return block(`these tasks belong to project ${from.projectKey}, this session works in ${project.key}.`);
  const existing = state.sessions.find(s => s.id === sessionId);
  if (existing?.archivedAt) return block('this session is archived in the map. Restore it first, or paste the prompt into another session.');

  const { record } = engine.record(sessionId, 'hook', ctx => {
    const s = existing ?? newSession(state, sessionId, project.key, ctx.now);
    ctx.session(s);
    const sourceOpen = isSessionOpen(from);
    for (const e of events) {
      const t = engine.task(e.taskId);
      transferTask(t, from.id, s.id);
      ctx.task(t);
      if (from.runningTaskId === t.id) from.runningTaskId = null;
      e.text = transferText(from, s);
      // This session has the prompt; the source learns it with its next hook
      e.delivery = { state: sourceOpen ? 'pending' : 'delivered', sessionIds: sourceOpen ? [from.id, s.id] : [s.id], deliveredTo: [s.id] };
      ctx.event(e);
    }
    ctx.session(from);
  });
  return { block: null, record };
}

/**
 * The prompt of a spinoff, pasted into a new session: this session is added to the map (when it is not in it yet) as a
 * spinoff of the session that asked, and joins the task, which stays in the parent too. Once taken, the prompt is
 * refused anywhere else.
 */
function claimSpinoff(
  engine: MapEngine, sessionId: string, events: MapEvent[], project: Project | undefined, block: (reason: string) => PromptCheck,
): PromptCheck {
  const state = engine.state;
  const event = events.find(isSpinoffRequest)!;
  const claimedBy = event.delivery?.deliveredTo.find(id => id !== sessionId);
  if (claimedBy) {
    const by = state.sessions.find(s => s.id === claimedBy);
    return block(`this spinoff was already taken by session ${by ? `„${by.title}” (${shortId(by.id)})` : shortId(claimedBy)}.`);
  }
  const fromId = event.delivery!.sessionIds[0]!;
  if (fromId === sessionId) return block('this prompt starts a new session. Paste it into a new Claude session started in the project folder.');
  const from = engine.session(fromId);
  if (!project) return block('this folder belongs to no project in the map. Paste the prompt into a Claude session started in the project folder.');
  if (project.key !== from.projectKey) return block(`this task belongs to project ${from.projectKey}, this session works in ${project.key}.`);
  const existing = state.sessions.find(s => s.id === sessionId);
  if (existing?.archivedAt) return block('this session is archived in the map. Restore it first, or paste the prompt into a new session.');
  if (existing && existing.spawnedFrom === null && existing.runningTaskId !== null) {
    return block('this session already works on a task. Paste the prompt into a new Claude session.');
  }

  const { record } = engine.record(sessionId, 'hook', ctx => {
    const s = existing ?? newSession(state, sessionId, project.key, ctx.now);
    s.spawnedFrom = from.id;
    s.runningTaskId = event.taskId;
    ctx.session(s);
    const t = engine.task(event.taskId);
    if (!t.sessionIds.includes(s.id)) t.sessionIds.push(s.id);
    ctx.task(t);
    // A spinoff is a session of one task (a spinoff is requested for one): named after it, unless it already has a name
    if (s.title === defaultSessionTitle(s.id) && s.claudeTitle === null) s.title = `${t.id} ${t.title}`.slice(0, 200);
    event.text = `spinoff of „${from.title}”: „${s.title}”`;
    event.delivery = { state: 'delivered', sessionIds: [s.id], deliveredTo: [s.id] };
    ctx.event(event);
  });
  return { block: null, record, spinoff: true };
}

function newSession(state: MapEngine['state'], id: string, projectKey: string, now: string): Session {
  const session: Session = {
    id, projectKey, title: defaultSessionTitle(id), status: 'active', startedAt: now, archivedAt: null,
    runningTaskId: null, waiting: null, note: null, compactions: 0, continuedFrom: null, claudeTitle: null, spawnedFrom: null,
  };
  state.sessions.push(session);
  return session;
}

/** Areas known to a project: registered ones and those its tasks already use, sorted. */
export function projectAreas(state: MapSnapshot, projectKey: string): string[] {
  const registered = state.projects.find(p => p.key === projectKey)?.areas ?? [];
  const used = state.tasks.filter(t => t.projectKey === projectKey && t.archivedAt === null).flatMap(t => t.areas);
  return [...new Set([...registered, ...used])].sort((a, b) => a.localeCompare(b));
}

/** Next free number in the project, counting deleted tasks too, so ids are never reused. */
export function nextTaskId(tasks: readonly Task[], projectKey: string): string {
  const prefix = `${projectKey}-`;
  const max = Math.max(0, ...tasks.filter(t => t.id.startsWith(prefix)).map(t => Number(t.id.slice(prefix.length))));
  return `${prefix}${max + 1}`;
}

const emptyRecord = (): ChangeRecord => ({ changeId: null, taskIds: [], sessionIds: [], projectKeys: [], addedEventIds: [], removedEventIds: [], updatedEventIds: [] });
const statusEvent = (to: Task['status']): EventType => (to === 'done' ? 'done' : to === 'dropped' ? 'drop' : to === 'deferred' ? 'defer' : to === 'blocked' ? 'block' : 'status');
