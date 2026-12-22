import { EMPTY_FILTER, filterToQuery, toggleQuickFilter, type TaskFilter } from '@ainstorm/core';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { SessionView } from '../router.ts';
import { useMapStore } from '../stores/map.ts';
import { useUiStore } from '../stores/ui.ts';
import { useIsMobile } from './useMediaQuery.ts';

const param = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

/** The "Open" status preset: a session entered without a task shows its open tasks, not the closed ones too */
export const OPEN_TASKS = toggleQuickFilter(EMPTY_FILTER, 'open');
export const OPEN_TASKS_QUERY = filterToQuery(OPEN_TASKS);

/**
 * Current session and task come from the path: /s/<session id prefix>/<view>/<task id>.
 * Links are stable and shareable; switching views keeps the selected task.
 */
export function useSelection() {
  const route = useRoute();
  const router = useRouter();
  const map = useMapStore();
  const ui = useUiStore();
  const isMobile = useIsMobile();

  const session = computed(() => map.resolveSession(param(route.params.sessionId)));
  const taskId = computed(() => param(route.params.taskId));
  const view = computed(() => (typeof route.name === 'string' ? route.name : null) as SessionView | null);

  function openPanel() {
    ui.panelHidden = false;
    if (isMobile.value) ui.sheetOpen = true;
  }

  /** Select a task in the current session view (or in the given view of its session). */
  function selectTask(id: string, target?: { view?: SessionView; sessionId?: string }) {
    openPanel();
    const sessionParam = target?.sessionId ? map.sessionParam(target.sessionId) : route.params.sessionId;
    void router.push({ name: target?.view ?? view.value ?? 'tree', params: { sessionId: sessionParam, taskId: id }, query: route.query });
  }

  /**
   * Opens a session view with the given filters; without them, on a task with none (so the task is not hidden), and
   * otherwise with the "Open" preset.
   */
  function openSession(sessionId: string, target: SessionView = 'tree', taskId?: string, filter?: Partial<TaskFilter>) {
    if (taskId) openPanel();
    const f = filter ?? (taskId ? null : OPEN_TASKS);
    void router.push({
      name: target, params: { sessionId: map.sessionParam(sessionId), ...(taskId ? { taskId } : {}) },
      query: f ? filterToQuery({ ...EMPTY_FILTER, ...f }) : {},
    });
  }

  return { session, taskId, view, selectTask, openSession };
}
