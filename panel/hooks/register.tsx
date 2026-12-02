import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, Register } from 'claude-code'

import type { Filter, Item, SessionRow, SessionStatus, Status, View } from '../types'

const LIST = 'ain-list'
const TASK = 'ain-task'

const view = atom({ plugin: 'ain-panel', key: 'view' } as const, null, { shape: 'view-4' })
const error = atom({ plugin: 'ain-panel', key: 'error' } as const, null)
const filter = atom({ plugin: 'ain-panel', key: 'filter' } as const, 'open')
const query = atom({ plugin: 'ain-panel', key: 'query' } as const, '')
const selected = atom({ plugin: 'ain-panel', key: 'selected' } as const, null)
const picking = atom({ plugin: 'ain-panel', key: 'picking' } as const, false)

// An ended session shows no status
const SESSION_LABEL: Record<SessionStatus, string> = {
  waiting: 'czeka na Ciebie', active: 'aktywna', paused: 'wstrzymana', idle: 'bezczynna', ended: '',
}
const sessionInfo = (s: SessionRow) =>
  [SESSION_LABEL[s.status], s.runningTaskId ? `▶ ${s.runningTaskId}` : ''].filter(Boolean).join(' · ')

const FILTERS: { value: Filter; label: string; test: (t: Item) => boolean }[] = [
  { value: 'open', label: 'Otwarte', test: t => t.status !== 'done' && t.status !== 'dropped' },
  { value: 'working', label: 'W toku', test: t => t.status === 'in_progress' },
  { value: 'queue', label: 'Kolejka', test: t => t.status === 'todo' && t.owner === 'claude' },
  { value: 'mine', label: 'Twoje', test: t => t.owner === 'me' && t.status !== 'done' && t.status !== 'dropped' },
  { value: 'done', label: 'Zrobione', test: t => t.status === 'done' || t.status === 'dropped' },
  { value: 'all', label: 'Wszystkie', test: () => true },
]

const GLYPH: Record<Status, string> = {
  todo: '○', in_progress: '◐', blocked: '⊘', deferred: '◌', done: '●', dropped: '×',
}
const LABEL: Record<Status, string> = {
  todo: 'do zrobienia', in_progress: 'w toku', blocked: 'zablokowane', deferred: 'odłożone', done: 'zrobione', dropped: 'porzucone',
}
const COLOR: Record<Status, string> = {
  todo: 'inactive', in_progress: 'suggestion', blocked: 'error', deferred: 'warning', done: 'success', dropped: 'inactive',
}

type Raw = {
  projects: { key: string; name: string; paths: string[] }[]
  tasks: {
    id: string; projectKey: string; title: string; description: string; status: Status; owner: 'claude' | 'me'
    ask: string | null; parentId: string | null; archivedAt: string | null; sessionIds: string[]
    criteria: { text: string; done: boolean }[]
    questions: { id: string; text: string; options: string[] | null; answer: unknown; dismissed: unknown }[]
    commits: { sha: string; message: string; state: string }[]
    deferReason: { summary: string } | null
  }[]
  sessions: {
    id: string; projectKey: string; title: string; status: SessionStatus; startedAt: string; archivedAt: string | null
    runningTaskId: string | null
  }[]
}

// The module's own variables: start over on a reload (the token is read again, never kept in state)
let token: string | null = null
let port = 4477
let root = ''
let sessionId = ''
let polling = false
let home = ''

const NOT_A_PROJECT = 'Ten folder nie jest projektem w mapie ainstorm: /ainstorm:open go doda.'

/**
 * The daemon's own comparison (packages/core/src/paths.ts, normalizePath on Windows): a leading ~ is the home folder,
 * Git Bash's /c/... is c:/..., no doubled or trailing slash, case-insensitive. The mod cannot import it.
 */
function norm(path: string): string {
  let p = path.trim().replace(/\\/g, '/')
  if (home !== '' && (p === '~' || p.startsWith('~/'))) p = home.replace(/\\/g, '/').replace(/\/+$/, '') + p.slice(1)
  p = p.replace(/\/{2,}/g, '/')
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p.replace(/^\/([a-z])(?=\/|$)/i, '$1:').toLowerCase()
}

