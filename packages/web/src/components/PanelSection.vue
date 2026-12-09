<script setup lang="ts">
import { ChevronDown } from '@lucide/vue';
import { useId } from 'vue';
import { useStoredRef } from '../composables/useStoredRef.ts';

// One section of the task panel: a label, a short summary (text, or the summary slot) and a count on the right, and a
// chevron that folds it.
// Open or folded is remembered per section name, for every task.
const props = withDefaults(defineProps<{ name: string; label: string; summary?: string | undefined; count?: string | number | undefined }>(), {
  summary: undefined, count: undefined,
});

const open = useStoredRef(`detailSection.${props.name}`, true);
const id = useId();
</script>

<template>
  <section class="sec" :class="{ folded: !open }" :aria-labelledby="`${id}-head`">
    <h3 :id="`${id}-head`" class="head">
      <button type="button" class="row" :aria-expanded="open" :aria-controls="`${id}-body`" @click="open = !open">
        <span class="label">{{ label }}</span>
        <span class="sum"><slot name="summary">{{ summary }}</slot></span>
        <span v-if="count !== undefined" class="frac count">{{ count }}</span>
        <ChevronDown :size="14" aria-hidden="true" class="chev" />
      </button>
    </h3>
    <div v-show="open" :id="`${id}-body`" class="body"><slot /></div>
  </section>
</template>

<style scoped>
.sec { display: grid; grid-template-columns: minmax(0, 1fr); }
.head { margin: 0; font: inherit; }
.row {
  display: flex; gap: 10px; align-items: center; width: 100%; min-height: 28px; padding: 0;
  border: 0; background: none; color: inherit; text-align: left; font: inherit; cursor: pointer; border-radius: 4px;
}
.row:hover .label, .row:focus-visible .label, .row:hover .chev { color: var(--ink); }
.label { flex: none; }
/* The summary takes the room left and is cut, so the count and the chevron stay at the right edge */
.sum {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: var(--fs-s); color: var(--muted); display: flex; align-items: center;
}
.sum > :deep(.grow) { flex: 1; }
.count { flex: none; }
.chev { flex: none; color: var(--muted); transition: transform .15s; }
.folded .chev { transform: rotate(-90deg); }
.body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding-top: 6px; }
@media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
</style>
