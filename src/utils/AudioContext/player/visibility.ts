import useMusicDataStore from "@/store/musicData";
import { SoundManager } from "../sound/SoundManager";
import { stopBackendAnalysis, syncBackendAnalysis } from "./analysisLoop";
import { reconcileBackend } from "./backendSync";
import { readClockNow, startBackgroundMonitor, stopBackgroundMonitor } from "./clock";
import { markPageVisible } from "./pageVisibility";
import { persistPlaybackNow } from "./position";

/** Also called from Tauri's main-window-visibility events: `hide()` fires no visibilitychange. */
export const setPageVisible = (visible: boolean): void => {
  markPageVisible(visible);
  if (!visible) {
    stopBackendAnalysis();
    // Android may kill a backgrounded process without another event, and hidden to the tray is
    // where a desktop session usually ends — on Windows by shutdown or logoff, which give the page no
    // exit hook (see `CHECKPOINT_MS` in `position.ts`).
    void persistPlaybackNow();
    startBackgroundMonitor();
    return;
  }
  reconcileBackend();
  const sound = SoundManager.getCurrentSound();
  syncBackendAnalysis(sound);
  if (sound) readClockNow(sound, useMusicDataStore());
  stopBackgroundMonitor();
};

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () =>
    setPageVisible(document.visibilityState === "visible"),
  );
}