/** The project whose registered path is the longest prefix of the folder, as the daemon picks it */
function projectOf(folder: string, projects: Raw['projects']): Raw['projects'][number] | undefined {
  const target = norm(folder)
  let best: { project: Raw['projects'][number]; length: number } | undefined
  for (const project of projects) {
    for (const raw of project.paths) {
      const root = norm(raw)
      const inside = target === root || target.startsWith(root.endsWith('/') ? root : `${root}/`)
      if (inside && (!best || root.length > best.length)) best = { project, length: root.length }
    }
  }
  return best?.project
}
const isClosed = (t: Item) => t.status === 'done' || t.status === 'dropped'
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function loadToken($: EngineInterface) {
  home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const fromEnv = await $.env.get('AINSTORM_PORT')
  if (fromEnv) port = Number(fromEnv)
  try {
    const config = JSON.parse(await $.fs.read(`${home}/.ainstorm/config.json`)) as { token?: string }
    token = config.token ?? null
  } catch {
    token = null
  }
}

async function api($: EngineInterface, method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  if (token === null) await loadToken($)
  if (token === null) throw new Error('brak tokenu w ~/.ainstorm/config.json')
  const res = await $.http.fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = (res.text ? JSON.parse(res.text) : {}) as { error?: string }
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
  return data
}

async function refresh($: EngineInterface) {
  try {
    // Read on every refresh: /resume switches the conversation under the same loaded module
    sessionId = await $.session.id()
    root = await $.session.root()
    const raw = (await api($, 'GET', '/api/snapshot')) as Raw
    // Only this session's tasks; the project is the session's own, else the one whose paths hold the session's root.
    // No other project stands in: a folder outside the map shows the hint, not another project's sessions
    const session = raw.sessions.find(s => s.id === sessionId) ?? null
    const project = raw.projects.find(p => p.key === session?.projectKey) ?? projectOf(root, raw.projects)
    if (!project) {
      await update($, view, () => null)
      await update($, error, () => `${NOT_A_PROJECT} (${root})`)
      return
    }
    const all = raw.tasks.filter(t => t.projectKey === project.key)
    const max = Math.max(0, ...all.map(t => Number(t.id.slice(project.key.length + 1)) || 0))
    const tasks: Item[] = all.filter(t => t.archivedAt === null && t.sessionIds.includes(sessionId)).map(t => ({
      id: t.id, title: t.title, status: t.status, owner: t.owner, ask: t.ask, parentId: t.parentId,
      description: t.description,
      criteria: t.criteria.map(c => ({ text: c.text, done: c.done })),
      questions: t.questions.filter(q => q.answer === null && q.dismissed === null).map(q => ({ id: q.id, text: q.text, options: q.options })),
      commits: t.commits.filter(c => c.state === 'live').map(c => ({ sha: c.sha.slice(0, 7), message: c.message.split('\n')[0] ?? '' })),
      deferReason: t.deferReason?.summary ?? null,
    }))
    const running = raw.sessions
      .filter(s => s.id === sessionId && s.runningTaskId !== null)
      .map(s => ({ taskId: s.runningTaskId as string, session: s.title }))
    const next: View = {
      projectKey: project.key, projectName: project.name, sessionId: session?.id ?? null, sessionTitle: session?.title ?? null,
      tasks, running, nextId: `${project.key}-${max + 1}`,
      sessions: raw.sessions
        .filter(s => s.projectKey === project.key && s.archivedAt === null)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 15)
        .map(s => ({ id: s.id, title: s.title, status: s.status, runningTaskId: s.runningTaskId, isCurrent: s.id === sessionId })),
    }
    await update($, view, () => next)
    await update($, error, () => null)
  } catch (err) {
    await update($, error, () => message(err))
  }
}

async function command($: EngineInterface, cmd: unknown) {
  try {
    await api($, 'POST', '/api/commands', { command: cmd })
  } catch (err) {
    $.ui.toast(`ainstorm: ${message(err)}`)
  }
  await refresh($)
}

async function openTask($: EngineInterface, id: string) {
  await update($, selected, () => id)
  await $.ui.open({ id: TASK, title: id, focus: true, closeOnEscape: true })
}

async function toggle($: EngineInterface, t: Item) {
  await command($, { type: 'setStatus', taskId: t.id, to: isClosed(t) ? 'todo' : 'done', notify: true })
}

async function addTask($: EngineInterface, v: View, title: string) {
  const clean = title.trim()
  if (!clean) return
  await command($, {
    type: 'createTask', taskId: v.nextId, projectKey: v.projectKey, sessionId: v.sessionId, parentId: null,
    title: clean, description: '', taskType: null, owner: 'claude', ask: null, run: false, notify: true,
  })
}

async function answer($: EngineInterface, taskId: string, questionId: string, text: string) {
  await command($, { type: 'answerQuestion', taskId, questionId, answer: text })
}

async function setQuery($: EngineInterface, value: string) {
  await update($, query, () => value)
}

