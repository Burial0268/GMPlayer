import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "../core/runtime";

/** What a press always belongs to, in any window that moves by its empty parts. */
export const CONTROLS =
  "button, a, input, textarea, select, [role='button'], [role='slider'], .bouncing-slider";

/** Moves the window by a press of the main button on anything that is not in `notBy`. */
export const startWindowDrag = (event: MouseEvent, notBy: string) => {
  if (!isTauri() || event.button !== 0 || event.detail > 1) return;
  if (!(event.target instanceof Element) || event.target.closest(notBy)) return;
  event.preventDefault();
  void getCurrentWindow()
    .startDragging()
    .catch(() => {});
};
