<script setup lang="ts">
import { Crosshair } from '@lucide/vue';
import { computed, ref, watchEffect } from 'vue';
import BulkActionBar from '../components/BulkActionBar.vue';
import DetailPanel from '../components/DetailPanel.vue';
import FilterBar from '../components/FilterBar.vue';
import SessionStrip from '../components/SessionStrip.vue';
import { useIsMobile } from '../composables/useMediaQuery.ts';
import { useResizable } from '../composables/useResizable.ts';
import { useSelection } from '../composables/useSelection.ts';
import { useSessionFocus } from '../composables/useSessionFocus.ts';
import { SESSION_VIEWS } from '../router.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';

// Everything under /s/<session> is limited to that session's tasks
const ui = useUiStore();
const map = useMapStore();
const isMobile = useIsMobile();
const { session, view, taskId } = useSelection();
const focus = useSessionFocus();

watchEffect(() => { if (session.value) ui.projectKey = session.value.projectKey; });
const showFilters = computed(() => view.value === 'tree' || view.value === 'board');

// Desktop: the task panel slides in over the view, under the session's header and toolbar, which stay usable. Its left
// edge resizes it. (On phones App shows it as a sheet.)
const area = ref<HTMLElement | null>(null);
const resize = useResizable(area, computed({ get: () => ui.detailWidth, set: v => { ui.detailWidth = v; } }));
const panel = computed(() => !isMobile.value && !ui.panelHidden && !!taskId.value && map.task(taskId.value) !== undefined);
</script>

<template>
  <!-- The session's header and its toolbar stay in place; only the view under them scrolls -->
  <div v-if="session" class="workspace">
    <SessionStrip :session="session" class="ws-head" />
    <!-- Filters first, the views on the right -->
    <div v-if="!isMobile || showFilters" class="ws-toolbar">
      <FilterBar v-if="showFilters" />
      <nav v-if="!isMobile" class="tabs" :aria-label="$t('header.views')">
        <template v-for="v in SESSION_VIEWS" :key="v">
          <!-- Focus is only useful when the project focus is in this session -->
          <span v-if="v === 'focus' && focus.disabledReason.value" class="tab disabled" aria-disabled="true" :title="focus.disabledReason.value">{{ $t(`views.${v}`) }}</span>
          <RouterLink
            v-else :to="{ name: v, params: $route.params, query: $route.query }"
            class="tab" :class="{ active: view === v, focus: v === 'focus' }"
          ><Crosshair v-if="v === 'focus'" :size="14" aria-hidden="true" />{{ $t(`views.${v}`) }}</RouterLink>
        </template>
      </nav>
    </div>
    <div ref="area" class="ws-main">
      <div class="ws-content">
        <RouterView />
        <BulkActionBar v-if="view === 'tree'" :session="session" />
      </div>
      <Transition name="dock">
        <div v-if="panel" class="dock">
          <div
            class="handle" role="separator" aria-orientation="vertical" tabindex="0"
            :aria-label="$t('resize.label')" :aria-valuenow="ui.detailWidth" :title="$t('resize.hint')"
            @pointerdown="resize.onPointerDown" @pointermove="resize.onPointerMove" @pointerup="resize.onPointerUp"
            @pointercancel="resize.onPointerUp" @dblclick="resize.reset" @keydown="resize.onKeyDown"
          ></div>
          <DetailPanel :mobile="false" />
        </div>
      </Transition>
    </div>
  </div>
  <div v-else class="missing">
    <p class="empty">{{ $t('session.notFound') }}</p>
    <RouterLink :to="{ name: 'home' }" class="link accent">{{ $t('session.backHome') }}</RouterLink>
  </div>
</template>

