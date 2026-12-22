<script lang="ts">
export type DetailTab = 'overview' | 'decisions' | 'details' | 'history';
// The tab picked last, for the next task opened: kept while the page is open, never stored
let lastTab: DetailTab = 'overview';
</script>

<script setup lang="ts">
import {
  canRun, effectiveAreas, inherited, isClosed, issueNumber, issueUrl, isWorking, openQuestions, progress, splitCommit, type Task,
} from '@ainstorm/core';
import { Ban, Crosshair, ExternalLink, FileText, FolderTree, GitBranch, Hourglass, ListChecks, ListOrdered, LoaderCircle, Pause, Pencil, Play, Plus, SquareCheck, Trash2, X } from '@lucide/vue';
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMapApi } from '../api/inject.ts';
import { useToastStore } from '../stores/toasts.ts';
import { useFormat } from '../composables/useFormat.ts';
import { useScopedIndex } from '../composables/useScopedIndex.ts';
import { useSelection } from '../composables/useSelection.ts';
import { useTaskActions } from '../composables/useTaskActions.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';
import { sessionBusy } from '../ui/run.ts';
import { decisionCounts, describeWaiting } from '../ui/waiting.ts';
import ActionBox from './ActionBox.vue';
import AddTaskDialog from './AddTaskDialog.vue';
import AppModal from './AppModal.vue';
import AreaTag from './AreaTag.vue';
import CommitMessageField from './CommitMessageField.vue';
import CopyText from './CopyText.vue';
import DecisionBox from './DecisionBox.vue';
import DoneCheckbox from './DoneCheckbox.vue';
import EditTaskDialog from './EditTaskDialog.vue';
import IssueDialog from './IssueDialog.vue';
import IssueText from './IssueText.vue';
import MarkdownText from './MarkdownText.vue';
import MoveTaskDialog from './MoveTaskDialog.vue';
import OwnerBadge from './OwnerBadge.vue';
import PanelSection from './PanelSection.vue';
import PlayPlusIcon from './PlayPlusIcon.vue';
import ProgressBar from './ProgressBar.vue';
import QuestionCard from './QuestionCard.vue';
import RunIndicator from './RunIndicator.vue';
import SessionLabel from './SessionLabel.vue';
import SplitButton from './SplitButton.vue';
import StatusPill from './StatusPill.vue';
import StatusSelect from './StatusSelect.vue';
import TaskIdLabel from './TaskIdLabel.vue';
import TaskLink from './TaskLink.vue';
import TypeChip from './TypeChip.vue';

const props = defineProps<{ task: Task; mobile: boolean }>();
const api = useMapApi();
const toasts = useToastStore();
const i18n = useI18n();
const map = useMapStore();
const ui = useUiStore();
const actions = useTaskActions();
const { when } = useFormat();
const { selectTask, openSession, session } = useSelection();
const otherSessions = computed(() => t.value.sessionIds.filter(id => id !== session.value?.id));
const scoped = useScopedIndex();
const uid = useId();

const DESC_CLAMP = 240;
const descOpen = ref(false);
const moving = ref(false);
const editing = ref(false);
const issuePreview = ref(false);
const addingSubtask = ref(false);
const clearingFocus = ref(false);
const projectName = computed(() => map.project(t.value.projectKey)?.name ?? t.value.projectKey);

const t = computed(() => props.task);
// The commit message (`Commit:` line) is edited in its own field, so the description is shown without it
const desc = computed(() => splitCommit(t.value.description));
const repoUrl = computed(() => map.project(t.value.projectKey)?.repoUrl ?? null);
const issueNo = computed(() => issueNumber(t.value.issue, repoUrl.value));
// Structure (children, links) stays inside the session; inherited values may come from outside it
const type = computed(() => inherited(map.index, t.value.id, 'type'));
const branch = computed(() => inherited(map.index, t.value.id, 'branch'));
const plan = computed(() => inherited(map.index, t.value.id, 'planPath'));
const areas = computed(() => effectiveAreas(map.index, t.value.id));
const areaSources = computed(() => [...new Set(areas.value.flatMap(a => (a.fromId ? [a.fromId] : [])))]);
const children = computed(() => scoped.value.children(t.value.id));
const prog = computed(() => progress(scoped.value, t.value.id));
const mark = computed(() => map.marks.get(t.value.id));
// Open dependencies are waited for; finished ones stay visible as history
const deps = computed(() => t.value.deps.map(id => map.task(id)).filter((x): x is Task => x !== undefined && x.archivedAt === null));
const waitsFor = computed(() => deps.value.filter(x => !isClosed(x.status)));
const waitedFor = computed(() => deps.value.filter(x => isClosed(x.status)));
const blocks = computed(() => [...scoped.value.byId.values()].filter(x => x.deps.includes(t.value.id)));
const origin = computed(() => map.task(t.value.fromId));
const found = computed(() => [...scoped.value.byId.values()].filter(x => x.fromId === t.value.id));
const liveCommits = computed(() => t.value.commits.filter(c => c.state === 'live'));
const oldCommits = computed(() => t.value.commits.filter(c => c.state !== 'live'));
const events = computed(() => map.eventsFor(t.value.id));
const isFocus = computed(() => map.project(t.value.projectKey)?.focusTaskId === t.value.id);
const runningSession = computed(() => (mark.value ? map.session(mark.value.sessionId) : undefined));
const criteriaMet = computed(() => t.value.criteria.filter(c => c.done).length);
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
// A closed task shows its commit message only if it has one
const showCommit = computed(() => !isClosed(t.value.status) || !!desc.value.message);

