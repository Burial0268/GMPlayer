import { onMounted, onUnmounted, ref, watch } from "vue";
import type { PlayerBridge } from "@/utils/tauri/player/bridge";

/** A larger drift from the bridge is a seek and snaps; the main window resends past the same. */
const TIME_SYNC_THRESHOLD = 250;
/** A smaller drift is run off over about this long, the clock at most 25% fast or slow. */
const CLOCK_SLEW_MS = 500;

/** The bridge's time, run on between its sparse anchors: one step a frame while it plays. */
export function useLyricClock(bridge: PlayerBridge) {
  const { state } = bridge;
  const timeMs = ref(0);
  let timeAnchorMs = 0;
  let perfAnchor = 0;
  let clockRate = 1;
  let rafId = 0;

  // Re-anchor the clock to the bridge's time. Snap when paused, on the initial sync (forceSnap)
  // or past the threshold; a smaller drift is run off by changing the clock's rate, never by a
  // step: a step back by a few dozen ms drags the word fill back, which flashes on a short word.
  function sync(forceSnap = false) {
    const bridgeMs = bridge.currentTime.value * 1000 + (bridge.settings.lyricTimeOffset ?? 0);
    const now = performance.now();
    const predicted = timeAnchorMs + (now - perfAnchor) * clockRate;
    const drift = bridgeMs - predicted;
    const snap = forceSnap || !state.isPlaying || Math.abs(drift) > TIME_SYNC_THRESHOLD;
    timeAnchorMs = snap ? bridgeMs : predicted;
    perfAnchor = now;
    clockRate = snap ? 1 : 1 + Math.max(-0.25, Math.min(0.25, drift / CLOCK_SLEW_MS));
    timeMs.value = timeAnchorMs;
  }

  watch(
    () => bridge.currentTime.value,
    () => sync(),
  );
  function tick() {
    timeMs.value = timeAnchorMs + (performance.now() - perfAnchor) * clockRate;
    rafId = requestAnimationFrame(tick);
  }

  watch(
    () => state.isPlaying,
    (playing) => {
      sync(true);
      cancelAnimationFrame(rafId);
      if (playing) rafId = requestAnimationFrame(tick);
    },
  );

  onMounted(() => {
    // Anchored before the first frame, so early frames extrapolate from a real perf origin
    // instead of 0 (which used to fling the current line on open).
    sync(true);
  });
  onUnmounted(() => cancelAnimationFrame(rafId));

  return { timeMs, sync };
}
