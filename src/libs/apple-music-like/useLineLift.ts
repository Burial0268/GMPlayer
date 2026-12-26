import { watch, type ShallowRef } from "vue";
import type { DomLyricPlayer, LyricLineMouseEvent } from "@applemusic-like-lyrics/core";
import { animateMini } from "motion-v";
import type { LyricShareOrigin } from "@/composables/useLyricShare";
import { useLayerNavigation } from "@/utils/navigation";
import { lineElement, measureLine } from "./measureLine";

const LIFT_EASE = [0.32, 0.72, 0, 1] as const;

/**
 * A long press lifts the line before the share layer takes it over, as in Apple Music. Measured
 * before the lift, so the layer gets the resting box.
 */
export function useLineLift(
  player: ShallowRef<DomLyricPlayer | undefined>,
  options: {
    share: (lineIndex: number, origin: LyricShareOrigin) => void;
    /** The share layer has left. */
    left: () => void;
  },
) {
  const navigation = useLayerNavigation();
  let pressed: { el: HTMLElement; origin: LyricShareOrigin; id: number } | undefined;
  let lifted: HTMLElement | undefined;
  let liftTimer = 0;
  let sharing = false;

  const press = (event: PointerEvent) => {
    // A mouse opens on right click with nothing to hold.
    if (event.pointerType !== "touch") return;
    // A second finger leaves the press with the first.
    if (pressed && !event.isPrimary) return;
    const map = player.value?.lyricGroupElementMap;
    let node = event.target instanceof Element ? event.target : null;
    while (node && map && !map.has(node)) node = node.parentElement;
    const group = node && map?.get(node);
    if (!group) return;
    const el = lineElement(group.mainLine);
    pressed = { el, origin: measureLine(el), id: event.pointerId };
    // A tap seeks; only a press that outlasts one starts to lift.
    liftTimer = window.setTimeout(() => {
      lifted = el;
      animateMini(el, { scale: 1.04 }, { duration: 0.4, ease: LIFT_EASE });
    }, 150);
  };

  const drop = (event?: PointerEvent) => {
    if (event && event.pointerId !== pressed?.id) return;
    clearTimeout(liftTimer);
    pressed = undefined;
    if (sharing || !lifted) return;
    animateMini(lifted, { scale: 1 }, { duration: 0.3, ease: LIFT_EASE });
    lifted = undefined;
  };

  // The line stays lifted under the layer and settles back as the layer leaves.
  watch(navigation.playerShareVisible, (visible) => {
    if (visible) return;
    sharing = false;
    drop();
    options.left();
  });

  // Right click on desktop; Android WebView fires `contextmenu` for a long press.
  // `lineIndex` rather than the start time: AMLL's optimiser advances every
  // line's start by up to 600 ms, so a time lookup lands on the line above. The
  // optimiser never adds or drops lines, so the index addresses our array too.
  const share = (event: LyricLineMouseEvent) => {
    if (event.lineIndex < 0) return;
    event.preventDefault();
    const el = lineElement(event.line);
    sharing = true;
    options.share(event.lineIndex, pressed?.el === el ? pressed.origin : measureLine(el));
  };

  return { press, drop, share, sharing: () => sharing };
}
