<script setup lang="ts">
import { treeRows } from '@ainstorm/core';
import { computed, nextTick, onMounted } from 'vue';
import TaskRow from '../components/TaskRow.vue';
import { useSelection } from '../composables/useSelection.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';

const map = useMapStore();
const ui = useUiStore();
const { session, taskId, selectTask } = useSelection();

const rows = computed(() => (session.value
  ? treeRows(map.sessionIndex(session.value.id), {
    filter: ui.filter, facets: map.facets, collapsed: ui.collapsed, hideClosedBranches: false,
  })
  : []));

// A link to a task scrolls it into view
onMounted(async () => {
  if (!taskId.value) return;
  await nextTick();
  document.getElementById(`row-${taskId.value}`)?.scrollIntoView({ block: 'center' });
});
</script>

<template>
  <section>
    <ul v-if="rows.length" class="rows">
      <TaskRow v-for="row in rows" :key="row.task.id" :row="row" :selected="row.task.id === taskId" @select="id => selectTask(id)" />
    </ul>
    <p v-else class="empty">{{ $t('tree.empty') }}</p>
  </section>
</template>

<style scoped>
/* The rows lay out by the width they get (the details panel and the sidebar take some), not by the window's */
.rows { list-style: none; margin: 0; padding: 0; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); container: rows / inline-size; }
</style>
