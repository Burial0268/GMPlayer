import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { invoke, isTauri, listen } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import { useMouseThrough, type HitRegion } from "./useMouseThrough";

const UNLOCK_TRIGGER = "unlock-trigger";
/** How long the cursor stays on a locked button before it takes the mouse; its backing fills over
 * the same time. */
const ARM_DELAY_MS = 400;
/** How long the header outlasts the cursor. */
const GRACE_MS = 1500;

/**
 * The header, and the lock. Unlocked, the page sees the mouse and shows the header while it moves.
 * Locked, the window lets the mouse through and Rust says where the cursor is.
 */
export function useLock(header: () => HTMLElement | undefined) {
  const isLocked = ref(false);
  const showHeader = ref(false);
  /** Locked, with the header shown because the cursor is at it. */
  const isTempUnlocked = ref(false);
  /** The locked button the cursor rests on (its `data-hit`): it lights, then takes the mouse. */
  const restingOn = ref<string | null>(null);
  /**
   * A click went through to what lies under the top strip: the user is working there, so no button
   * takes the mouse until the cursor leaves the strip.
   */
  const passedThrough = ref(false);
  /**
   * Wayland: the system says nothing about a cursor outside the window, so the locked window takes
   * the mouse in its hit regions and nowhere else, and the unlock button stays in sight, faint.
   */
  const mouseByRegion = ref(false);

  let headerHovered = false;
  /** The resting button once it has taken the mouse. */
  let armedRegion: string | null = null;
  // Rust's last word. It reports changes only, so re-locking while the cursor is still in a region
  // would leave the header hidden until the cursor left and came back. It is the only test while
  // locked: the header's own `mouseleave` is lost when a button hands the mouse back.
  let cursorInRegion = false;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let relockTimer: ReturnType<typeof setTimeout> | undefined;
  let armTimer: ReturnType<typeof setTimeout> | undefined;

  // ── Unlocked: the header follows the mouse ──────────────────────────

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!headerHovered) showHeader.value = false;
    }, GRACE_MS);
  }

  // Shown by moving only: entering always comes with a move, while the `mouseenter` Chromium sends
  // itself when the content under a stale cursor changes (unlocking swaps the header) would show
  // the backing with nothing to hide it.
  function onMouseMove() {
    if (isLocked.value) return;
    showHeader.value = true;
    scheduleHide();
  }

  // Leaving keeps the idle grace: every exit crosses Tauri's resize border, which is also where a
  // resize starts, so a backing dropped at once would blink out and back as the edge is grabbed.
  function onMouseLeave() {
    if (!isLocked.value) scheduleHide();
  }

  function onHeaderEnter() {
    headerHovered = true;
  }

  function onHeaderLeave() {
    headerHovered = false;
    if (!isLocked.value) scheduleHide();
    else if (isTempUnlocked.value) scheduleRelock();
  }

  // ── Locked: Rust follows the cursor ─────────────────────────────────

  /** Under `mouseByRegion` the regions alone decide, so there is nothing to switch. */
  async function letMouseThrough(through: boolean) {
    if (!mouseByRegion.value) {
      await windowManager.setIgnoreCursorEvents("desktop-lyrics", through);
    }
  }

  function disarm() {
    clearTimeout(armTimer);
    restingOn.value = null;
    armedRegion = null;
  }

  function scheduleRelock() {
    clearTimeout(relockTimer);
    relockTimer = setTimeout(() => {
      if (!isLocked.value || !isTempUnlocked.value || cursorInRegion) return;
      isTempUnlocked.value = false;
      showHeader.value = false;
      void letMouseThrough(true);
    }, GRACE_MS);
  }

  /**
   * The header's buttons, then the strip along the top down to the header's bottom edge, which only
   * shows the header. Under `mouseByRegion` a region blocks what is under it: only the buttons in
   * sight are one.
   */
  function hitRegions(): HitRegion[] {
    const el = header();
    if (!isLocked.value || !el) return [];
    const buttons = [...el.querySelectorAll<HTMLElement>("[data-hit]")].map((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      return { id: button.dataset.hit!, x: left, y: top, width, height };
    });
    if (mouseByRegion.value) {
      return showHeader.value ? buttons : buttons.filter(({ id }) => id === "unlock");
    }
    const height = el.getBoundingClientRect().bottom;
    return [...buttons, { id: UNLOCK_TRIGGER, x: 0, y: 0, width: window.innerWidth, height }];
  }

  const mouseThrough = useMouseThrough({
    regions: hitRegions,
    onHit(hit) {
      cursorInRegion = hit !== null;
      if (!isLocked.value) return void letMouseThrough(false);

      // Clicks pass through until the cursor has stayed on a button for a moment: one aimed past
      // the window still reaches what is under it. The button fills meanwhile, so the wait shows.
      disarm();
      void letMouseThrough(true);
      if (hit === null) {
        passedThrough.value = false;
        // Clicks already pass through; the header goes after a short grace period.
        if (isTempUnlocked.value) scheduleRelock();
        return;
      }
      if (hit !== UNLOCK_TRIGGER && !passedThrough.value) rest(hit);
      isTempUnlocked.value = true;
      showHeader.value = true;
    },
    onPress(hit) {
      // One on the armed button is its own click.
      if (!isLocked.value || hit === armedRegion) return;
      passedThrough.value = true;
      disarm();
    },
  });

  function rest(hit: string) {
    restingOn.value = hit;
    const arm = () => {
      armedRegion = hit;
      void letMouseThrough(false);
    };
    // A region has the mouse already: the press may be the next thing Rust reports.
    if (mouseByRegion.value) arm();
    else armTimer = setTimeout(arm, ARM_DELAY_MS);
  }

  watch(showHeader, () => {
    if (isLocked.value) void mouseThrough.updateRegions();
  });

  async function lock() {
    isLocked.value = true;
    showHeader.value = false;
    // Click-through suppresses the `mouseleave` that would follow on the header, so clear it now
    // or `scheduleRelock` will not hide the header again.
    headerHovered = false;
    clearTimeout(hideTimer);
    await letMouseThrough(true);
    cursorInRegion = false;
    passedThrough.value = false;
    await mouseThrough.start();
  }

  async function unlock() {
    // Unless a button had taken the mouse (its own click unlocks), the page saw no pointer events
    // while locked: the header shown for the top strip and the hover a button left are stale.
    if (armedRegion === null) {
      showHeader.value = false;
      headerHovered = false;
    }
    isLocked.value = false;
    isTempUnlocked.value = false;
    disarm();
    passedThrough.value = false;
    clearTimeout(relockTimer);
    await mouseThrough.stop();
    // Unlocked, the page's own mouse events drive the header.
    await letMouseThrough(false);
  }

  let unlistenUnlock: (() => void) | undefined;
  onMounted(async () => {
    if (!isTauri()) return;
    mouseByRegion.value = Boolean(await invoke<boolean>("mouse_by_region"));
    await windowManager.setIgnoreCursorEvents("desktop-lyrics", false);
    // From the main window: the tray, or the player's button.
    unlistenUnlock = await listen("desktop-lyrics-unlock", () => {
      if (isLocked.value) void unlock();
    });
  });
  onUnmounted(() => {
    clearTimeout(hideTimer);
    clearTimeout(relockTimer);
    disarm();
    unlistenUnlock?.();
    void mouseThrough.stop();
  });

  return {
    isLocked,
    showHeader,
    isTempUnlocked,
    restingOn,
    passedThrough,
    mouseByRegion,
    armDelay: computed(() => (mouseByRegion.value ? 0 : ARM_DELAY_MS)),
    lock,
    unlock,
    onMouseMove,
    onMouseLeave,
    onHeaderEnter,
    onHeaderLeave,
  };
}
