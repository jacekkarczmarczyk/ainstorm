import type { Session, Task } from '@ainstorm/core';
import { describe, expect, it } from 'vitest';
import { decisionCounts, describeWaiting, waitingKind } from './waiting.ts';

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

describe('decisionCounts', () => {
  const answered = question({ answer: { text: 'a', at: T0 } });
  const dismissed = question({ dismissed: { at: T0, reason: 'x' } as never });
  const counts = (fields: Partial<Task>) => decisionCounts({ ...base, status: 'todo', ...fields } as Task);

  it('counts each of Claude\'s questions, answered or dismissed ones as decided', () => {
    expect(counts({ owner: 'claude', questions: [question(), answered, dismissed] })).toEqual({ decided: 2, total: 3 });
    expect(counts({ ask: 'action', questions: [question()] })).toEqual({ decided: 0, total: 1 });
  });

  it('counts the user\'s own decision once, by its questions when it has some', () => {
    expect(counts({ ask: 'decision' })).toEqual({ decided: 0, total: 1 });
    expect(counts({ ask: 'decision', status: 'done' })).toEqual({ decided: 1, total: 1 });
    // A "No" drops the task: still decided
    expect(counts({ ask: 'decision', status: 'dropped' })).toEqual({ decided: 1, total: 1 });
    expect(counts({ ask: 'decision', questions: [question(), answered] })).toEqual({ decided: 1, total: 2 });
  });

  it('has nothing to count in an action or a task of Claude\'s without questions', () => {
    expect(counts({ ask: 'action' })).toEqual({ decided: 0, total: 0 });
    expect(counts({ owner: 'claude' })).toEqual({ decided: 0, total: 0 });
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
