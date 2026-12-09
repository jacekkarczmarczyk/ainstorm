<script setup lang="ts">
import type { Task } from '@ainstorm/core';
import { Check, CircleQuestionMark, Trash2, User } from '@lucide/vue';
import { computed } from 'vue';
import { decisionCounts } from '../ui/waiting.ts';

// What a task wants from the user, the same in every view, one badge per thing: YOU (a person icon: the user's task),
// ACTION (theirs to do: amber until done, then green with a tick, grey with a bin when dropped), DECISION (a question mark
// and decided/all: Claude's questions and the user's own decision, amber while some wait, green with a tick once all are
// made), and Claude's PROPOSAL.
// ownerOnly: only whose task it is (YOU, Claude's PROPOSAL), as in the task panel's header
const props = defineProps<{ task: Task; ownerOnly?: boolean }>();
const counts = computed(() => decisionCounts(props.task));
const action = computed(() => {
  if (props.task.owner !== 'me' || props.task.ask !== 'action') return null;
  return props.task.status === 'done' ? 'done' : props.task.status === 'dropped' ? 'dropped' : 'todo';
});
const allDecided = computed(() => counts.value.decided === counts.value.total);
</script>

<template>
  <!-- YOU and DECISION are icons; their names stay for screen readers and in the tooltip -->
  <span v-if="task.owner === 'me'" class="badge-you icon-only" role="img" :aria-label="$t('owner.me')" :title="$t('owner.me')"><User :size="13" :stroke-width="2.5" aria-hidden="true" /></span>
  <span v-else-if="task.ask === 'proposal'" class="badge-claude" :title="$t('task.proposalHelp')">{{ $t('task.proposal') }}</span>
  <span v-if="action && !ownerOnly" class="badge-ask" :class="action" :title="$t(`owner.action.${action}`)">
    {{ $t('ask.action') }}<Check v-if="action === 'done'" :size="12" :stroke-width="3" aria-hidden="true" /><Trash2 v-else-if="action === 'dropped'" :size="12" aria-hidden="true" />
  </span>
  <span
    v-if="counts.total && !ownerOnly" class="badge-ask" :class="allDecided ? 'done' : 'todo'"
    :title="allDecided ? $t('detail.allDecided') : $t('detail.toDecide', counts.total - counts.decided)"
  >
    <CircleQuestionMark :size="13" :stroke-width="2.5" aria-hidden="true" /><span class="sr-only">{{ $t('ask.decision') }}</span><Check v-if="allDecided" :size="12" :stroke-width="3" aria-hidden="true" />
    <span v-else class="badge-count">{{ counts.decided }}/{{ counts.total }}</span>
  </span>
</template>