function toggleCriterion(i: number, e: Event) {
  // The box shows the saved state until the change is confirmed and comes back from the map
  (e.target as HTMLInputElement).checked = t.value.criteria[i]!.done;
  void actions.markCriteria(t.value, t.value.criteria.map((c, j) => (j === i ? { ...c, done: !c.done } : c)));
}

// What waits on the user here: their decision or action, Claude's open questions, or a session waiting for approval of its plan
const openQs = computed(() => openQuestions(t.value));
const answeredQs = computed(() => t.value.questions.filter(q => q.answer ?? q.dismissed));
const deciding = computed(() => t.value.owner === 'me' && t.value.ask === 'decision' && !isClosed(t.value.status) && openQs.value.length === 0);
const acting = computed(() => t.value.owner === 'me' && t.value.ask === 'action' && !isClosed(t.value.status));
const approval = computed(() => t.value.sessionIds.map(id => map.session(id)).find(s => {
  const waiting = s ? describeWaiting(s, id => map.task(id)) : null;
  return waiting?.kind === 'start' && waiting.task?.id === t.value.id;
}));
// On Overview: an action of yours or an approval; what you decide has its own tab
const overviewWaits = computed(() => acting.value || approval.value !== undefined);
// Decisions: what you settle (Claude's questions, or your own decision task without them), decided out of all
const counts = computed(() => decisionCounts(t.value));
const decided = computed(() => counts.value.decided);
const decisionsTotal = computed(() => counts.value.total);
const toDecide = computed(() => decisionsTotal.value - decided.value);
const noDecisions = computed(() => decisionsTotal.value === 0 && t.value.decisions.length === 0);
// Queued in a session's Run prompt: how many open tasks come first
const queued = computed(() => map.queued.get(t.value.id));
const queuedText = computed(() => (queued.value?.ahead ? i18n.t('queue.queuedAhead', queued.value.ahead) : i18n.t('queue.queuedNext')));
// The one way to set the task going from here, if any; an approval box has its own button, and a queued task waits
const runAction = computed(() => {
  if (mark.value?.self && isWorking(mark.value)) return 'pause';
  if (mark.value?.self && mark.value.paused) return 'resume';
  if (canRun(t.value) && session.value && !approval.value && !queued.value) return sessionBusy(session.value, t.value.id) ? 'queue' : 'run';
  return null;
});
// A task can also start in a new session, even while a session works on it (the session of this view is its parent)
const canSpinoff = computed(() => canRun(t.value) && !!session.value && !approval.value);
const overviewEmpty = computed(() => !overviewWaits.value && !t.value.deferReason
  && !waitsFor.value.length && !desc.value.text && !t.value.criteria.length && !children.value.length);

