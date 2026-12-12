/**
 * index.html's #boot-cover: the shell colour the app fades in from, and the startup timings.
 * Marks are milliseconds since navigation start, so the first one includes loading the bundle.
 */
import { isTauri } from "@/utils/tauri/core/runtime";
import { logNative } from "@/utils/tauri/core/nativeLog";

const marks: [string, number][] = [];
let revealed = false;

export const markBoot = (phase: string): void => {
  marks.push([phase, Math.round(performance.now())]);
};

/** Fade the cover out once the frame behind it has painted. Safe to call more than once. */
export const revealApp = (): void => {
  if (revealed) return;
  revealed = true;
  // Two frames: the first lays the page out, the second is the one that shows it.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const cover = document.getElementById("boot-cover");
      if (cover) {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) cover.remove();
        else {
          cover.classList.add("leaving");
          // A timer, not transitionend: that never fires if the page is hidden mid-fade.
          window.setTimeout(() => cover.remove(), 400);
        }
      }
      markBoot("painted");
      const line = `[boot] ${marks.map(([phase, ms]) => `${phase} ${ms}ms`).join(", ")}`;
      if (isTauri()) logNative("info", line);
      else console.info(line);
    }),
  );
};
