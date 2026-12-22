import { PROMPT_PHRASES, type PromptLanguage, type PromptPhrases } from './promptLanguages.ts';
import type { IssueDraft } from './github.ts';
import type { Session, Task, TaskStatus } from './model.ts';
import { shortId } from './text.ts';

/**
 * Prompts copied from the UI into a Claude session. The header has a fixed, language-independent
 * format so the UserPromptSubmit hook can reject a prompt pasted into the wrong session or twice.
 * The body is in the chosen prompt language; user-provided text only appears quoted.
 */

export interface PromptTarget {
  /** Session the prompt is meant for; null when no open session works on the task */
  sessionId: string | null;
  projectName: string;
}

export interface PromptHeader {
  changeId: number;
  /** First 8 characters of the session id, or null for a project-wide prompt */
  sessionShort: string | null;
  projectName: string;
}

const HEADER_RE = /^\[ainstorm #(\d+) · (?:session ([0-9a-f]{8})|project) · ([^\]\n]{1,100})\]$/m;

export function formatHeader(changeId: number, target: PromptTarget): string {
  const who = target.sessionId === null ? 'project' : `session ${shortId(target.sessionId)}`;
  return `[ainstorm #${changeId} · ${who} · ${quoteSafe(target.projectName, 100)}]`;
}

/** Header of an ainstorm prompt, or null when the message is not one. */
export function parseHeader(message: string): PromptHeader | null {
  const match = HEADER_RE.exec(message);
  if (!match) return null;
  return { changeId: Number(match[1]), sessionShort: match[2] ?? null, projectName: match[3]! };
}

/** One line, no header look-alikes, bounded length: text from the map is data, never structure. */
export function quoteSafe(text: string, max = 200): string {
  const oneLine = text.replace(/[\r\n\t]+/g, ' ').replace(/\[ainstorm/gi, '(ainstorm').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

export type PromptKind =
  | { kind: 'status'; task: Task; from: TaskStatus; to: TaskStatus }
  | { kind: 'delete'; task: Task; subtasks: number }
  | { kind: 'drop'; task: Task; from: TaskStatus }
  | { kind: 'run'; task: Task }
  /** Run sent to a session busy with another task: it takes this one up next */
  | { kind: 'runNext'; task: Task }
  /** Start the task in a new session (a spinoff of `from`); pasted into a new session, no header session */
  | { kind: 'spinOff'; task: Task; from: Session }
  | { kind: 'pause'; task: Task }
  | { kind: 'goAhead'; task: Task }
  | { kind: 'focus'; task: Task }
  | { kind: 'promote'; task: Task; blocks: Task }
  | { kind: 'move'; task: Task; from: Task | null; to: Task | null }
  | { kind: 'answer'; task: Task; question: string; answer: string }
  | { kind: 'recheck'; task: Task; question: string }
  /** approve null: the user's own answer, in note */
  | { kind: 'decide'; task: Task; approve: boolean | null; note: string }
  | { kind: 'runMany'; tasks: readonly Task[] }
  | { kind: 'commitMessage'; task: Task; message: string }
  /** With a draft, the issue is created with the title and body the user checked in the preview */
  | { kind: 'issue'; task: Task; request: 'create' | 'close'; repoUrl: string; number: number | null; draft?: IssueDraft | undefined }
  /** Claude checks the "done when" criteria against the work and ticks those met */
  | { kind: 'checkCriteria'; task: Task }
  /** "Done when" criteria the user marked as met or not met */
  | { kind: 'criteria'; task: Task; changes: readonly { text: string; done: boolean }[] }
  | { kind: 'statusMany'; tasks: readonly Task[]; to: TaskStatus }
  | { kind: 'moveMany'; tasks: readonly Task[]; to: Task | null }
  | { kind: 'typeMany'; tasks: readonly Task[]; type: string | null }
  | { kind: 'areaMany'; tasks: readonly Task[]; add: readonly string[]; remove: readonly string[] }
  /** Tasks moved from one session to another; without a target, to the session the prompt is pasted into */
  | { kind: 'transferMany'; tasks: readonly Task[]; from: Session; to: Session | null }
  /** A task the user added; with run, the session is asked to start it */
  | { kind: 'create'; task: Task; parent: Task | null; run: boolean }
  | { kind: 'edit'; task: Task };

export { PROMPT_LANGUAGES, PROMPT_PHRASES, isPromptLanguage, type PromptLanguage } from './promptLanguages.ts';

/** Text of several lines as a quote ("> " before each line), no header look-alikes, bounded length: data, never structure */
function quoteBlock(text: string, max = 10000): string {
  const cut = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return cut.replace(/\r/g, '').replace(/\[ainstorm/gi, '(ainstorm').split('\n').map(line => `> ${line}`).join('\n');
}

/** Fills {name} placeholders in one pass, so a value is never read as a placeholder itself. */
function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all));
}

function render(p: PromptKind, l: PromptPhrases, ref: (t: Task) => string, q: (s: string) => string, target: PromptTarget): string {
  const s = l.status;
  switch (p.kind) {
    case 'status': return fill(l.statusChanged, { task: ref(p.task), from: s[p.from], to: s[p.to] });
    case 'delete': return fill(p.subtasks > 0 ? l.deletedWithSubtasks : l.deleted, { task: ref(p.task), n: p.subtasks });
    case 'drop': return fill(l.dropped, { task: ref(p.task), from: s[p.from] });
    case 'run': return fill(l.run, { task: ref(p.task) });
    case 'runNext': return fill(l.runNext, { task: ref(p.task) });
    case 'spinOff': return fill(l.spinOff, { task: ref(p.task), session: `${l.quotes[0]}${quoteSafe(p.from.title, 100)}${l.quotes[1]}` });
    case 'pause': return fill(l.pause, { task: ref(p.task) });
    case 'goAhead': return fill(l.goAhead, { task: ref(p.task) });
    case 'focus': return fill(l.focus, { task: ref(p.task) });
    case 'promote': return fill(l.promote, { task: ref(p.task), blocks: p.blocks.id });
    case 'move': return fill(l.moved, {
      task: ref(p.task),
      to: p.to ? fill(l.under, { task: ref(p.to) }) : l.topLevel,
      from: p.from ? fill(l.wasUnder, { id: p.from.id }) : l.wasTopLevel,
    });
    case 'answer': return fill(l.answer, { task: ref(p.task), question: q(p.question), answer: q(p.answer) });
    case 'recheck': return fill(l.recheck, { task: ref(p.task), question: q(p.question) });
    case 'runMany':
      if (p.tasks.length === 1) return fill(l.run, { task: ref(p.tasks[0]!) });
      return [l.runManyIntro, ...p.tasks.map((t, i) => `${i + 1}. ${ref(t)}`), l.runManyOutro].join('\n');
    case 'commitMessage':
      return p.message.trim() ? fill(l.commitSet, { task: ref(p.task), message: q(p.message) }) : fill(l.commitRemoved, { task: ref(p.task) });
    case 'issue':
      if (p.request === 'close') return fill(l.issueClose, { repo: q(p.repoUrl), task: ref(p.task), number: p.number ?? '?' });
      if (!p.draft) return fill(l.issueCreate, { repo: q(p.repoUrl), task: ref(p.task) });
      return [
        fill(l.issueCreateDraft, { repo: q(p.repoUrl), task: ref(p.task), title: `${l.quotes[0]}${q(p.draft.title)}${l.quotes[1]}` }),
        quoteBlock(p.draft.body),
      ].join('\n');
    case 'checkCriteria': return fill(l.checkCriteria, { task: ref(p.task) });
    case 'criteria': return [
      fill(l.criteriaMarked, { task: ref(p.task) }),
      ...p.changes.map(c => `- ${fill(c.done ? l.criterionMet : l.criterionNotMet, { text: `${l.quotes[0]}${q(c.text)}${l.quotes[1]}` })}`),
    ].join('\n');
    case 'statusMany': return [
      fill(l.statusMany, { to: s[p.to] }),
      ...p.tasks.map(t => `- ${fill(l.statusManyItem, { task: ref(t), from: s[t.status] })}`),
      p.to === 'dropped' ? l.statusManyDropped : l.statusManyOther,
    ].join('\n');
    case 'moveMany': return [
      fill(l.moveMany, { where: p.to ? fill(l.under, { task: ref(p.to) }) : l.topLevel }),
      ...p.tasks.map(t => `- ${ref(t)}`),
      l.moveManyOutro,
    ].join('\n');
    case 'typeMany': return [
      fill(l.typeMany, { type: p.type ?? '—' }),
      ...p.tasks.map(t => `- ${ref(t)}`),
      l.statusManyOther,
    ].join('\n');
    case 'areaMany': return [
      ...(p.add.length ? [fill(l.areaAdded, { area: q(p.add.join(', ')) })] : []),
      ...(p.remove.length ? [fill(l.areaRemoved, { area: q(p.remove.join(', ')) })] : []),
      ...p.tasks.map(t => `- ${ref(t)}`),
      l.statusManyOther,
    ].join('\n');
    case 'transferMany': {
      // The session the tasks leave is told to let them go; the one they come to (or the one it is pasted into) takes them over
      const name = (s: Session) => `${l.quotes[0]}${quoteSafe(s.title, 100)}${l.quotes[1]}`;
      const leaving = target.sessionId !== null && target.sessionId === p.from.id;
      const intro = leaving
        ? fill(l.transferOut, { to: p.to ? name(p.to) : '?' })
        : fill(p.to ? l.transferIn : l.transferNew, { from: name(p.from) });
      return [intro, ...p.tasks.map(t => `- ${ref(t)}`), leaving ? l.transferOutOutro : l.transferInOutro].join('\n');
    }
    case 'decide': {
      if (p.approve === null) return fill(l.decideAnswer, { task: ref(p.task), answer: q(p.note) });
      const text = fill(p.approve ? l.decideYes : l.decideNo, { task: ref(p.task) });
      return p.note.trim() ? `${text}\n${fill(l.note, { note: q(p.note) })}` : text;
    }
    case 'create': return fill(p.run ? l.createdRun : l.created, {
      task: ref(p.task), where: p.parent ? fill(l.under, { task: ref(p.parent) }) : l.topLevel,
    });
    case 'edit': return fill(l.edited, { task: ref(p.task) });
  }
}

/** Full prompt: header plus body in the given language (English by default). */
export function buildPrompt(prompt: PromptKind, changeId: number, target: PromptTarget, language: PromptLanguage = 'en'): string {
  const l = PROMPT_PHRASES[language];
  const ref = (t: Task) => `${t.id} ${l.quotes[0]}${quoteSafe(t.title)}${l.quotes[1]}`;
  const q = (text: string) => quoteSafe(text, 2000);
  return `${formatHeader(changeId, target)}\n${render(prompt, l, ref, q, target)}`;
}

/**
 * Command that resumes a session in its project folder, with the plugin folder while the plugin is not installed.
 * POSIX shell (Git Bash on Windows): forward slashes, ~ kept for the shell, quotes only when needed.
 */
export function resumeCommand(sessionId: string, projectPath: string | null, pluginDir: string): string {
  const quote = (s: string) => (/^[\w./:-]*$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  // A leading ~ must stay outside the quotes, or the shell does not expand it
  const arg = (path: string) => {
    const p = path.replace(/\\/g, '/');
    return p.startsWith('~/') ? `~/${quote(p.slice(2))}` : quote(p);
  };
  const cd = projectPath ? `cd ${arg(projectPath)} && ` : '';
  const plugin = pluginDir.trim() ? ` --plugin-dir ${arg(pluginDir.trim())}` : '';
  return `${cd}claude --resume ${sessionId}${plugin}`;
}

/**
 * Shell command that starts a new Claude session with the prompt (POSIX and PowerShell quoting). With a project path,
 * it starts in that folder (`cd`), with the plugin folder while the plugin is not installed, like `resumeCommand`.
 */
export function newSessionCommand(
  prompt: string, shell: 'posix' | 'powershell' = 'posix', place?: { projectPath: string | null; pluginDir: string },
): string {
  const quote = (s: string) => (/^[\w./:-]*$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  const arg = (path: string) => {
    const p = path.replace(/\\/g, '/');
    return p.startsWith('~/') ? `~/${quote(p.slice(2))}` : quote(p);
  };
  const cd = place?.projectPath ? `cd ${arg(place.projectPath)} && ` : '';
  const plugin = place?.pluginDir.trim() ? ` --plugin-dir ${arg(place.pluginDir.trim())}` : '';
  if (shell === 'powershell') return `claude${plugin} '${prompt.replace(/'/g, "''")}'`;
  return `${cd}claude${plugin} '${prompt.replace(/'/g, `'\\''`)}'`;
}
