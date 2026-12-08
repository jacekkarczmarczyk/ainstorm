<script setup lang="ts">
import { PanelLeftOpen } from '@lucide/vue';
import SettingsMenu from './SettingsMenu.vue';

// The sidebar folded to a narrow rail on desktop: a button that brings it back, the settings at the foot
const emit = defineEmits<{ show: [] }>();
</script>

<template>
  <div class="rail">
    <button type="button" class="rail-btn" :aria-label="$t('sidebar.show')" :title="$t('sidebar.showHint')" @click="emit('show')">
      <PanelLeftOpen :size="16" aria-hidden="true" />
    </button>
    <div class="rail-foot"><SettingsMenu /></div>
  </div>
</template>

<style scoped>
.rail {
  display: flex; flex-direction: column; align-items: center; height: 100%; padding: 10px 0 calc(6px + env(safe-area-inset-bottom, 0px));
  background: var(--chrome); border-right: 1px solid var(--line);
}
.rail-btn {
  display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 6px;
  background: none; color: var(--muted); cursor: pointer;
}
.rail-btn:hover { background: var(--chrome-hover); color: var(--ink); }
.rail-foot { margin-top: auto; }
</style>
