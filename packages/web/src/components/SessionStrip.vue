<script setup lang="ts">
import { resumeCommand, sessionStatusKey, type Session, type Task } from '@ainstorm/core';
import { Archive, ArchiveRestore, Copy, Forward, Pause, Play, Plus } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useClipboard } from '../composables/useClipboard.ts';
import { useFormat } from '../composables/useFormat.ts';
import { useSelection } from '../composables/useSelection.ts';
import { useTaskActions } from '../composables/useTaskActions.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';
import AddTaskDialog from './AddTaskDialog.vue';
import ProgressBar from './ProgressBar.vue';
import RunIndicator from './RunIndicator.vue';
import SessionQueue from './SessionQueue.vue';
import TaskName from './TaskName.vue';
import WaitingBox from './WaitingBox.vue';

// Header of a session workspace: what the session is, what it waits for, and how to resume it
const props = defineProps<{ session: Session }>();
const map = useMapStore();
const ui = useUiStore();
const actions = useTaskActions();
const { copy } = useClipboard();
const { when } = useFormat();
const { selectTask, openSession } = useSelection();

const s = computed(() => props.session);
const summary = computed(() => map.summaryById.get(s.value.id));
const running = computed(() => (s.value.status === 'active' || s.value.status === 'paused' ? map.task(s.value.runningTaskId) : undefined));
const statusKey = computed(() => sessionStatusKey(s.value));
// Tasks this session takes up next, in their order
const queue = computed(() => [...map.queued]
  .filter(([, q]) => q.sessionIds.includes(s.value.id))
  .sort(([, a], [, b]) => a.ahead - b.ahead)
  .map(([id]) => map.task(id))
  .filter((t): t is Task => t !== undefined));
// Resumes in the project folder; with the plugin folder from the settings while the plugin is not installed
const resume = computed(() => resumeCommand(s.value.id, map.project(s.value.projectKey)?.paths[0] ?? null, ui.pluginDir));
// The line of work: the session this one continues, and the one that continues it (pasted into a new Claude session)
const previous = computed(() => map.session(s.value.continuedFrom));
const continuation = computed(() => map.snapshot.sessions.find(x => x.continuedFrom === s.value.id));
const continueCommand = computed(() => `/ainstorm:continue ${s.value.id}`);
// A new top-level task of this session, from any of its views
const adding = ref(false);
</script>

<template>
  <section class="strip" :class="`ses-${statusKey}`">
    <div class="line head">
      <!-- The name, and under it in small print when it started and how far its tasks are -->
      <div class="name">
        <h1 :title="s.id">{{ s.title }}</h1>
        <div class="meta">
          <span class="dates">{{ $t('sessions.started', { when: when(s.startedAt) }) }}</span>
          <span class="progress" :title="$t('sessions.tasks')">
            <ProgressBar :ratio="summary?.ratio ?? 0" class="bar" />
            <span class="frac">{{ $t('sessions.closed', { closed: summary?.closed ?? 0, total: summary?.total ?? 0 }) }}</span>
          </span>
        </div>
      </div>
      <span class="spacer"></span>
      <!-- Next to the session's name. In a narrow strip the buttons show only their icons; the label stays as their name -->
      <span class="actions">
        <!-- Short labels; the full ones are the buttons' names -->
        <button type="button" class="btn sm" :aria-label="$t('session.copyResume')" :title="resume" @click="copy(resume)"><Copy :size="13" aria-hidden="true" /> <span class="btn-label">{{ $t('session.resumeShort') }}</span></button>
        <button v-if="!continuation" type="button" class="btn sm" :aria-label="$t('session.copyContinue')" :title="$t('session.copyContinueHelp')" @click="copy(continueCommand)"><Forward :size="13" aria-hidden="true" /> <span class="btn-label">{{ $t('session.continueShort') }}</span></button>
        <button v-if="!s.archivedAt && s.status !== 'active'" type="button" class="btn sm" :aria-label="$t('sessions.archive')" :title="$t('sessions.archive')" @click="actions.setSessionArchived(s, true)"><Archive :size="13" aria-hidden="true" /> <span class="btn-label">{{ $t('session.archiveShort') }}</span></button>
        <button v-if="s.archivedAt && !continuation" type="button" class="btn sm" :title="$t('sessions.restore')" @click="actions.setSessionArchived(s, false)"><ArchiveRestore :size="13" aria-hidden="true" /> <span class="btn-label">{{ $t('sessions.restore') }}</span></button>
        <button type="button" class="btn sm primary" :aria-label="$t('tree.addTask')" @click="adding = true"><Plus :size="14" aria-hidden="true" /> <span class="btn-label">{{ $t('tree.addTask') }}</span></button>
      </span>
    </div>
    <AddTaskDialog v-if="adding" :project-key="s.projectKey" :session="s" :parent="null" @close="adding = false" />
    <div v-if="previous || continuation" class="line chain">
      <span v-if="previous">{{ $t('session.continues') }} <button type="button" class="link" @click="openSession(previous.id)">{{ previous.title }}</button></span>
      <span v-if="continuation">{{ $t('session.continuedIn') }} <button type="button" class="link" @click="openSession(continuation.id)">{{ continuation.title }}</button></span>
    </div>
    <WaitingBox v-if="s.status === 'waiting'" :session="s" />
    <div v-else-if="running" class="running-box">
      <div class="running-line">
        <RunIndicator v-if="map.marks.get(running.id)" :mark="map.marks.get(running.id)!" />
        <button type="button" class="task-item" @click="selectTask(running.id)"><TaskName :task="running" /></button>
        <button v-if="s.status === 'active'" type="button" class="btn sm" @click="actions.requestSession('pause', running, s)"><Pause :size="12" /> {{ $t('detail.pause') }}</button>
        <button v-else type="button" class="btn sm" @click="actions.requestSession('run', running, s)"><Play :size="12" /> {{ $t('detail.resume') }}</button>
      </div>
      <SessionQueue v-if="queue.length" :tasks="queue" after-work />
    </div>
    <!-- Nothing in progress (or waiting on the user): the queue on its own -->
    <div v-if="queue.length && (s.status === 'waiting' || !running)" class="running-box">
      <SessionQueue :tasks="queue" :after-work="false" />
    </div>
    <p v-if="s.note" class="note">{{ s.note }}</p>
  </section>
</template>

<style scoped>
/* The layout around it sets its padding: it is the fixed header of the session's views */
.strip { display: grid; gap: 8px; align-content: start; container: strip / inline-size; }
.actions { display: inline-flex; flex-wrap: wrap; gap: 6px; }
@media (min-width: 761px) {
  @container strip (max-width: 860px) {
    /* Icon only: square buttons */
    .actions .btn { position: relative; width: 28px; height: 28px; padding: 0; display: inline-grid; place-items: center; }
    .btn-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  }
}
.line { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.name { display: grid; gap: 2px; min-width: 0; }
h1 { margin: 0; font-size: var(--fs-xl); line-height: 1.25; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; font-size: var(--fs-xs); color: var(--muted); }
.chain { font-size: var(--fs-s); color: var(--muted); }
/* A small progress bar next to the start date */
.progress { display: inline-flex; align-items: center; gap: 6px; }
.bar { width: 80px; height: 4px; }
.spacer { flex: 1; }
.running-box { display: grid; gap: 4px; background: color-mix(in srgb, var(--s-in_progress) 8%, transparent); border-radius: 6px; padding: 6px 10px; }
.running-line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.note { margin: 0; color: var(--muted); border-left: 2px solid var(--line-strong); padding-left: 8px; }
</style>