// Tabs: a task that waits on your decision opens on Decisions, on your action or approval on Overview, any other on
// the tab picked last. Decisions is disabled while the task has none.
const TABS: readonly DetailTab[] = ['overview', 'decisions', 'details', 'history'];
const enabledTabs = computed(() => TABS.filter(name => name !== 'decisions' || !noDecisions.value));
const tab = ref<DetailTab>('overview');
const scrollEl = ref<HTMLElement | null>(null);
const tabList = ref<HTMLElement | null>(null);
watch(() => t.value.id, () => {
  if (toDecide.value) tab.value = 'decisions';
  else if (overviewWaits.value) tab.value = 'overview';
  else tab.value = enabledTabs.value.includes(lastTab) ? lastTab : 'overview';
  descOpen.value = false;
}, { immediate: true });
// The last decision settled while the tab is open leaves it as it is; a task left with none goes back to Overview
watch(noDecisions, none => { if (none && tab.value === 'decisions') tab.value = 'overview'; });
watch(tab, () => scrollEl.value?.scrollTo(0, 0));
function pick(next: DetailTab) {
  if (!enabledTabs.value.includes(next)) return;
  tab.value = next;
  lastTab = next;
}
function onTabKey(e: KeyboardEvent) {
  const tabs = enabledTabs.value;
  const at = tabs.indexOf(tab.value);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  pick(tabs[(to + tabs.length) % tabs.length]!);
  void nextTick(() => tabList.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
}

// The daemon answers once the app's window is in front (about a second), so the icon turns into a spinner meanwhile
const openingPlan = ref(false);
async function openPlan() {
  openingPlan.value = true;
  try {
    await api.openPlan?.(t.value.id);
  } catch (error) {
    toasts.show(i18n.t('detail.openPlanFailed', { error: error instanceof Error ? error.message : String(error) }), [], 8000);
  } finally {
    openingPlan.value = false;
  }
}
</script>

<template>
  <article class="task-detail">
    <!-- Fixed header: who and what the task is, and the tabs; only the tab's content below scrolls -->
    <header class="pinned">
      <div class="head">
        <div class="badges">
          <CopyText :value="t.id" class="id"><TaskIdLabel :id="t.id" /></CopyText>
          <TypeChip v-if="type" :type="type.value" :inherited="type.fromId !== null" />
          <StatusSelect :task="t" />
          <OwnerBadge :task="t" owner-only />
          <span v-if="isFocus" class="badge-focus focus-tag">
            <Crosshair :size="12" aria-hidden="true" /> {{ $t('detail.isFocus') }}
            <button type="button" class="unfocus" :title="$t('detail.clearFocus')" :aria-label="$t('detail.clearFocus')" @click="clearingFocus = true"><X :size="12" aria-hidden="true" /></button>
          </span>
        </div>
        <button v-if="!isFocus" type="button" class="btn ghost sm icon-btn" :title="$t('detail.setFocus')" :aria-label="$t('detail.setFocus')" @click="actions.setFocus(t)"><Crosshair :size="15" aria-hidden="true" /></button>
        <button v-if="mobile" type="button" class="btn sm" @click="ui.sheetOpen = false">{{ $t('detail.close') }}</button>
        <button v-else type="button" class="btn ghost sm icon-btn" :aria-label="$t('detail.hide')" :title="$t('detail.hide')" @click="ui.panelHidden = true"><X :size="16" /></button>
      </div>
      <!-- Left of the title: whether it runs or waits in a queue, and the one way to set it going, as icons -->
      <div class="title-row">
        <span v-if="mark || queued || runAction || canSpinoff" class="run-icons">
          <RunIndicator v-if="mark" :mark="mark" />
          <span v-if="queued" class="queued" role="img" :aria-label="queuedText" :title="`${queuedText}. ${$t('queue.queuedHelp')}`"><ListOrdered :size="15" aria-hidden="true" /></span>
          <button v-if="runAction === 'pause'" type="button" class="btn-run pause" :title="$t('detail.pause')" :aria-label="$t('detail.pause')" @click="actions.requestSession('pause', t, runningSession)"><Pause :size="12" aria-hidden="true" /></button>
          <button v-else-if="runAction === 'resume'" type="button" class="btn-run" :title="$t('detail.resume')" :aria-label="$t('detail.resume')" @click="actions.requestSession('run', t, runningSession)"><Play :size="12" aria-hidden="true" /></button>
          <button v-else-if="runAction === 'run' && session" type="button" class="btn-run" :title="$t('detail.run')" :aria-label="$t('detail.run')" @click="actions.requestSession('run', t, session)"><Play :size="12" aria-hidden="true" /></button>
          <!-- The session works on another task: Run puts this one in its queue -->
          <button v-else-if="runAction === 'queue' && session" type="button" class="btn-run" :title="$t('detail.queue')" :aria-label="$t('detail.queue')" @click="actions.requestSession('run', t, session)"><PlayPlusIcon /></button>
          <button v-if="canSpinoff" type="button" class="btn-run spinoff" :title="$t('detail.spinoff')" :aria-label="$t('detail.spinoff')" @click="session && actions.spinoff(t, session)"><ExternalLink :size="12" aria-hidden="true" /></button>
        </span>
        <h2 :class="`t-${t.status}`"><IssueText :text="t.title" :repo-url="repoUrl" /></h2>
      </div>
      <div ref="tabList" class="tabs" role="tablist" :aria-label="$t('detail.tabs')" @keydown="onTabKey">
        <button
          v-for="name in TABS" :id="`${uid}-tab-${name}`" :key="name" type="button" role="tab" class="tab"
          :aria-selected="tab === name" :aria-controls="`${uid}-panel`" :tabindex="tab === name ? 0 : -1"
          :aria-disabled="name === 'decisions' && noDecisions ? 'true' : undefined" :title="name === 'decisions' && noDecisions ? $t('detail.noDecisions') : undefined"
          @click="pick(name)"
        >
          {{ $t(`detail.tab.${name}`) }}
          <span v-if="name === 'overview' && overviewWaits" class="you-dot" :title="$t('detail.waitsOnYou')"><span class="sr-only">{{ $t('detail.waitsOnYou') }}</span></span>
          <template v-else-if="name === 'decisions' && decisionsTotal">
            <span v-if="toDecide" class="count you" :title="$t('detail.toDecide', { n: toDecide })">{{ decided }}/{{ decisionsTotal }}</span>
            <span v-else class="all-decided" :title="$t('detail.allDecided')"><SquareCheck :size="15" aria-hidden="true" /><span class="sr-only">{{ $t('detail.allDecided') }}</span></span>
          </template>
          <span v-else-if="name === 'decisions' && t.decisions.length" class="count">{{ t.decisions.length }}</span>
          <span v-else-if="name === 'history' && events.length" class="count">{{ events.length }}</span>
        </button>
      </div>
    </header>

    <!-- Only this part scrolls: the header above and the action bar below stay in place -->
    <div :id="`${uid}-panel`" ref="scrollEl" class="scroll" role="tabpanel" :aria-labelledby="`${uid}-tab-${tab}`" tabindex="0">
      <!-- Overview: what needs doing now, and what the task is about -->
      <template v-if="tab === 'overview'">
        <ActionBox v-if="acting" :task="t" />
        <section v-if="approval" class="ask-box" :aria-labelledby="`${uid}-approval`">
          <h3 :id="`${uid}-approval`" class="label">{{ $t('sessions.waitingFor.start') }}</h3>
          <p class="help">{{ $t('sessions.waitingHelp.start') }}</p>
          <div class="buttons">
            <button type="button" class="btn primary" @click="actions.requestSession('goAhead', t, approval)"><Play :size="14" aria-hidden="true" /> {{ $t('sessions.goAhead') }}</button>
          </div>
        </section>


        <p v-if="t.deferReason" class="note">
          <strong>{{ $t('detail.whyDeferred') }}:</strong> {{ t.deferReason.summary }}
          <span v-if="t.deferReason.detail && t.deferReason.detail !== t.deferReason.summary" class="muted"> {{ t.deferReason.detail }}</span>
        </p>

        <section v-if="desc.text" class="block">
          <MarkdownText class="desc" :class="{ clamp: desc.text.length > DESC_CLAMP && !descOpen }" :text="desc.text" :repo-url="repoUrl" />
          <button v-if="desc.text.length > DESC_CLAMP" type="button" class="link accent more" @click="descOpen = !descOpen">{{ descOpen ? $t('detail.showLess') : $t('detail.showMore') }}</button>
        </section>

        <!-- What the work is tied to: the plan, the issue and the commit message -->
        <dl v-if="plan || t.issue || repoUrl || showCommit" class="kv">
          <template v-if="plan">
            <dt>{{ $t('detail.plan') }}</dt>
            <dd>
              <button v-if="api.openPlan" type="button" class="open-plan" :title="$t('detail.openPlan', { path: plan.value })" :aria-busy="openingPlan" :disabled="openingPlan" @click="openPlan">
                <LoaderCircle v-if="openingPlan" :size="14" aria-hidden="true" class="icon spinning" /><FileText v-else :size="14" aria-hidden="true" class="icon" />
                <span class="name">{{ fileName(plan.value) }}</span>
              </button>
              <CopyText v-else :value="plan.value" :label="$t('detail.copyPathOf', { path: plan.value })"><code>{{ fileName(plan.value) }}</code></CopyText>
              <span v-if="t.planRef" class="badge">§ {{ t.planRef }}</span>
            </dd>
          </template>
          <!-- A new issue is first previewed, then opened on GitHub prefilled or created by Claude; Claude closes them -->
          <template v-if="t.issue || repoUrl">
            <dt>{{ $t('detail.issue') }}</dt>
            <dd class="issue-row">
              <a v-if="repoUrl && issueNo !== null" :href="issueUrl(repoUrl, issueNo)" target="_blank" rel="noopener noreferrer">#{{ issueNo }}</a>
              <code v-else-if="t.issue">{{ t.issue }}</code>
              <button v-if="repoUrl && !t.issue" type="button" class="none-yet" :title="$t('issue.create')" :aria-label="$t('issue.create')" @click="issuePreview = true">
                <span class="none">{{ $t('commit.none') }}</span><Plus :size="13" aria-hidden="true" class="icon" />
              </button>
              <button v-if="repoUrl && issueNo !== null" type="button" class="btn sm" @click="actions.requestIssue(t, 'close')">{{ $t('issue.close') }}</button>
            </dd>
          </template>
          <template v-if="showCommit">
            <dt>{{ $t('commit.label') }}</dt>
            <dd><CommitMessageField :key="t.id" :task="t" bare /></dd>
          </template>
        </dl>

        <!-- Rows like the subtasks: the title opens the task, the status on the right changes it -->
        <PanelSection v-if="waitsFor.length" name="waitsFor" :label="$t('detail.waitsFor')" :count="waitsFor.length">
          <ul class="list">
            <li v-for="x in waitsFor" :key="x.id">
              <TaskIdLabel :id="x.id" />
              <button type="button" class="link item-title" :title="x.title" @click="selectTask(x.id)">{{ x.title }}</button>
              <StatusSelect :task="x" />
            </li>
          </ul>
        </PanelSection>

        <!-- Ticking a criterion sends the change to Claude, after the usual confirmation; until then the box keeps its state -->
        <PanelSection v-if="t.criteria.length" name="criteria" :label="$t('detail.doneWhen')" :count="`${criteriaMet}/${t.criteria.length}`">
          <ul class="criteria">
            <li v-for="(c, i) in t.criteria" :key="i" :class="{ met: c.done }">
              <label><input type="checkbox" :checked="c.done" @change="toggleCriterion(i, $event)"><span>{{ c.text }}</span></label>
            </li>
          </ul>
          <button type="button" class="btn sm check-criteria" :title="$t('criteria.checkHint')" @click="actions.checkCriteria(t)"><ListChecks :size="13" aria-hidden="true" /> {{ $t('criteria.check') }}</button>
        </PanelSection>

        <PanelSection v-if="children.length" name="subtasks" :label="$t('detail.subtasks')" :count="`${prog.closed}/${prog.total}`">
          <template #summary><ProgressBar :ratio="prog.ratio" class="grow" /></template>
          <ul class="list">
            <li v-for="c in children" :key="c.id">
              <DoneCheckbox :task="c" />
              <RunIndicator v-if="map.marks.get(c.id)" :mark="map.marks.get(c.id)!" />
              <TaskIdLabel :id="c.id" />
              <button type="button" class="link item-title" :class="`t-${c.status}`" @click="selectTask(c.id)">{{ c.title }}</button>
              <OwnerBadge :task="c" />
              <StatusSelect :task="c" />
            </li>
          </ul>
        </PanelSection>

        <p v-if="overviewEmpty" class="empty">{{ $t('detail.overviewEmpty') }}</p>
      </template>

      <!-- Details: where the task lives and what it is tied to -->
      <template v-else-if="tab === 'details'">
        <dl class="kv">
          <dt>{{ $t('detail.owner') }}</dt>
          <dd>{{ t.owner === 'me' ? (t.ask ? $t('detail.ownerMe', { ask: $t(`ask.${t.ask}`) }) : $t('detail.ownerMeNoAsk')) : $t(t.ask === 'proposal' ? 'detail.ownerClaudeProposal' : 'detail.ownerClaude') }}</dd>
          <dt>{{ $t('detail.project') }}</dt><dd><code>{{ projectName }}</code></dd>
          <template v-if="areas.length">
            <dt>{{ $t('detail.areas') }}</dt>
            <dd>
              <AreaTag v-for="a in areas" :key="a.value" :name="a.value" />
              <span v-if="areaSources.length" class="muted inherited">· <GitBranch :size="12" aria-hidden="true" /> {{ $t('detail.from') }}
                <template v-for="(id, i) in areaSources" :key="id"><template v-if="i">, </template><TaskLink :id="id" /></template>
              </span>
            </dd>
          </template>
          <template v-if="branch">
            <dt>{{ $t('detail.branch') }}</dt>
            <dd><CopyText :value="branch.value"><code>{{ branch.value }}</code></CopyText><span v-if="branch.fromId" class="muted inherited">· <GitBranch :size="12" aria-hidden="true" /> {{ $t('detail.from') }} <TaskLink :id="branch.fromId" /></span></dd>
          </template>
          <template v-if="t.pr"><dt>{{ $t('detail.pr') }}</dt><dd><code>{{ t.pr }}</code></dd></template>
        </dl>

        <section v-if="t.commits.length" class="block">
          <h3 class="label">{{ $t('detail.commits') }} <span class="frac">{{ liveCommits.length }}</span></h3>
          <div v-for="c in liveCommits" :key="c.sha" class="commit-row">
            <CopyText :value="c.sha"><code class="sha">{{ c.sha }}</code></CopyText><span>{{ c.message }}</span>
            <span v-if="c.note" class="note-line">{{ c.note }}</span>
          </div>
          <details v-if="oldCommits.length" class="old">
            <summary>{{ $t('detail.earlier', { n: oldCommits.length }) }}</summary>
            <div v-for="c in oldCommits" :key="c.sha" class="commit-row faded">
              <CopyText :value="c.sha"><code class="sha">{{ c.sha }}</code></CopyText><span>{{ c.message }}</span>
              <span class="note-line">{{ $t(`commitState.${c.state as 'squashed'}`) }} <code v-if="c.intoSha">{{ c.intoSha }}</code></span>
            </div>
          </details>
        </section>

        <section v-if="deps.length || blocks.length" class="block">
          <h3 class="label">{{ $t('detail.dependencies') }}</h3>
          <div v-if="waitsFor.length" class="rel"><span class="muted rel-label"><Hourglass :size="14" aria-hidden="true" /> {{ $t('detail.waitsFor') }}</span>
            <button v-for="x in waitsFor" :key="x.id" type="button" class="rel-link" @click="selectTask(x.id)"><StatusPill :status="x.status" /><TaskIdLabel :id="x.id" /><span class="rel-title">{{ x.title }}</span></button>
          </div>
          <div v-if="waitedFor.length" class="rel waited"><span class="muted rel-label">{{ $t('detail.waitedFor') }}</span>
            <button v-for="x in waitedFor" :key="x.id" type="button" class="rel-link" @click="selectTask(x.id)"><StatusPill :status="x.status" /><TaskIdLabel :id="x.id" /><span class="rel-title" :class="`t-${x.status}`">{{ x.title }}</span></button>
          </div>
          <div v-if="blocks.length" class="rel"><span class="muted rel-label">{{ $t('detail.blocks') }}</span>
            <button v-for="x in blocks" :key="x.id" type="button" class="rel-link" @click="selectTask(x.id)"><StatusPill :status="x.status" /><TaskIdLabel :id="x.id" /><span class="rel-title">{{ x.title }}</span></button>
          </div>
        </section>

        <section v-if="origin || found.length" class="block">
          <h3 class="label">{{ $t('detail.origin') }}</h3>
          <div v-if="origin" class="rel"><span class="muted rel-label"><GitBranch :size="14" aria-hidden="true" /> {{ $t('detail.foundDuring') }}</span>
            <button type="button" class="rel-link" @click="selectTask(origin.id)"><TaskIdLabel :id="origin.id" /><span class="rel-title">{{ origin.title }}</span></button>
          </div>
          <div v-if="found.length" class="rel"><span class="muted rel-label">{{ $t('detail.foundHere') }}</span>
            <button v-for="x in found" :key="x.id" type="button" class="rel-link" @click="selectTask(x.id)"><StatusPill :status="x.status" /><TaskIdLabel :id="x.id" /><span class="rel-title">{{ x.title }}</span></button>
          </div>
        </section>

        <!-- The view is already the current session's: only other sessions working on the task are worth listing -->
        <section v-if="otherSessions.length" class="block">
          <h3 class="label">{{ $t('detail.otherSessions') }}</h3>
          <button v-for="id in otherSessions" :key="id" type="button" class="session-link link" @click="openSession(id, 'tree', t.id)">
            <SessionLabel :session-id="id" show-id />
          </button>
        </section>
      </template>

      <!-- Decisions: what waits on you to decide first, then what was answered, then what was recorded, newest first -->
      <template v-else-if="tab === 'decisions'">
        <!-- A decision of yours without a question from Claude: decide it here (with questions, answering them decides) -->
        <DecisionBox v-if="deciding" :key="t.id" :task="t" />
        <!-- What waits on you never folds -->
        <section v-if="openQs.length" class="block">
          <h3 class="label">{{ $t('detail.questions') }} <span class="frac">{{ openQs.length }}</span></h3>
          <QuestionCard v-for="q in openQs" :key="q.id" :task="t" :question="q" />
        </section>
        <PanelSection v-if="answeredQs.length" name="answeredQuestions" :label="$t('detail.answeredQuestions')" :count="answeredQs.length">
          <QuestionCard v-for="q in answeredQs" :key="q.id" :task="t" :question="q" />
        </PanelSection>
        <PanelSection v-if="t.decisions.length" name="recorded" :label="$t('detail.recorded')" :count="t.decisions.length">
          <!-- Cards like the answered questions above -->
          <ol class="decisions">
            <li v-for="(d, i) in [...t.decisions].reverse()" :key="i">
              <p class="d-text">{{ d.summary }}</p>
              <p class="d-meta"><time>{{ when(d.at) }}</time></p>
              <p v-if="d.detail && d.detail !== d.summary" class="d-detail">{{ d.detail }}</p>
            </li>
          </ol>
        </PanelSection>
      </template>

      <!-- History: what happened, newest first -->
      <template v-else>
        <section class="block">
          <h3 class="label">{{ $t('detail.activity') }}</h3>
          <ol v-if="events.length" class="history">
            <li v-for="e in events" :key="e.id">
              <time>{{ when(e.at) }} · <template v-if="e.sessionId"><SessionLabel :session-id="e.sessionId" /></template><template v-else>{{ $t('detail.inApp') }}</template></time>
              <span class="ev">{{ $t(`event.${e.type}`) }}</span>
              <span>{{ e.text }}<span v-if="e.delivery" class="delivery" :class="e.delivery.state">{{ $t(`delivery.${e.delivery.state}`, { sessions: e.delivery.sessionIds.map(id => map.session(id)?.title ?? id.slice(0, 8)).join(', ') }) }}</span></span>
            </li>
          </ol>
          <p v-else class="empty">{{ $t('detail.noEvents') }}</p>
        </section>
      </template>
    </div>

    <!-- Action bar: adding a subtask, and editing with the rarer actions behind the arrow -->
    <div class="actions-bar">
      <button v-if="session" type="button" class="btn" @click="addingSubtask = true"><Plus :size="14" aria-hidden="true" /> {{ $t('detail.addSubtask') }}</button>
      <SplitButton class="edit" :label="$t('detail.edit')" :menu-label="$t('detail.moreActions')" @main="editing = true">
        <template #icon><Pencil :size="14" aria-hidden="true" /></template>
        <button type="button" role="menuitem" @click="moving = true"><FolderTree :size="14" aria-hidden="true" /> {{ $t('move.open') }}</button>
        <button v-if="!isClosed(t.status)" type="button" role="menuitem" class="destructive" @click="actions.drop(t)"><Ban :size="14" aria-hidden="true" /> {{ $t('detail.drop') }}</button>
        <button type="button" role="menuitem" class="destructive" @click="actions.remove(t)"><Trash2 :size="14" aria-hidden="true" /> {{ $t('detail.delete') }}</button>
      </SplitButton>
    </div>
    <MoveTaskDialog v-if="moving" :tasks="[t]" @close="moving = false" />
    <EditTaskDialog v-if="editing" :task="t" @close="editing = false" />
    <IssueDialog v-if="issuePreview && repoUrl" :task="t" :repo-url="repoUrl" @close="issuePreview = false" />
    <AddTaskDialog v-if="addingSubtask && session" :project-key="session.projectKey" :session="session" :parent="t" @close="addingSubtask = false" />
    <AppModal v-if="clearingFocus" :title="$t('detail.clearFocusTitle')" :width="440" @close="clearingFocus = false">
      <p class="confirm-text">{{ $t('detail.clearFocusText', { id: t.id, project: projectName }) }}</p>
      <template #footer>
        <div class="confirm-actions">
          <button type="button" class="btn" @click="clearingFocus = false">{{ $t('dialog.cancel') }}</button>
          <button type="button" class="btn primary primary-action" @click="clearingFocus = false; actions.clearFocus(t.projectKey)">{{ $t('detail.clearFocus') }}</button>
        </div>
      </template>
    </AppModal>
  </article>
</template>

<style scoped>
/* Header, content and action bar fill the panel; only the content scrolls, so its scrollbar never covers the other two */
.task-detail { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }

/* Header: badges, the path, the title and the tabs; the tabs sit on its bottom line */
.pinned { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; padding: var(--pad-t, 16px) var(--pad-x, 18px) 0; border-bottom: 1px solid var(--line); }
/* The badges wrap among themselves; the focus and close buttons keep the top right corner */
.head { display: flex; gap: 4px; align-items: flex-start; margin-top: -4px; }
.badges { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; min-height: 28px; }
.badges .id { flex: none; }
.icon-btn { flex: none; padding: 4px; }
.focus-tag { padding: 1px 3px 1px 7px; }
.unfocus { border: 0; background: none; color: inherit; padding: 1px; border-radius: 3px; cursor: pointer; display: inline-grid; place-items: center; opacity: .8; }
.unfocus:hover, .unfocus:focus-visible { opacity: 1; background: rgb(255 255 255 / .25); }
.title-row { display: flex; gap: 8px; align-items: flex-start; min-width: 0; }
h2 { flex: 1; min-width: 0; font-size: var(--fs-xl); line-height: 1.3; margin: 6px 0 6px; text-wrap: balance; overflow-wrap: anywhere; }
/* Centred on the title's first line */
.run-icons { flex: none; display: inline-flex; gap: 6px; align-items: center; height: calc(var(--fs-xl) * 1.3); margin-top: 6px; }
.queued { display: inline-grid; color: var(--claude); }
.btn-run.pause { color: var(--s-deferred); }
.tabs { display: flex; gap: 20px; margin-bottom: -1px; }
.tab {
  display: inline-flex; align-items: center; gap: 6px; border: 0; border-bottom: 2px solid transparent; background: none; padding: 7px 0 8px;
  font-size: var(--fs-m); font-weight: 500; color: var(--muted); cursor: pointer;
}
.tab:hover { color: var(--ink); }
.tab[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--accent); }
.tab:focus-visible { outline-offset: -2px; border-radius: 4px 4px 0 0; }
.count { font-family: var(--f-mono); font-size: var(--fs-xs); font-weight: 500; padding: 0 5px; border-radius: 8px; background: var(--sunk); color: var(--muted); }
.you-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--you); }
/* Decisions still to make stand out in your colour; all made shows a ticked box */
.count.you { background: var(--you); color: var(--on-strong); font-weight: 600; }
.all-decided { display: inline-grid; color: var(--s-done); }
.tab[aria-disabled="true"] { opacity: .45; cursor: not-allowed; }
.tab[aria-disabled="true"]:hover { color: var(--muted); }

