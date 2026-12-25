import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { hasRealLyrics, type AMLLLine } from "@/utils/LyricsProcessor";
import { createLyricTimeline, optimizeLyricLines } from "@/utils/lyrics/timeline";
import type { PlayerLyricPayload, usePlayerBridge } from "@/utils/tauri/player/bridge";
import { layoutLyricRows } from "./lyricLayout";
import { useLyricClock } from "./useLyricClock";

const MIN_FONT_SIZE = 16;
const MAX_FONT_SIZE = 96;
const FONT_SIZE_STEP = 4;
/** The window's own padding, and the header with its margin. */
const HEIGHT_TAKEN = 24 + 48;

const payloadKey = (data: PlayerLyricPayload | null) => {
  const lines = data?.amllLines ?? [];
  const last = lines[lines.length - 1];
  return [
    data?.songId ?? "none",
    data?.status ?? "unknown",
    lines.length,
    lines[0]?.startTime ?? 0,
    last?.startTime ?? 0,
    last?.endTime ?? 0,
  ].join(":");
};

/** The rows to show now, sized for a window `windowHeight` high. */
export function useLyricRows(
  bridge: ReturnType<typeof usePlayerBridge>,
  windowHeight: Readonly<Ref<number>>,
) {
  const { state, settings } = bridge;
  const { timeMs, sync } = useLyricClock(bridge);
  const timeline = shallowRef(createLyricTimeline([]));
  const generation = ref(0);
  // Empty unless the payload holds real lyrics.
  const hasLyrics = computed(() => timeline.value.lines.length > 0);

  let shownKey = "";
  watch(
    () => bridge.lyricData.value,
    (data) => {
      // AMLL's timing pass rewrites line times in place; the payload stays the bridge's.
      const lines: AMLLLine[] = hasRealLyrics(data) ? (data?.amllLines ?? []) : [];
      timeline.value = createLyricTimeline(optimizeLyricLines(structuredClone(lines)));
      const key = payloadKey(data);
      if (key === shownKey) return;
      shownKey = key;
      generation.value++;
      sync(true);
    },
    { immediate: true },
  );

  const fontSize = computed(() => {
    // Height past ~170 px buys rows, not size; A+/A- still go up to the max.
    const base = Math.max(20, Math.min(40, 20 + (windowHeight.value - 100) * 0.3));
    const size = Math.round(base + (settings.desktopLyricsFontSizeOffset ?? 0));
    return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));
  });
  const resizeFont = (steps: number) =>
    bridge.setDesktopLyricsFontSizeOffset(
      (settings.desktopLyricsFontSizeOffset ?? 0) + steps * FONT_SIZE_STEP,
    );

  const layout = computed(() =>
    layoutLyricRows({
      timeline: timeline.value,
      timeMs: timeMs.value,
      generation: generation.value,
      title: state.title,
      artist: state.artist,
      showTransl: settings.showTransl,
      showRoma: settings.showRoma,
      fontSize: fontSize.value,
      available: Math.max(44, windowHeight.value - HEIGHT_TAKEN),
    }),
  );

  return { hasLyrics, timeMs, fontSize, resizeFont, layout };
}
