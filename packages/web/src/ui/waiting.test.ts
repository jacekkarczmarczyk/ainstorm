import type { Session, Task } from '@ainstorm/core';
import { describe, expect, it } from 'vitest';
import { decisionsToMake, describeWaiting, waitingKind } from './waiting.ts';

const T0 = '2026-11-01T10:00:00.000Z';
const base = { owner: 'me', ask: null, questions: [] } as unknown as Task;
const question = (fields: Partial<Task['questions'][number]> = {}) =>
  ({ id: 'q', sessionId: null, text: '?', options: null, multi: false, askedAt: T0, answer: null, dismissed: null, ...fields }) as Task['questions'][number];
const session = (waiting: Session['waiting'], status: Session['status'] = 'waiting') => ({ status, waiting }) as Session;

describe('waitingKind', () => {
  it('tells decisions, actions and approvals apart', () => {
    expect(waitingKind({ ...base, ask: 'decision' })).toBe('decision');
    expect(waitingKind({ ...base, ask: 'action' })).toBe('action');
    expect(waitingKind({ ...base, ask: null })).toBe('decision');
    expect(waitingKind({ ...base, owner: 'claude' })).toBe('start');
  });

  it('asks for an answer when a task of Claude\'s has an open question, and for approval once it is answered', () => {
    const claude = { ...base, owner: 'claude' } as Task;
    expect(waitingKind({ ...claude, questions: [question()] })).toBe('decision');
    expect(waitingKind({ ...claude, questions: [question({ answer: { text: 'a', at: T0 } })] })).toBe('start');
    expect(waitingKind({ ...claude, questions: [question({ dismissed: { at: T0, reason: 'x' } as never })] })).toBe('start');
  });
});

describe('decisionsToMake', () => {
  const answered = question({ answer: { text: 'a', at: T0 } });

  it('counts Claude\'s open questions, or one for the user\'s own decision without any', () => {
    expect(decisionsToMake({ ...base, ask: 'decision', status: 'todo' } as Task)).toBe(1);
    expect(decisionsToMake({ ...base, ask: 'decision', status: 'todo', questions: [question(), question()] } as Task)).toBe(2);
    // Answering the questions of a decision task decides it: no extra one once they are answered
    expect(decisionsToMake({ ...base, ask: 'decision', status: 'todo', questions: [answered] } as Task)).toBe(1);
    expect(decisionsToMake({ ...base, owner: 'claude', status: 'in_progress', questions: [question(), answered] } as Task)).toBe(1);
  });

  it('is zero for a decided task, an action and a task of Claude\'s without questions', () => {
    expect(decisionsToMake({ ...base, ask: 'decision', status: 'done' } as Task)).toBe(0);
    expect(decisionsToMake({ ...base, ask: 'action', status: 'todo' } as Task)).toBe(0);
    expect(decisionsToMake({ ...base, owner: 'claude', status: 'todo' } as Task)).toBe(0);
  });
});

describe('describeWaiting', () => {
  const task = { ...base, id: 'P-1', ask: 'action' } as Task;
  const find = (id: string) => (id === 'P-1' ? task : undefined);

  it('describes a task the session waits on', () => {
    expect(describeWaiting(session({ kind: 'task', taskId: 'P-1', since: T0 }), find)).toMatchObject({ kind: 'action', task, since: T0 });
  });

  it('describes a terminal permission prompt', () => {
    expect(describeWaiting(session({ kind: 'permission', tool: 'Bash', detail: 'git push', since: T0 }), find))
      .toEqual({ kind: 'permission', since: T0, task: null, tool: 'Bash', detail: 'git push' });
  });

  it('returns null when not waiting or the task is gone', () => {
    expect(describeWaiting(session(null, 'idle'), find)).toBeNull();
    expect(describeWaiting(session({ kind: 'task', taskId: 'P-1', since: T0 }, 'active'), find)).toBeNull();
    expect(describeWaiting(session({ kind: 'task', taskId: 'P-404', since: T0 }), find)).toBeNull();
  });
});
