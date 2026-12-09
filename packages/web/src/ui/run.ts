import type { Session } from '@ainstorm/core';

/** The session works on another task, or is paused on one: a Run sent to it now waits in its queue. */
export function sessionBusy(session: Pick<Session, 'status' | 'runningTaskId'>, taskId: string): boolean {
  return (session.status === 'active' || session.status === 'paused') && session.runningTaskId !== null && session.runningTaskId !== taskId;
}
