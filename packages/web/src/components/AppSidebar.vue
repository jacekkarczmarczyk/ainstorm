<script setup lang="ts">
import { isClosed, listSessions, needsUser, sessionStatusKey, type Session } from '@ainstorm/core';
import { Archive, ChevronRight, Contrast, LayoutGrid, PanelLeftClose, X } from '@lucide/vue';
import { computed } from 'vue';
import { useTaskActions } from '../composables/useTaskActions.ts';
import { type RouteLocationRaw, useRoute } from 'vue-router';
import { OPEN_TASKS_QUERY, useSelection } from '../composables/useSelection.ts';
import { useStoredRef } from '../composables/useStoredRef.ts';
import { SESSION_VIEWS } from '../router.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';
import SettingsMenu from './SettingsMenu.vue';

// The app's navigation, always at hand on the left: the start page, the sessions waiting on the user anywhere, and
// every project with its open sessions; the theme and the settings are pinned at its foot. On phones it is a drawer.
defineProps<{ drawer: boolean }>();
const emit = defineEmits<{ close: []; hide: [] }>();
const map = useMapStore();
const ui = useUiStore();
const route = useRoute();
const actions = useTaskActions();
const { session, view } = useSelection();

const SESSIONS_SHOWN = 8;
const currentProject = computed(() => session.value?.projectKey ?? (typeof route.params.projectKey === 'string' ? route.params.projectKey : null));

// Projects the user opened or closed in the list; the current one is open until closed
const toggled = useStoredRef<Record<string, boolean>>('sidebarProjects', {}, (v): v is Record<string, boolean> =>
  typeof v === 'object' && v !== null && Object.values(v).every(x => typeof x === 'boolean'));
const isOpen = (key: string) => toggled.value[key] ?? key === currentProject.value;
const toggle = (key: string) => { toggled.value = { ...toggled.value, [key]: !isOpen(key) }; };

const projects = computed(() => map.snapshot.projects.map(project => {
  const sessions = listSessions(map.summaries, map.index, { query: '', sort: 'lastActivity', includeArchived: false, projectKey: project.key }).map(s => s.session);
  return { project, sessions, rows: nested(sessions), waiting: sessions.filter(s => s.status === 'waiting').length };
}));

// Spinoffs sit indented under the session they came from (when that one is in the list too)
function nested(sessions: readonly Session[]): { session: Session; depth: number }[] {
  const ids = new Set(sessions.map(s => s.id));
  const rows: { session: Session; depth: number }[] = [];
  const add = (s: Session, depth: number) => {
    rows.push({ session: s, depth });
    sessions.filter(c => c.spawnedFrom === s.id).forEach(c => add(c, depth + 1));
  };
  sessions.filter(s => s.spawnedFrom === null || !ids.has(s.spawnedFrom)).forEach(s => add(s, 0));
  return rows;
}
// A spinoff whose tasks are all closed but that did not end by itself (killed, or still open): archived from here
const finished = (s: Session) => {
  const summary = map.summaryById.get(s.id);
  return s.spawnedFrom !== null && s.status !== 'active' && !!summary && summary.total > 0 && summary.closed === summary.total;
};