<style scoped>
.workspace { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* A tall header (a long wait, a queue) scrolls on its own rather than squeezing the view out */
.ws-head { flex: none; max-height: 45%; overflow: auto; padding: 14px 28px 12px; }
.ws-toolbar {
  flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 7px 28px;
  border-block: 1px solid var(--line); background: var(--bg);
}
/* Under the toolbar: the view, and the task panel lying over its right side */
.ws-main { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
.dock {
  position: absolute; top: 0; right: 0; bottom: 0; z-index: 5; width: var(--detail-w);
  display: grid; grid-template-columns: 6px minmax(0, 1fr); box-shadow: -12px 0 28px rgb(0 0 0 / .12);
}
/* Like a ball under constant acceleration: opening, the panel falls in to the left and bounces off its place five times
   (each bounce 0.6 of the speed, so 0.36 of the height); closing, it falls out to the right with the same acceleration.
   Each fall is ease-in and each rise ease-out quadratic, so every segment is an exact parabola. */
.dock-enter-active { animation: dock-bounce 1.08s; }
.dock-leave-active { transition: transform .288s cubic-bezier(.333, 0, .667, .333); }
.dock-leave-to { transform: translateX(100%); }
/* Falls (toward the floor on the left) speed up: ease-in; rises (back to the right) slow down: ease-out */
@keyframes dock-bounce {
  0% { transform: translateX(100%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  26.55% { transform: translateX(0); animation-timing-function: cubic-bezier(.333, .667, .667, 1); }
  42.48% { transform: translateX(36%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  58.41% { transform: translateX(0); animation-timing-function: cubic-bezier(.333, .667, .667, 1); }
  67.96% { transform: translateX(12.96%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  77.52% { transform: translateX(0); animation-timing-function: cubic-bezier(.333, .667, .667, 1); }
  83.26% { transform: translateX(4.67%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  88.99% { transform: translateX(0); animation-timing-function: cubic-bezier(.333, .667, .667, 1); }
  92.43% { transform: translateX(1.68%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  95.87% { transform: translateX(0); animation-timing-function: cubic-bezier(.333, .667, .667, 1); }
  97.94% { transform: translateX(.6%); animation-timing-function: cubic-bezier(.333, 0, .667, .333); }
  100% { transform: translateX(0); }
}
/* The panel's left edge is the handle: a hairline that turns into the accent when grabbed */
.handle { cursor: col-resize; position: relative; touch-action: none; background: var(--panel); z-index: 1; }
.handle::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: var(--line); transition: background .15s, width .15s; }
.handle:hover::after, .handle:focus-visible::after { background: var(--accent); width: 3px; }
.handle:focus-visible { outline: none; }
@media (prefers-reduced-motion: reduce) {
  .dock-enter-active { animation: none; }
  .dock-leave-active { transition: none; }
}
/* A column, so a view can take the height left (the board scrolls its columns on their own) */
.ws-content { flex: 1; min-height: 0; overflow: auto; padding: 16px 28px 0; display: flex; flex-direction: column; gap: 12px; }
.ws-content > * { min-width: 0; }
@media (min-width: 761px) {
  .ws-toolbar :deep(.search input) { width: 220px; }
}
/* Room under the last row, and the bulk bar sits on the bottom edge while it scrolls */
.ws-content::after { content: ""; height: 12px; }
.tabs { display: flex; gap: 2px; background: var(--sunk); padding: 2px; border-radius: 7px; margin-left: auto; }
.tab { padding: 3px 12px; border-radius: 5px; font-size: var(--fs-m); font-weight: 500; color: var(--muted); text-decoration: none; }
.tab:hover { color: var(--ink); }
.tab.active { background: var(--panel); color: var(--ink); box-shadow: 0 1px 2px rgb(0 0 0 / .12); }
.tab { display: inline-flex; gap: 5px; align-items: center; }
.tab.focus { color: var(--accent); font-weight: 600; }
.tab.focus.active { color: var(--accent); }
.tab.disabled { opacity: .45; cursor: not-allowed; }
.missing { display: grid; gap: 8px; padding: 24px 28px; justify-items: start; }
@media (max-width: 760px) {
  .workspace { display: block; }
  .ws-head { max-height: none; overflow: visible; padding: 12px 16px 10px; }
  .ws-toolbar { padding: 8px 16px; }
  .ws-main { display: block; }
  .ws-content { overflow: visible; padding: 12px 16px 0; }
  .missing { padding: 16px; }
}
</style>
