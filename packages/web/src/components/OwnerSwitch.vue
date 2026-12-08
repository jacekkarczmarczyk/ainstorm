<script setup lang="ts">
import { nextOwner, type Owner } from '@ainstorm/core';
import { Bot, User } from '@lucide/vue';

// Whose tasks are shown: two halves in one pill, each click goes on to the next of both, yours, Claude's. With counts,
// each half says how many tasks it holds (none shown for 0)
const props = defineProps<{ owner: Owner | null; disabled?: boolean; disabledHelp?: string; counts?: { me: number; claude: number } }>();
const emit = defineEmits<{ change: [owner: Owner | null] }>();
</script>

<template>
  <button
    type="button" class="who" :disabled="disabled" :title="disabled ? disabledHelp : $t('owners.help')"
    :aria-label="$t(`owners.state.${props.owner ?? 'both'}`)" @click="emit('change', nextOwner(owner))"
  >
    <span class="you" :class="{ on: !disabled && owner !== 'claude' }">
      <User :size="14" aria-hidden="true" />{{ $t('owners.you') }}<span v-if="counts?.me" class="n">{{ counts.me }}</span>
    </span>
    <span class="claude" :class="{ on: !disabled && owner !== 'me' }">
      <Bot :size="14" aria-hidden="true" />{{ $t('owners.claude') }}<span v-if="counts?.claude" class="n">{{ counts.claude }}</span>
    </span>
  </button>
</template>

<style scoped>
/* The halves shown are filled in their colour */
.who { display: inline-flex; padding: 0; border: 1px solid var(--line-strong); border-radius: 14px; overflow: hidden; background: var(--panel); font: inherit; font-size: var(--fs-s); cursor: pointer; }
.who > span { display: inline-flex; gap: 4px; align-items: center; padding: 3px 10px; color: var(--muted); }
.who > span + span { border-left: 1px solid var(--line-strong); }
.who .you.on { background: var(--you); color: var(--on-strong); }
.who .claude.on { background: var(--claude); color: var(--on-strong); }
.who:disabled { opacity: .45; cursor: not-allowed; }
.n {
  margin-left: 2px; min-width: 16px; padding: 0 5px; border-radius: 8px; font-size: var(--fs-xs); font-weight: 700; line-height: 16px;
  text-align: center; font-variant-numeric: tabular-nums; background: color-mix(in srgb, currentColor 18%, transparent);
}
</style>
