<script setup lang="ts">
import { defaultSessionTitle } from '@ainstorm/core';
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import AppHeader from './components/AppHeader.vue';
import AppRail from './components/AppRail.vue';
import AppSidebar from './components/AppSidebar.vue';
import ConfirmChangeDialog from './components/ConfirmChangeDialog.vue';
import CopyText from './components/CopyText.vue';
import ToastHost from './components/ToastHost.vue';
import { useResizable } from './composables/useResizable.ts';
import { useStoredRef } from './composables/useStoredRef.ts';
import { useWaitNotifications } from './composables/useWaitNotifications.ts';
import { useDialogStore } from './stores/dialog.ts';
import { useMapStore } from './stores/map.ts';
import { useUiStore } from './stores/ui.ts';

const map = useMapStore();
const ui = useUiStore();
const dialog = useDialogStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const body = ref<HTMLElement | null>(null);
const resize = useResizable(body, computed({ get: () => ui.detailWidth, set: v => { ui.detailWidth = v; } }));

// The details panel appears only in a session view with a task selected; otherwise the view uses the full width
const inSession = computed(() => route.params.sessionId !== undefined);
const hasTask = computed(() => typeof route.params.taskId === 'string' && route.params.taskId !== '' && map.task(route.params.taskId) !== undefined);
const blocked = computed(() => (map.connection === 'auth' ? 'auth' : map.loaded ? null : map.loadError));
const showPanel = computed(() => !blocked.value && inSession.value && hasTask.value && !ui.panelHidden);

// The sidebar is docked on the left (it can be hidden, also with "["); its column slides shut when hidden.
// Like the map, it is not shown while blocked.
const navHidden = useStoredRef('sidebarHidden', false);
const showSidebar = computed(() => !blocked.value && map.loaded);

watchEffect(() => {
  const root = document.documentElement;
  if (ui.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', ui.theme);
});
useWaitNotifications();
// The tab title names the session of the page ("AIN: its title", its id while it has no name) or the project (tabs of
// several projects stay apart), and how many sessions wait on the user
const pageSession = computed(() => map.resolveSession(typeof route.params.sessionId === 'string' ? route.params.sessionId : null));
const pageProject = computed(() => map.project(pageSession.value?.projectKey
  ?? (typeof route.params.projectKey === 'string' ? route.params.projectKey : null)));
watchEffect(() => {
  const n = map.waitingSessions.length;
  const s = pageSession.value;
  const p = pageProject.value;
  const count = n ? `(${n})` : null;
  document.title = (s
    ? [`${s.projectKey}: ${s.title === defaultSessionTitle(s.id) ? s.id : s.title}`, count]
    : [p ? `${p.key} ${p.name} ·` : null, count, t('app.name')]).filter(Boolean).join(' ');
});

// Esc closes the innermost thing: a dialog, then the task panel. A field, a menu or a list that
// is open handles Esc itself (clears, closes), and still being in the page while it does, the panel stays.
const handledInPlace = (e: KeyboardEvent) => (e.target instanceof Element && e.target.closest('input, textarea, select') !== null)
  || document.querySelector('[role="dialog"], [role="menu"], .dd-pop') !== null;
function onKey(e: KeyboardEvent) {
  if (e.key === '[' && !e.ctrlKey && !e.metaKey && !e.altKey && showSidebar.value && !handledInPlace(e)) {
    navHidden.value = !navHidden.value;
    return;
  }
  if (e.key !== 'Escape') return;
  if (dialog.current) dialog.close();
  else if (showPanel.value && !handledInPlace(e)) ui.panelHidden = true;
}
onMounted(async () => {
  window.addEventListener('keydown', onKey);
  await Promise.all([map.load(), router.isReady()]);
  ui.detailWidth = resize.clamp(ui.detailWidth);
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="app" :class="{ desk: showSidebar, 'nav-hidden': showSidebar && navHidden }">
    <!-- The sidebar folds to a narrow rail; its column slides between the two widths -->
    <div v-if="showSidebar" class="side-wrap">
      <AppSidebar class="side" :inert="navHidden" @hide="navHidden = true" />
      <AppRail class="rail" :inert="!navHidden" @show="navHidden = false" />
    </div>
    <div class="main">
      <!-- No top bar while the sidebar is shown: everything it held is there -->
      <AppHeader v-if="!showSidebar" />
      <div ref="body" class="body" :style="{ '--detail-w': `${ui.detailWidth}px` }">
        <main class="view" :class="{ 'in-session': inSession && !blocked }">
          <!-- Signed out after loading (e.g. the session expired): the map would be stale, so the sign-in screen replaces it -->
          <div v-if="blocked" class="blocked" role="alert">
            <h1>{{ $t(`load.${blocked}.title`) }}</h1>
            <p>{{ $t(`load.${blocked}.text`) }}</p>
            <CopyText v-if="blocked === 'auth'" value="/ainstorm:open"><code>/ainstorm:open</code></CopyText>
          </div>
          <template v-else-if="map.loaded">
            <p v-if="map.connection === 'reconnecting'" class="lost" role="status">{{ $t('load.reconnecting') }}</p>
            <RouterView />
          </template>
        </main>
      </div>
    </div>
    <ToastHost />
    <ConfirmChangeDialog />
  </div>
</template>

<style scoped>
/* An app shell: the window does not scroll. The sidebar, the view and the details panel each scroll on their own. */
.app { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr); }
.app.desk { grid-template-columns: var(--sidebar-w) minmax(0, 1fr); transition: grid-template-columns .22s ease; }
.app.desk.nav-hidden { grid-template-columns: var(--rail-w) minmax(0, 1fr); }
/* The sidebar keeps its width while its column shrinks, so it slides under the rail instead of squeezing its text;
   the rail fades in over it */
.side-wrap { position: relative; min-height: 0; min-width: 0; overflow: hidden; }
.side { width: var(--sidebar-w); min-height: 0; }
.nav-hidden .side { visibility: hidden; transition: visibility 0s linear .22s; }
.rail {
  position: absolute; inset: 0 auto 0 0; width: var(--rail-w);
  opacity: 0; visibility: hidden; transition: opacity .12s, visibility 0s linear .12s;
}
.nav-hidden .rail { opacity: 1; visibility: visible; transition: opacity .15s .08s; }
@media (prefers-reduced-motion: reduce) {
  .app.desk, .rail, .nav-hidden .rail { transition: none; }
}
.main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
.view { min-height: 0; min-width: 0; overflow: auto; padding: 20px 28px 28px; }
/* A session lays out its own header, toolbar and scrolling content */
.view.in-session { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
.blocked { max-width: 520px; margin: 12vh auto 0; display: grid; gap: 10px; text-align: center; justify-items: center; }
.blocked h1 { margin: 0; font-size: var(--fs-xxl); }
.blocked p { margin: 0; color: var(--muted); }
.blocked code { font-family: var(--f-mono); background: var(--sunk); padding: 4px 10px; border-radius: 5px; }
.lost {
  position: sticky; top: 0; z-index: 4; margin: 0 0 8px; padding: 8px 12px; border-radius: 6px; font-size: var(--fs-m);
  background: color-mix(in srgb, var(--s-deferred) 14%, var(--panel)); border: 1px solid color-mix(in srgb, var(--s-deferred) 45%, transparent);
}
</style>
