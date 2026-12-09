import { applySessionOp, MapEngine, type MapSnapshot } from '@ainstorm/core';
import type { MapApi } from './types.ts';

/** Dev only: plays what a Claude session would report, so a running or paused task can be seen without one */
export interface FixtureDevTools {
  /** The task's session works on it */
  run(taskId: string): void;
  /** The session ends its turn: idle, keeping the task it last worked on */
  stop(taskId: string): void;
}

/**
 * In-memory implementation of MapApi over a fixture snapshot, for dev mode and e2e tests.
 * The rules (events, delivery, undo) are the daemon's: both use MapEngine from core.
 */
export function createFixtureApi(initial: MapSnapshot, now?: () => string): MapApi & { dev: FixtureDevTools } {
  const engine = new MapEngine(initial, now);
  const listeners = new Set<(s: MapSnapshot) => void>();
  const emit = () => {
    const copy = structuredClone(engine.state);
    listeners.forEach(listener => listener(copy));
  };

  return {
    async load() {
      return structuredClone(engine.state);
    },
    async reserveChangeId() {
      return engine.reserveChangeId();
    },
    async execute(command, changeId) {
      const { changeId: id } = engine.execute(command, changeId);
      emit();
      return { changeId: id };
    },
    async revert(changeId) {
      if (engine.revert(changeId)) emit();
    },
    async markCopied(changeId) {
      engine.markCopied(changeId);
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dev: {
      run(taskId) {
        const sessionId = sessionOf(taskId);
        applySessionOp(engine, sessionId, { op: 'active' });
        applySessionOp(engine, sessionId, { op: 'setRunning', taskId });
        emit();
      },
      stop(taskId) {
        applySessionOp(engine, sessionOf(taskId), { op: 'stop' });
        emit();
      },
    },
  };

  function sessionOf(taskId: string): string {
    const sessionId = engine.state.tasks.find(t => t.id === taskId)?.sessionIds[0];
    if (!sessionId) throw new Error(`${taskId}: no such task, or it is in no session`);
    return sessionId;
  }
}
