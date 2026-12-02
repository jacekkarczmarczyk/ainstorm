export type Status = 'todo' | 'in_progress' | 'blocked' | 'deferred' | 'done' | 'dropped'

export type Item = {
  id: string
  title: string
  status: Status
  owner: 'claude' | 'me'
  ask: string | null
  parentId: string | null
  description: string
  criteria: { text: string; done: boolean }[]
  questions: { id: string; text: string; options: string[] | null }[]
  commits: { sha: string; message: string }[]
  deferReason: string | null
}

export type SessionStatus = 'waiting' | 'active' | 'paused' | 'idle' | 'ended'

export type SessionRow = { id: string; title: string; status: SessionStatus; runningTaskId: string | null; isCurrent: boolean }

export type View = {
  projectKey: string
  projectName: string
  /** This session in the map; null while it is not there */
  sessionId: string | null
  sessionTitle: string | null
  tasks: Item[]
  running: { taskId: string; session: string }[]
  /** The project's sessions not archived, newest first, this one marked: what "Przełącz sesję" lists */
  sessions: SessionRow[]
  nextId: string
}

export type Filter = 'open' | 'working' | 'queue' | 'mine' | 'done' | 'all'

declare module 'claude-code' {
  interface PluginState {
    'ain-panel': {
      view: Shaped<View | null>
      error: string | null
      filter: Filter
      query: string
      selected: string | null
      picking: boolean
    }
  }
}
