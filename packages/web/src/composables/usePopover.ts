import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';

/**
 * A dropdown with a search box: opening clears the search and focuses it, a click outside the root closes it.
 * `onOpen` runs once the popover is rendered (e.g. to scroll to the current item).
 */
export function usePopover(onOpen?: () => void) {
  const open = ref(false);
  const query = ref('');
  const root = ref<HTMLElement | null>(null);
  const search = ref<HTMLInputElement | null>(null);
  // The list (`.dd-pop` or `[role="menu"]` in the root) goes to the top layer (popover="manual") and is anchored to the root:
  // no `overflow` cuts it, and it flips to where there is room (see `.dd-pop` in base.css)
  const anchor = `--dd-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  async function toggle() {
    open.value = !open.value;
    query.value = '';
    if (!open.value) return;
    await nextTick();
    const pop = root.value?.querySelector<HTMLElement>('.dd-pop, [role="menu"]');
    if (root.value && pop) {
      root.value.style.setProperty('anchor-name', anchor);
      pop.style.setProperty('position-anchor', anchor);
      pop.setAttribute('popover', 'manual');
      pop.showPopover();
    }
    search.value?.focus();
    onOpen?.();
  }

  const onPointerDown = (e: PointerEvent) => {
    if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false;
  };
  onMounted(() => document.addEventListener('pointerdown', onPointerDown));
  onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown));

  return { open, query, root, search, toggle };
}
