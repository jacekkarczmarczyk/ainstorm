<script setup lang="ts">
import { computed } from 'vue';
import { useSelection } from '../composables/useSelection.ts';
import { useMapStore } from '../stores/map.ts';
import TaskDetail from './TaskDetail.vue';

const map = useMapStore();
const { taskId } = useSelection();

const task = computed(() => map.task(taskId.value));
</script>

<template>
  <aside class="detail" :aria-label="$t('detail.label')">
    <TaskDetail v-if="task" :task="task" />
    <p v-else class="empty">{{ $t('detail.pick') }}</p>
  </aside>
</template>

<style scoped>
/* The panel does not scroll itself: the task inside keeps its header and action bar in place and scrolls its content.
   The padding variables are the panel's edges, used by those three parts. */
.detail {
  --pad-t: 16px; --pad-x: 20px; --pad-b: 14px;
  min-height: 0; min-width: 0; overflow: hidden; display: flex; flex-direction: column;
  background: var(--panel);
}
.empty { padding: var(--pad-t) var(--pad-x); }
</style>
