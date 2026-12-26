import { nextTick, ref } from "vue";

const VIEW_MARGIN = 10;
/** Corrections per opening. The second one rarely moves anything, and each costs a layout. */
const MAX_CORRECTIONS = 2;

/** How far a box has to move to be inside the window with a margin. */
const intoView = (start: number, size: number, view: number) => {
  const max = Math.max(VIEW_MARGIN, view - size - VIEW_MARGIN);
  return Math.min(Math.max(start, VIEW_MARGIN), max) - start;
};

/**
 * A dropdown at the pointer (`ActionMenu`'s `manual` form), moved into the window when it is drawn
 * over the edge. `menuClass` is a class only this menu has, set through its `menu-props`.
 */
export const usePointerMenu = (menuClass: string) => {
  const show = ref(false);
  const x = ref(0);
  const y = ref(0);
  /** Tells an opening from the ones before it, which may still be waiting for a frame. */
  let opening = 0;

  const correct = (left: number, current: number) => {
    if (left === 0 || current !== opening) return;
    void nextTick(() =>
      requestAnimationFrame(() => {
        if (current !== opening || !show.value) return;
        const menu = document.querySelector(`.${menuClass}.n-dropdown-menu`);
        if (!menu) return;
        const rect = menu.getBoundingClientRect();
        const dx = intoView(rect.left, rect.width, window.innerWidth);
        const dy = intoView(rect.top, rect.height, window.innerHeight);
        if (!dx && !dy) return;
        x.value += dx;
        y.value += dy;
        correct(left - 1, current);
      }),
    );
  };

  const close = () => {
    opening += 1;
    show.value = false;
  };

  /**
   * Closes the menu that is open, lets `prepare` fill the new one, then opens it. Without an event
   * it is a tray, which has no place of its own.
   */
  const open = async (event: MouseEvent | null, prepare: () => void) => {
    close();
    const current = opening;
    await nextTick();
    if (current !== opening) return;
    prepare();
    show.value = true;
    if (!event) return;
    // The pointer stays the anchor: naive flips the menu by its measured height.
    x.value = Math.max(event.clientX, VIEW_MARGIN);
    y.value = Math.max(event.clientY, VIEW_MARGIN);
    correct(MAX_CORRECTIONS, current);
  };

  return { show, x, y, open, close };
};
