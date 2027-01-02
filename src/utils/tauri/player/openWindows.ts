/**
 * Which content windows (the mini player, the desktop and the taskbar lyrics) are open and seen.
 * Only those are told the time and the lyrics, so with none open nothing is built or sent.
 */

import { getTauri } from "../core/runtime";
import { windowManager } from "../window/manager";
import { PLAYER_CONTENT_WINDOW_LABELS } from "./types";

/**
 * A net for a lost event only: a window announces itself with `slaveReady`, and Rust tells of
 * every show, hide and close. Slow, since a pass asks for the state of each window.
 */
const RECONCILE_MS = 15_000;

/** In the order of the labels. The clock reads it on every tick, so it is not built there. */
let open: readonly string[] = [];
let reconcileTimer: ReturnType<typeof setInterval> | undefined;
let onOpened: (label: string) => void = () => {};

export const openContentWindows = (): readonly string[] => open;

/** Whether that is news. */
export const setContentWindowOpen = (label: string, isOpen: boolean): boolean => {
  const labels: readonly string[] = PLAYER_CONTENT_WINDOW_LABELS;
  if (!labels.includes(label) || open.includes(label) === isOpen) return false;
  open = labels.filter((each) => (each === label ? isOpen : open.includes(each)));
  if (!open.length) {
    clearInterval(reconcileTimer);
    reconcileTimer = undefined;
  } else reconcileTimer ??= setInterval(reconcile, RECONCILE_MS);
  return true;
};

const showOrHide = (label: string, isOpen: boolean): void => {
  if (setContentWindowOpen(label, isOpen) && isOpen) onOpened(label);
};

/** A window that is hidden counts as closed. One whose state cannot be read stays as it was. */
const reconcile = async (): Promise<void> => {
  const states = await Promise.all(
    PLAYER_CONTENT_WINDOW_LABELS.map((label) =>
      windowManager.getWindowState(label).catch(() => null),
    ),
  );
  states.forEach((state, i) => {
    if (state) showOrHide(PLAYER_CONTENT_WINDOW_LABELS[i], state.exists && state.visible);
  });
};

/**
 * Follows the windows. `opened` brings one up to date that did not announce itself: shown again,
 * its page never reloaded, or open since before this page was (re)loaded.
 */
export const followContentWindows = async (opened: (label: string) => void): Promise<void> => {
  onOpened = opened;
  await getTauri()?.event.listen<{ label?: unknown; visible?: unknown }>(
    "managed-window-visibility",
    ({ payload }) => {
      if (typeof payload?.label === "string" && typeof payload.visible === "boolean") {
        showOrHide(payload.label, payload.visible);
      }
    },
  );
  void reconcile();
};
