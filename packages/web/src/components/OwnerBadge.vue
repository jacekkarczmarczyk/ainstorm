<script setup lang="ts">
import type { Task } from '@ainstorm/core';

// Who a task waits for, the same in every view: the user's tasks ("You · decision"), and Claude's that start with a proposal.
// Questions: Claude's open questions, shown inside the user's badge ("You · decision ?1"), or on their own on Claude's tasks.
defineProps<{ task: Pick<Task, 'owner' | 'ask'>; questions?: number }>();
</script>

<template>
  <span v-if="task.owner === 'me'" class="badge-you">
    {{ task.ask ? $t('task.you', { ask: $t(`ask.${task.ask}`) }) : $t('owner.me') }}
    <span v-if="questions" class="badge-you-q" :title="$t('task.question')">?{{ questions }}</span>
  </span>
  <span v-else-if="task.ask === 'proposal'" class="badge-claude" :title="$t('task.proposalHelp')">{{ $t('task.proposal') }}</span>
  <span v-if="questions && task.owner !== 'me'" class="badge-question" :title="$t('task.question')">? {{ questions }}</span>
</template>
