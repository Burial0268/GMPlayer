import { useMotionValue, useTransform, type MotionValue } from "motion-v";
import { clamp, easeOutCubic, mix, rangeProgress } from "./motionMath";
import { SHEET_FADE_END } from "./useSharedElements";

// One spring drives everything. The sheet (offset, corners, fade) and the artwork ride the whole
// way and the content is carried by the sheet; only a few things get a window, and each window
// opens while something is already moving.
//
// What can be on screen while the sheet is still low — the handle on its top edge, and in layer 2
// the compact title row and the lyrics — sits exactly where the mini bar is carried, so it waits
// for the bar to be nearly gone (useMiniBar) and two sets of text never share a spot; the handle
// goes first. Layer 1's info and controls start below the screen edge and need no window.
export const HANDLE_REVEAL = [0.25, 0.45] as const;
const CONTENT_REVEAL = [0.3, 0.55] as const;
const PEAK_RADIUS = 28;
const CORNERS_SETTLE = 0.7;
const SCRIM_OPACITY = 0.75;

/** Everything the sheet shows of its progress (0 bar, 1 open): offset, corners, fades and scrim. */
export function useSheetLook(progress: MotionValue<number>, headerY: MotionValue<number>) {
  // How far below its open place the closed sheet sits: the bar's top edge. Measured per gesture; it
  // only scales (1 - progress), so it is irrelevant once the player is open.
  const lift = useMotionValue(0);
  const barRadius = useMotionValue(12);
  // The screen's own radius, 0 where unknown.
  const screenRadius = useMotionValue(0);

  const offsetAt = (value: number) => (1 - clamp(value)) * lift.get();
  const reveal = ([from, to]: readonly [number, number]) =>
    useTransform(() => rangeProgress(progress.get(), from, to));

  // Corners swell to the screen's own while the sheet rises and keep them until it arrives; where
  // those are unknown they relax to square instead. Read both radii before any return.
  const corners = useTransform(() => {
    const value = clamp(progress.get());
    const screen = screenRadius.get();
    const swelling = mix(
      barRadius.get(),
      screen || PEAK_RADIUS,
      easeOutCubic(rangeProgress(value, 0, 0.3)),
    );
    // Square at rest, where the screen hides them: the open player repaints under this clip.
    if (screen) return value < 1 ? swelling : 0;
    return mix(swelling, 0, rangeProgress(value, CORNERS_SETTLE, 1));
  });
  // The sheet is the whole shell (background + content), one rigid layer like the queue drawer's.
  const shellStyle = {
    y: useTransform(() => offsetAt(progress.get())),
    borderTopLeftRadius: corners,
    borderTopRightRadius: corners,
  };
  // Cross-fades with the glass bar it rises from. Only the background: the artwork replaces the
  // bar's own from the first pixel, so fading the whole sheet would make it blink.
  const backgroundStyle = {
    opacity: useTransform(() => easeOutCubic(rangeProgress(progress.get(), 0, SHEET_FADE_END))),
  };
  // Dims the page behind the sheet in step with it, like a drawer's backdrop.
  const scrimStyle = { opacity: useTransform(() => SCRIM_OPACITY * clamp(progress.get())) };
  const handleStyle = { opacity: reveal(HANDLE_REVEAL) };
  const contentStyle = { opacity: reveal(CONTENT_REVEAL) };
  const headerStyle = { opacity: contentStyle.opacity, y: headerY };

  return {
    lift,
    barRadius,
    screenRadius,
    offsetAt,
    styles: { shellStyle, backgroundStyle, scrimStyle, handleStyle, contentStyle, headerStyle },
  };
}
