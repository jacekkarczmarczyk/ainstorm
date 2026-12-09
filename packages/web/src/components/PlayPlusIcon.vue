<script setup lang="ts">
import { Play, Plus } from '@lucide/vue';

// ▶ with a small + at its lower right: "run after the current task" (Lucide has no such icon)
defineProps<{ size?: number }>();
</script>

<template>
  <span class="play-plus" aria-hidden="true">
    <Play :size="size ?? 12" />
    <Plus :size="Math.round((size ?? 12) * .75)" :stroke-width="3.5" class="plus" />
  </span>
</template>

<style scoped>
.play-plus { position: relative; display: inline-grid; place-items: center; }
.plus { position: absolute; right: -5px; bottom: -4px; background: var(--panel); border-radius: 50%; }
</style>