// Another session opens in the same view with the same filters; from outside a session, with the "Open" preset
function sessionTarget(s: Session): RouteLocationRaw {
  return view.value && SESSION_VIEWS.includes(view.value)
    ? { name: view.value, params: { sessionId: map.sessionParam(s.id) }, query: route.query }
    : { name: 'tree', params: { sessionId: map.sessionParam(s.id) }, query: OPEN_TASKS_QUERY };
}
// "You" next to a session: its tasks still waiting on the user, open and not deferred
const forYou = computed(() => {
  const counts = new Map<string, number>();
  for (const t of map.snapshot.tasks) {
    if (isClosed(t.status) || t.status === 'deferred' || !needsUser(t)) continue;
    for (const id of t.sessionIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
});
// The task the session waits on, in the tree, keeping the filters when they come from a session view (like sessionTarget)
const waitingTarget = (s: Session): RouteLocationRaw => ({
  name: 'tree',
  params: { sessionId: map.sessionParam(s.id), ...(s.waiting?.kind === 'task' ? { taskId: s.waiting.taskId } : {}) },
  ...(view.value && SESSION_VIEWS.includes(view.value) ? { query: route.query } : {}),
});
const projectName = (key: string) => map.project(key)?.name ?? key;
</script>

<template>
  <nav class="sidebar" :class="{ drawer }" :aria-label="$t('sidebar.label')">
    <div class="sb-brand">
      <RouterLink :to="{ name: 'home' }" class="sb-logo" @click="emit('close')">{{ $t('app.name') }}</RouterLink>
      <button v-if="drawer" type="button" class="sb-icon" :aria-label="$t('sidebar.close')" @click="emit('close')"><X :size="16" aria-hidden="true" /></button>
      <button v-else type="button" class="sb-icon" :aria-label="$t('sidebar.hide')" :title="$t('sidebar.hideHint')" @click="emit('hide')"><PanelLeftClose :size="16" aria-hidden="true" /></button>
    </div>

    <div class="sb-scroll">
      <RouterLink :to="{ name: 'home' }" class="sb-item sb-home" exact-active-class="here" @click="emit('close')">
        <LayoutGrid :size="15" aria-hidden="true" /><span class="sb-text">{{ $t('sidebar.home') }}</span>
      </RouterLink>

      <section v-if="map.waitingSessions.length" class="sb-group sb-waiting">
        <h2 class="sb-head">
          <span class="sb-pulse" aria-hidden="true"></span>{{ $t('sidebar.waiting') }}
          <span class="sb-count">{{ map.waitingSessions.length }}</span>
        </h2>
        <ul>
          <li v-for="s in map.waitingSessions" :key="s.id">
            <RouterLink :to="waitingTarget(s)" class="sb-item sb-session" :class="{ here: session?.id === s.id }" @click="emit('close')">
              <span class="sb-key">{{ s.projectKey }}</span><span class="sb-text">{{ s.title }}</span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <section class="sb-group">
        <h2 class="sb-head">{{ $t('sidebar.projects') }}</h2>
        <ul>
          <li v-for="p in projects" :key="p.project.key" class="sb-project">
            <div class="sb-project-row">
              <button
                type="button" class="sb-twist" :aria-expanded="isOpen(p.project.key)"
                :aria-label="$t(isOpen(p.project.key) ? 'sidebar.collapse' : 'sidebar.expand', { name: p.project.name })"
                @click="toggle(p.project.key)"
              ><ChevronRight :size="14" aria-hidden="true" /></button>
              <RouterLink
                :to="{ name: 'project', params: { projectKey: p.project.key } }" class="sb-item sb-proj"
                :class="{ here: route.name === 'project' && currentProject === p.project.key, current: currentProject === p.project.key }"
                :title="projectName(p.project.key)" @click="emit('close')"
              >
                <span class="sb-key">{{ p.project.key }}</span><span class="sb-text">{{ p.project.name }}</span>
                <span v-if="p.waiting" class="sb-count you" :title="$t('header.waitingOnYou', p.waiting)">{{ p.waiting }}</span>
              </RouterLink>
            </div>
            <ul v-if="isOpen(p.project.key)" class="sb-sessions">
              <li v-for="{ session: s, depth } in p.rows.slice(0, SESSIONS_SHOWN)" :key="s.id" class="sb-row" :style="{ '--depth': depth }">
                <RouterLink
                  :to="sessionTarget(s)" class="sb-item sb-session" :class="[`ses-${sessionStatusKey(s)}`, { here: session?.id === s.id }]"
                  :title="`${s.title} · ${$t(`sessionStatus.${sessionStatusKey(s)}`)}`" @click="emit('close')"
                >
                  <span class="ses-dot" aria-hidden="true"></span>
                  <span class="sb-text">{{ s.title }}</span>
                  <span v-if="forYou.get(s.id)" class="sb-count you">{{ forYou.get(s.id) }}</span>
                  <span v-else class="sb-frac">{{ map.summaryById.get(s.id)?.closed ?? 0 }}/{{ map.summaryById.get(s.id)?.total ?? 0 }}</span>
                </RouterLink>
                <button
                  v-if="finished(s)" type="button" class="sb-icon sb-archive" :title="$t('sessions.archive')" :aria-label="$t('sessions.archive')"
                  @click="actions.setSessionArchived(s, true)"
                ><Archive :size="13" aria-hidden="true" /></button>
              </li>
              <li v-if="p.rows.length > SESSIONS_SHOWN">
                <RouterLink :to="{ name: 'project', params: { projectKey: p.project.key } }" class="sb-item sb-more" @click="emit('close')">
                  {{ $t('sidebar.more', { n: p.sessions.length }) }}
                </RouterLink>
              </li>
              <li v-if="!p.sessions.length" class="sb-none">{{ $t('sidebar.noSessions') }}</li>
            </ul>
          </li>
        </ul>
      </section>
    </div>

    <div class="sb-foot">
      <button type="button" class="sb-item sb-theme" :aria-label="$t('header.themeLabel', { theme: $t(`header.theme.${ui.theme}`) })" @click="ui.cycleTheme()">
        <Contrast :size="15" aria-hidden="true" /><span class="sb-text">{{ $t(`header.theme.${ui.theme}`) }}</span>
      </button>
      <!-- In the phone's drawer, leaving the settings goes back to the page, not to the drawer -->
      <SettingsMenu @closed="emit('close')" />
    </div>
  </nav>
</template>

<style scoped>
.sidebar {
  display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--chrome); border-right: 1px solid var(--line);
  font-size: var(--fs-m);
}
.sb-brand { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; height: var(--bar-h); padding: 0 8px 0 16px; }
.sb-logo { font-family: var(--f-mono); font-weight: 600; font-size: var(--fs-l); color: var(--ink); text-decoration: none; letter-spacing: -.01em; }
.sb-icon {
  display: inline-grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 6px; background: none;
  color: var(--muted); cursor: pointer;
}
.sb-icon:hover { background: var(--chrome-hover); color: var(--ink); }
/* One column that never grows past the sidebar: long titles end in an ellipsis */
.sb-scroll {
  flex: 1; min-height: 0; overflow: auto; padding: 4px 8px 16px;
  display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 14px;
}
ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; }
.sb-group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.sb-head {
  margin: 0; padding: 0 8px; display: flex; align-items: center; gap: 6px;
  font-size: var(--fs-xs); font-weight: 600; letter-spacing: .07em; text-transform: uppercase; color: var(--muted);
}
.sb-waiting .sb-head { color: var(--you); }
.sb-pulse { width: 7px; height: 7px; border-radius: 50%; background: var(--you); animation: sb-pulse 1.6s ease-in-out infinite; }
@keyframes sb-pulse { 50% { opacity: .3; } }
.sb-item {
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 8px; border-radius: 6px;
  color: var(--ink); text-decoration: none; line-height: 1.35;
}
.sb-item:hover { background: var(--chrome-hover); }
/* A spinoff is indented under its parent session; its Archive button sits at the end of the row */
.sb-row { display: flex; align-items: center; gap: 2px; padding-left: calc(var(--depth, 0) * 14px); }
.sb-row .sb-session { flex: 1; min-width: 0; }
.sb-archive { flex: none; width: 22px; height: 22px; }
.sb-item.here { background: var(--chrome-active); font-weight: 500; }
.sb-item:focus-visible { outline-offset: -2px; }
.sb-home { color: var(--ink); }
.sb-home svg { color: var(--muted); flex: none; }
.sb-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-key { flex: none; font-family: var(--f-mono); font-size: var(--fs-xs); color: var(--muted); font-weight: 500; }
.sb-count {
  flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; font-size: var(--fs-xs); font-weight: 700; text-align: center;
  background: var(--line); color: var(--ink); font-variant-numeric: tabular-nums; line-height: 18px;
}
.sb-head .sb-count, .sb-count.you { background: var(--you); color: var(--on-strong); }
.sb-frac { flex: none; font-family: var(--f-mono); font-size: var(--fs-xs); color: var(--muted); font-variant-numeric: tabular-nums; }
.sb-project-row { display: flex; align-items: center; gap: 0; min-width: 0; }
.sb-twist {
  flex: none; width: 20px; height: 26px; display: grid; place-items: center; border: 0; padding: 0; border-radius: 4px;
  background: none; color: var(--muted); cursor: pointer;
}
.sb-twist:hover { color: var(--ink); }
.sb-twist svg { transition: transform .15s; }
.sb-twist[aria-expanded="true"] svg { transform: rotate(90deg); }
.sb-proj { flex: 1; padding-left: 4px; font-weight: 500; }
.sb-proj.current:not(.here) .sb-key { color: var(--accent); }
.sb-sessions { padding-left: 20px; margin-top: 1px; }
.sb-session { font-size: var(--fs-s); padding-block: 3px; }
.sb-session .ses-dot { flex: none; width: 7px; height: 7px; }
.sb-session.ses-ended .sb-text, .sb-session.ses-idle .sb-text { color: var(--muted); }
.sb-session.here .sb-text { color: var(--ink); }
.sb-more { font-size: var(--fs-s); color: var(--accent); }
.sb-none { padding: 3px 8px; font-size: var(--fs-s); color: var(--muted); }
/* Pinned at the foot, below the scrolling list */
.sb-foot {
  flex: none; display: flex; align-items: center; gap: 4px; padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--line);
}
.sb-theme { flex: 1; border: 0; background: none; font: inherit; font-size: var(--fs-s); color: var(--muted); cursor: pointer; text-align: left; }
.sb-theme:hover { color: var(--ink); }
.sb-theme svg { flex: none; }
</style>