/* One column; long unbreakable text is cut, and what still does not fit scrolls sideways here only */
.scroll {
  flex: 1; min-height: 0; overflow: auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; align-content: start;
  padding: 16px var(--pad-x, 18px) 20px;
}
.scroll:focus-visible { outline-offset: -2px; }
.block { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.block > h3 { margin: 0; display: flex; gap: 8px; align-items: center; }
.confirm-text { margin: 0; }
.confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
code { font-family: var(--f-mono); font-size: var(--fs-s); }

/* Overview */
.ask-box {
  border: 1.5px solid var(--you); border-radius: 8px; padding: 10px 12px; display: grid; gap: 8px;
  background: color-mix(in srgb, var(--you-soft) 45%, var(--panel));
}
.ask-box h3 { margin: 0; color: var(--you); }
.ask-box .help { margin: 0; font-size: var(--fs-s); color: var(--muted); }
.ask-box .buttons { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.note { margin: 0; font-size: var(--fs-m); padding: 8px 12px; border-radius: 6px; background: var(--sunk); }
.note strong { font-weight: 600; }
.desc { margin: 0; }
.more { justify-self: start; }
/* A long description shows its start, fading out, until "Show more" */
.desc.clamp { max-height: 6.5em; overflow: hidden; mask-image: linear-gradient(to bottom, #000 60%, transparent); }
.check-criteria { justify-self: start; }
/* No issue yet: the text is the button that creates one, styled like the commit message's */
.none-yet {
  display: inline-flex; align-items: center; gap: 8px; margin-left: -6px; padding: 3px 6px;
  border: 0; border-radius: 5px; background: none; color: inherit; cursor: pointer;
}
.none-yet .none { font-size: var(--fs-s); color: var(--muted); white-space: nowrap; }
.none-yet .icon { flex: none; color: var(--muted); }
.none-yet:hover, .none-yet:focus-visible { background: var(--sunk); }
.none-yet:hover .icon, .none-yet:focus-visible .icon { color: var(--ink); }
.none-yet:focus-visible { outline-offset: 0; }
.criteria { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: var(--fs-m); }
.criteria label { display: flex; gap: 8px; align-items: baseline; cursor: pointer; overflow-wrap: anywhere; }
.criteria li.met { color: var(--muted); }
.criteria input { margin: 0; accent-color: var(--s-done); width: 15px; height: 15px; flex: none; position: relative; top: 2px; cursor: pointer; }
.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.list li { display: flex; gap: 8px; align-items: center; padding: 3px 0; min-width: 0; }
.item-title { flex: 1; min-width: 0; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Details */
.kv { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 14px; margin: 0; font-size: var(--fs-m); align-items: baseline; }
.kv dt { color: var(--muted); font-size: var(--fs-s); }
.kv dd { margin: 0; min-width: 0; overflow-wrap: anywhere; display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; }
/* The plan's file name opens it, as a link on one line cut with an ellipsis; the full path is in its title */
.open-plan {
  display: inline-flex; align-items: center; gap: 5px; border: 0; background: none; padding: 0; color: var(--accent); font: inherit;
  font-family: var(--f-mono); cursor: pointer; text-align: left; min-width: 0; max-width: 100%; white-space: nowrap;
}
.open-plan .icon { flex: none; }
.open-plan .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; text-decoration: underline; text-underline-offset: 2px; }
.open-plan:hover .name { text-decoration-thickness: 2px; }
.open-plan:disabled { cursor: progress; }
.spinning { animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinning { animation-duration: 2.5s; } }
/* A kind of link (waits for, blocks…) over its tasks, one per line */
.rel { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; min-width: 0; }
.rel + .rel { margin-top: 4px; }
.rel-label, .inherited { display: inline-flex; gap: 4px; align-items: center; flex-wrap: wrap; }
.rel-label { font-size: var(--fs-s); }
/* Not ".chip": scoped styles also reach the root of child components such as TypeChip */
.rel-link {
  display: inline-flex; gap: 6px; align-items: center; border: 1px solid var(--line); background: var(--panel); border-radius: 5px; padding: 3px 8px;
  cursor: pointer; font-size: var(--fs-s); text-align: left; max-width: 100%; min-width: 0;
}
.rel-link:hover { border-color: var(--accent); }
.rel-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.waited .rel-link { opacity: .7; }
.commit-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 8px; align-items: baseline; font-size: var(--fs-m); }
/* Short hashes are shown whole, never cut by the copy button */
.commit-row code.sha { flex: none; overflow: visible; }
.commit-row .note-line { grid-column: 2 / -1; font-size: var(--fs-s); color: var(--muted); }
.commit-row.faded { opacity: .7; }
.commit-row.faded .sha { text-decoration: line-through; color: var(--muted); }
.sha { color: var(--s-done); }
.old summary { cursor: pointer; font-size: var(--fs-s); color: var(--muted); }
.old[open] { display: grid; gap: 6px; }
.session-link { display: block; text-decoration: none; justify-self: start; }

/* History */
/* Same card as an answered question (QuestionCard) */
.decisions { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.decisions li { border: 1.5px solid var(--line); border-radius: 8px; padding: 10px 12px; display: grid; gap: 6px; background: var(--panel); }
.decisions p { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
.d-text { font-weight: 500; }
.d-meta { font-size: var(--fs-s); color: var(--muted); }
.history { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; font-size: var(--fs-m); }
.history li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 8px; overflow-wrap: anywhere; }
.history time { grid-column: 1 / -1; font-family: var(--f-mono); font-size: var(--fs-xs); color: var(--muted); display: flex; gap: 4px; flex-wrap: wrap; }
.ev { font-size: var(--fs-xs); font-weight: 500; padding: 1px 6px; border-radius: 4px; background: var(--sunk); color: var(--muted); align-self: start; white-space: nowrap; }
.delivery { font-size: var(--fs-xs); padding: 1px 6px; border-radius: 4px; margin-left: 6px; background: var(--sunk); color: var(--muted); }
.delivery.pending { color: var(--s-deferred); }
.delivery.delivered { color: var(--s-done); }

/* Pinned to the bottom of the panel, edge to edge across its padding */
.actions-bar {
  flex: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 10px var(--pad-x, 18px) var(--pad-b, 16px); border-top: 1px solid var(--line);
}
.actions-bar .edit { margin-left: auto; }
</style>