async function setFilter($: EngineInterface, value: string) {
  await update($, filter, () => value as Filter)
}

async function closeTask($: EngineInterface) {
  await $.ui.close({ id: TASK })
}

async function togglePicking($: EngineInterface) {
  await update($, picking, open => !open)
}

/** The built-in /resume with the session's id, as if typed; refresh reads the new session's id */
async function switchTo($: EngineInterface, id: string) {
  await update($, picking, () => false)
  try {
    await $.command.run({ command: 'resume', args: id })
  } catch (err) {
    $.ui.toast(`ainstorm: /resume ${message(err)}`)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'ain-panel', description: 'Pokaż zadania ainstorm w panelu bocznym' })
    void refresh($)
    // One timer per loaded module, also when session.start runs again for a resumed conversation
    if (!polling) {
      polling = true
      $.clock.every(3000, () => refresh($))
    }
    void $.ui.open({ id: LIST, title: 'ainstorm' })
    return next(e)
  })

  on('command.run', { command: 'ain-panel' }, async $ => {
    await refresh($)
    await $.ui.open({ id: LIST, title: 'ainstorm' })
    return { text: 'Panel ainstorm otwarty.' }
  })

  on('ui.render', { component: 'Pane', requestId: LIST }, async ($, e) => {
    // The terminal's table: every surface but mobile draws these (mobile has no Input or Select)
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e) as ElementTable<'terminal'>
    const v = await read($, view)
    const err = await read($, error)
    if (v === null) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text dimColor>{err?.startsWith(NOT_A_PROJECT) ? err : err ? `ainstorm niedostępny: ${err}` : 'Wczytuję mapę…'}</Text>
          <Button key="retry" label="Spróbuj ponownie" onPress={() => refresh($)} />
        </Box>
      )
    }
    const f = await read($, filter)
    const rawQuery = await read($, query)
    const q = rawQuery.trim().toLowerCase()
    const sel = await read($, selected)
    const isPicking = await read($, picking)
    const byId = new Map(v.tasks.map(t => [t.id, t]))

    // Tree order with depth
    const children = new Map<string | null, Item[]>()
    for (const t of v.tasks) {
      const parent = t.parentId !== null && byId.has(t.parentId) ? t.parentId : null
      children.set(parent, [...(children.get(parent) ?? []), t])
    }
    const ordered: { t: Item; depth: number }[] = []
    const walk = (parent: string | null, depth: number) => {
      for (const t of children.get(parent) ?? []) {
        ordered.push({ t, depth })
        walk(t.id, depth + 1)
      }
    }
    walk(null, 0)

    const test = FILTERS.find(x => x.value === f)?.test ?? FILTERS[0]!.test
    const rows = ordered.filter(({ t }) => test(t) && (!q || `${t.id} ${t.title}`.toLowerCase().includes(q)))
    const room = Math.max(3, (e.viewport?.rows ?? 30) - 16)
    const shown = rows.slice(0, room)
    const waiting = v.tasks.filter(t => !isClosed(t) && t.status !== 'deferred' && (t.owner === 'me' || t.questions.length > 0))

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Text dimColor>{v.projectKey}</Text>
          {/* The session's name opens the list of the project's sessions to switch to */}
          <Button key="sessions" plain onPress={() => togglePicking($)}>
            {isPicking ? '▴' : '▾'} <Text weight="semibold">{v.sessionTitle ?? 'Ta sesja'}</Text>
          </Button>
          {err && <Text color="error">⚠ {err}</Text>}
        </Box>
        {v.sessionId === null && <Text color="warning">Tej sesji nie ma w mapie: /ainstorm:open ją doda.</Text>}

        <Box flexDirection="column">
          {isPicking && v.sessions.map(s => (s.isCurrent ? (
            // No disabled Button on any surface: the current session is plain dim text
            <Box key={`ses-row-${s.id}`} flexDirection="row" paddingLeft={2}>
              <Text dimColor>{s.title} (aktywna)</Text>
            </Box>
          ) : (
            <Box key={`ses-row-${s.id}`} flexDirection="row" paddingLeft={2}>
              <Button key={`ses-${s.id}`} plain dimColor={s.status !== 'ended'} onPress={() => switchTo($, s.id)}>
                {s.title}{sessionInfo(s) ? <Text dimColor> · {sessionInfo(s)}</Text> : ''}
              </Button>
            </Box>
          )))}
        </Box>

        {v.running.length > 0 && (
          <Box flexDirection="column">
            <Text size="caption" color="suggestion" weight="semibold">CLAUDE PRACUJE NAD</Text>
            {v.running.map(r => (
              <Button key={`run-${r.taskId}`} plain onPress={() => openTask($, r.taskId)}>
                <Text color="suggestion">▶ </Text>{r.taskId} {byId.get(r.taskId)?.title ?? ''} <Text dimColor>· {r.session}</Text>
              </Button>
            ))}
          </Box>
        )}

        {waiting.length > 0 && (
          <Box flexDirection="column">
            <Text size="caption" color="warning" weight="semibold">CZEKA NA CIEBIE · {waiting.length}</Text>
            {waiting.slice(0, 3).map(t => (
              <Button key={`wait-${t.id}`} plain onPress={() => openTask($, t.id)}>
                <Text color="warning">? </Text>{t.id} {t.title}
              </Button>
            ))}
          </Box>
        )}

        <Input key="search" placeholder="Szukaj…" value={rawQuery} submitLabel="szukaj"
          onInput={(value: string) => setQuery($, value)}
          onSubmit={(value: string) => setQuery($, value)} />
        <Select key="filter" label="Filtr" value={f}
          options={FILTERS.map(x => ({ value: x.value, label: `${x.label} (${v.tasks.filter(x.test).length})` }))}
          onSelect={(value: string) => setFilter($, value)} />

        <Box flexDirection="column">
          {shown.length === 0 && <Text dimColor>Brak zadań dla tego filtra.</Text>}
          {shown.map(({ t, depth }) => (
            <Box key={`row-${t.id}`} flexDirection="row" paddingLeft={depth * 2} gap={1}>
              <Button key={`chk-${t.id}`} plain label={isClosed(t) ? '☑' : '☐'} onPress={() => toggle($, t)} />
              <Button key={`open-${t.id}`} plain dimColor={isClosed(t)} onPress={() => openTask($, t.id)}>
                <Text color={COLOR[t.status]}>{GLYPH[t.status]}</Text> <Text dimColor>{t.id}</Text> <Text strikethrough={isClosed(t)} inverse={sel === t.id}>{t.title}</Text>{t.owner === 'me' ? <Text color="permission"> YOU</Text> : ''}
              </Button>
            </Box>
          ))}
          {rows.length > shown.length && <Text dimColor>… i {rows.length - shown.length} więcej</Text>}
        </Box>

        <Input key="add" placeholder={`Nowe zadanie (${v.nextId})…`} submitLabel="dodaj" value=""
          onSubmit={(value: string) => addTask($, v, value)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: TASK }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e) as ElementTable<'terminal'>
    const v = await read($, view)
    const id = await read($, selected)
    const t = v?.tasks.find(x => x.id === id)
    if (!v || !t) return <Text dimColor>Brak zadania.</Text>
    const closed = isClosed(t)
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Text dimColor>{t.id}</Text>
          <Text color={COLOR[t.status]}>{GLYPH[t.status]} {LABEL[t.status]}</Text>
          {t.owner === 'me' && <Text color="permission">YOU{t.ask ? ` · ${t.ask}` : ''}</Text>}
        </Box>
        <Text weight="semibold" size="heading">{t.title}</Text>
        {t.description.trim() !== '' && <Markdown text={t.description} />}
        {t.deferReason && <Text color="warning">Odłożone: {t.deferReason}</Text>}
        {t.questions.map(q => (
          <Box key={`q-${q.id}`} flexDirection="column" borderStyle="round" borderColor="permission" paddingX={1}>
            <Text color="permission" weight="semibold">Pytanie</Text>
            <Text>{q.text}</Text>
            {(q.options ?? []).map((o, i) => (
              <Button key={`ans-${q.id}-${i}`} label={o} onPress={() => answer($, t.id, q.id, o)} />
            ))}
          </Box>
        ))}
        {t.criteria.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor weight="semibold">Kryteria</Text>
            {t.criteria.map((c, i) => <Text key={`c-${i}`}>{c.done ? '☑' : '☐'} {c.text}</Text>)}
          </Box>
        )}
        {t.commits.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor weight="semibold">Commity</Text>
            {t.commits.map(c => <Text key={`m-${c.sha}`}><Text color="suggestion" mono>{c.sha}</Text> {c.message}</Text>)}
          </Box>
        )}
        <Box flexDirection="row" gap={1}>
          <Button key="toggle" variant="primary" label={closed ? 'Otwórz ponownie' : 'Oznacz jako zrobione'} onPress={() => toggle($, t)} />
          <Button key="close" role="dismiss" label="Zamknij" onPress={() => closeTask($)} />
        </Box>
      </Box>
    )
  })
}
