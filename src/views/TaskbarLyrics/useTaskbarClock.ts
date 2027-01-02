import { onMounted, onUnmounted, ref, watch } from "vue";
import type { PlayerBridge } from "@/utils/tauri/player/bridge";

/** A larger drift from the bridge is a seek. A smaller one is left: no line here is lit by word. */
const TIME_SYNC_THRESHOLD_MS = 250;

/** The bridge's time, run on between its sparse anchors: one step a frame while it runs. */
export function useTaskbarClock({ isRunning, settings, currentTime }: PlayerBridge) {
  const timeMs = ref(0);
  let anchorMs = 0;
  let anchoredAt = 0;
  let frame = 0;

  const read = () => anchorMs + (performance.now() - anchoredAt);

  function sync() {
    const bridgeMs = currentTime.value * 1000 + (settings.lyricTimeOffset ?? 0);
    if (isRunning.value && Math.abs(bridgeMs - read()) <= TIME_SYNC_THRESHOLD_MS) return;
    anchorMs = bridgeMs;
    anchoredAt = performance.now();
    timeMs.value = bridgeMs;
  }

  function tick() {
    timeMs.value = read();
    frame = requestAnimationFrame(tick);
  }

  watch([currentTime, () => settings.lyricTimeOffset], sync);
  watch(isRunning, (running) => {
    sync();
    cancelAnimationFrame(frame);
    if (running) frame = requestAnimationFrame(tick);
  });
  onMounted(sync);
  onUnmounted(() => cancelAnimationFrame(frame));

  return timeMs;
}
