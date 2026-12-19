import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { settingStore } from "@/store";
import { measureLiveLyricOrigin, type LyricShareOrigin } from "@/composables/useLyricShare";
import type { ShareContext } from "./useShareContext";

/** Where the share layer's column sits, and the type it shows lines in. */
export interface ShareMetrics {
  stageWidth: number;
  columnLeft: number;
  columnWidth: number;
  fontSize: number;
  padding: string;
  originTop: number;
}

function sameOrigin(a: LyricShareOrigin | null, b: LyricShareOrigin): boolean {
  if (!a) return false;
  return (
    Math.abs(a.rect.left - b.rect.left) <= 0.5 &&
    Math.abs(a.rect.top - b.rect.top) <= 0.5 &&
    Math.abs(a.rect.width - b.rect.width) <= 0.5 &&
    Math.abs(a.fontSize - b.fontSize) <= 0.1 &&
    a.padding === b.padding
  );
}

/**
 * Desktop geometry: tracks AMLL's live column via `measureLiveLyricOrigin` across window resizes
 * and breakpoint flips, so the share column stays aligned with the lyrics under it when closing.
 */
export function useShareGeometry(
  ctx: ShareContext,
  options: {
    /** A settled remeasure on desktop: put the pressed line back where AMLL now has it. */
    realign: (origin: LyricShareOrigin) => void;
  },
) {
  const { visible, isMobile, request } = ctx;
  const setting = settingStore();
  const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
  const openedViewport = ref({ w: window.innerWidth, h: window.innerHeight });
  const openedOnMobile = ref(isMobile.value);
  const liveOrigin = shallowRef<LyricShareOrigin | null>(null);
  let remeasureRaf = 0;
  let remeasureTimers: number[] = [];

  function stopRemeasure() {
    if (remeasureRaf) {
      cancelAnimationFrame(remeasureRaf);
      remeasureRaf = 0;
    }
    if (remeasureTimers.length) {
      for (const id of remeasureTimers) window.clearTimeout(id);
      remeasureTimers = [];
    }
  }

  function syncLiveOrigin(realign: boolean) {
    if (!visible.value || !request.value) return;
    const measured = measureLiveLyricOrigin(request.value.lineIndex);
    if (!measured) return;
    if (!sameOrigin(liveOrigin.value, measured)) liveOrigin.value = measured;
    if (realign && !isMobile.value) options.realign(measured);
  }

  function scheduleRemeasure() {
    stopRemeasure();
    if (!visible.value || !request.value) return;
    // Immediate rAF tracks AMLL smoothly during drag; settle passes catch AMLL's ResizeObserver
    // and spring physics after dragging stops so closing lines up both horizontally and vertically.
    remeasureRaf = requestAnimationFrame(() => {
      remeasureRaf = 0;
      syncLiveOrigin(false);
    });
    remeasureTimers = [
      window.setTimeout(() => syncLiveOrigin(true), 180),
      window.setTimeout(() => syncLiveOrigin(true), 400),
    ];
  }

  const onViewportResize = () => {
    viewport.value = { w: window.innerWidth, h: window.innerHeight };
    if (visible.value) scheduleRemeasure();
  };
  window.addEventListener("resize", onViewportResize);
  onScopeDispose(() => {
    window.removeEventListener("resize", onViewportResize);
    stopRemeasure();
  });

  watch([isMobile, () => setting.playerStyle, () => setting.lyricsPosition], () => {
    if (visible.value) scheduleRemeasure();
  });

  const metrics = computed<ShareMetrics>(() => {
    const live = liveOrigin.value;
    if (live && !isMobile.value) {
      return {
        stageWidth: live.rect.left,
        columnLeft: live.rect.left,
        columnWidth: live.rect.width,
        fontSize: live.fontSize,
        padding: live.padding,
        originTop: live.rect.top,
      };
    }
    const origin = request.value?.origin;
    const vw = viewport.value.w;
    const vh = viewport.value.h;
    const openW = openedViewport.value.w || vw || 1;
    const openH = openedViewport.value.h || vh || 1;
    if (!origin) {
      return {
        stageWidth: 0,
        columnLeft: 0,
        columnWidth: 0,
        fontSize: 24,
        padding: "0px",
        originTop: 0,
      };
    }
    const sx = vw / openW;
    const sy = vh / openH;
    const rawLeft = origin.rect.left * sx;
    const rawWidth = origin.rect.width * sx;

    if (isMobile.value) {
      return {
        stageWidth: rawLeft,
        columnLeft: rawLeft,
        columnWidth: rawWidth,
        fontSize: origin.fontSize,
        padding: origin.padding,
        originTop: origin.rect.top * sy,
      };
    }

    const resized = openedOnMobile.value || Math.abs(vw - openW) > 1;
    if (!resized) {
      return {
        stageWidth: rawLeft,
        columnLeft: rawLeft,
        columnWidth: rawWidth,
        fontSize: origin.fontSize,
        padding: origin.padding,
        originTop: origin.rect.top,
      };
    }

    // Fallback only when no live LyricPlayer is mounted (e.g. isolated harness): keep AMLL's
    // proportional column ratio instead of clamping it away from the player layout.
    const columnLeft = openedOnMobile.value ? vw * 0.4 : rawLeft;
    const rightMargin = openedOnMobile.value
      ? Math.max(16, Math.min(40, vw * 0.03))
      : Math.max(16, Math.min(48, vw - (origin.rect.left + origin.rect.width) * sx));
    const columnWidth = Math.max(260, vw - columnLeft - rightMargin);
    const widthScale = origin.rect.width > 0 ? columnWidth / origin.rect.width : 1;
    const fontScale = openedOnMobile.value ? 1 : Math.max(0.72, Math.min(1.15, widthScale));

    return {
      stageWidth: columnLeft,
      columnLeft,
      columnWidth,
      fontSize: origin.fontSize * fontScale,
      padding: origin.padding,
      originTop: origin.rect.top * sy,
    };
  });

  // Opening scales from the viewport as it is now. The live column holds through the fade out,
  // so the lines leave from where AMLL has them.
  ctx.onOpen(() => {
    stopRemeasure();
    liveOrigin.value = null;
    openedViewport.value = { w: window.innerWidth, h: window.innerHeight };
    openedOnMobile.value = isMobile.value;
  });
  ctx.onHide(stopRemeasure);
  ctx.onLeave(() => {
    stopRemeasure();
    liveOrigin.value = null;
  });

  return { metrics, liveOrigin };
}
