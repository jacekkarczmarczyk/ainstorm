<script setup lang="ts">
import { Menu } from '@lucide/vue';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSelection } from '../composables/useSelection.ts';
import { useMapStore } from '../stores/map.ts';

// Phones only (and the sign-in screen): opens the sidebar's drawer and keeps what waits on you in sight. On desktop
// the sidebar holds everything, so there is no top bar.
defineProps<{ navButton: boolean }>();
const emit = defineEmits<{ 'show-nav': [] }>();
const map = useMapStore();
const router = useRouter();
const route = useRoute();
const { session, openSession } = useSelection();

// Waiting sessions of the current project, of all projects on the start page
const projectKey = computed(() => session.value?.projectKey ?? (typeof route.params.projectKey === 'string' ? route.params.projectKey : null));
const waiting = computed(() => map.waitingSessions.filter(s => !projectKey.value || s.projectKey === projectKey.value));

function openWaiting() {
  const only = waiting.value.length === 1 ? waiting.value[0]! : null;
  if (only) openSession(only.id, 'tree', only.waiting?.kind === 'task' ? only.waiting.taskId : undefined);
  else if (projectKey.value) void router.push({ name: 'project', params: { projectKey: projectKey.value } });
}
</script>

<template>
  <header class="top">
    <button v-if="navButton" type="button" class="icon-btn" :aria-label="$t('sidebar.open')" @click="emit('show-nav')">
      <Menu :size="18" aria-hidden="true" />
    </button>
    <RouterLink :to="{ name: 'home' }" class="logo">{{ $t('app.name') }}</RouterLink>
    <button v-if="waiting.length" type="button" class="waiting" @click="openWaiting">
      <span class="pulse" aria-hidden="true"></span>{{ $t('header.waitingOnYou', waiting.length) }}
    </button>
  </header>
</template>

<style scoped>
.top {
  flex: none; display: flex; align-items: center; gap: 6px 10px; min-height: var(--bar-h); padding: 6px 12px;
  background: var(--chrome); border-bottom: 1px solid var(--line);
}
.icon-btn {
  display: inline-grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 6px; background: none;
  color: var(--muted); cursor: pointer;
}
.icon-btn:hover { background: var(--chrome-hover); color: var(--ink); }
.logo { font-family: var(--f-mono); font-weight: 600; font-size: var(--fs-l); color: var(--ink); text-decoration: none; }
.waiting {
  margin-left: auto; border: 0; background: var(--you); color: var(--on-strong); font-weight: 600; font-size: var(--fs-s);
  padding: 3px 11px; border-radius: 12px; cursor: pointer; display: inline-flex; gap: 7px; align-items: center;
}
.pulse { width: 7px; height: 7px; border-radius: 50%; background: var(--on-strong); animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .3; } }
@media (max-width: 760px) {
  .top { padding-inline: max(8px, env(safe-area-inset-left, 0px)) max(8px, env(safe-area-inset-right, 0px)); }
}
</style>
