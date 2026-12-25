import { onMounted, onUnmounted, ref, watch } from "vue";
import type { PlayerBridge } from "@/utils/tauri/player/bridge";

/** A larger drift from the bridge is a seek. A smaller one is left: no line here is lit by word. */
const TIME_SYNC_THRESHOLD_MS = 250;

/** The bridge's time, run on between its sparse anchors: one step a frame while it plays. */
export function useTaskbarClock({ state, settings, currentTime }: PlayerBridge) {
  const timeMs = ref(0);
  let anchorMs = 0;
  let anchoredAt = 0;
  let frame = 0;

  const read = () => anchorMs + (performance.now() - anchoredAt);

  function sync() {
    const bridgeMs = currentTime.value * 1000 + (settings.lyricTimeOffset ?? 0);
    if (state.isPlaying && Math.abs(bridgeMs - read()) <= TIME_SYNC_THRESHOLD_MS) return;
    anchorMs = bridgeMs;
    anchoredAt = performance.now();
    timeMs.value = bridgeMs;
  }

  function tick() {
    timeMs.value = read();
    frame = requestAnimationFrame(tick);
  }

  watch([currentTime, () => settings.lyricTimeOffset], sync);
  watch(
    () => state.isPlaying,
    (playing) => {
      sync();
      cancelAnimationFrame(frame);
      if (playing) frame = requestAnimationFrame(tick);
    },
  );
  onMounted(sync);
  onUnmounted(() => cancelAnimationFrame(frame));

  return timeMs;
}
