<script setup lang="ts">
import type { Task } from '@ainstorm/core';

// Who a task waits for, the same in every view: the user's tasks ("You · decision"), and Claude's that start with a proposal.
// toDecide (ui/waiting.ts:decisionsToMake): decisions waiting on the user, counted inside their badge ("You · decision 1");
// on Claude's tasks these are its open questions, shown on their own.
defineProps<{ task: Pick<Task, 'owner' | 'ask'>; toDecide?: number }>();
</script>

<template>
  <span v-if="task.owner === 'me'" class="badge-you">
    {{ task.ask ? $t('task.you', { ask: $t(`ask.${task.ask}`) }) : $t('owner.me') }}
    <span v-if="toDecide" class="badge-you-q" :title="$t('detail.toDecide', toDecide)">{{ toDecide }}</span>
  </span>
  <span v-else-if="task.ask === 'proposal'" class="badge-claude" :title="$t('task.proposalHelp')">{{ $t('task.proposal') }}</span>
  <span v-if="toDecide && task.owner !== 'me'" class="badge-question" :title="$t('task.question')">? {{ toDecide }}</span>
</template>
