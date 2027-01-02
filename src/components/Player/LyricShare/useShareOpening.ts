import { computed, nextTick, onBeforeUnmount, ref, type ComputedRef, type Ref } from "vue";
import { animateMini } from "motion-v";
import type { NVirtualList } from "naive-ui";
import type { LyricShareOrigin } from "@/composables/useLyricShare";
import { settingStore } from "@/store";
import { CARD_METRICS } from "@/utils/lyrics/shareCard";
import { motionDuration } from "@/utils/navigation/motion";
import type { ShareContext } from "./useShareContext";

// LyricPlayer's lift: scale and ease.
const LIFT = 1.04;
const LIFT_EASE = [0.32, 0.72, 0, 1] as const;
const FLIGHT = 0.5;
// The mobile card's opacity for a selected line.
const CARD_SELECTED = 0.8;
// Settling takes about a second at most; it is done once it has held for a few frames.
const SETTLE_FRAMES = 60;
const SETTLED_FRAMES = 3;

type ElementRef = Readonly<Ref<HTMLElement | null>>;

interface ShareOpeningOptions {
  list: ElementRef;
  scroller: Readonly<Ref<InstanceType<typeof NVirtualList> | null>>;
  /** The phone's card. */
  column: ElementRef;
  /** The pressed line as AMLL drew it, and as the card does: they fly together. */
  ghost: ElementRef;
  twin: ElementRef;
  /** The least a row can be high. */
  rowFloor: ComputedRef<number>;
  cardUnit: Ref<number>;
}

/**
 * How the pressed line gets its place in the list.
 *
 * Desktop: the pressed line opens selected and placed exactly where it was pressed, so the layer
 * takes it over without it moving. Phone: it is placed a third of the way down the card, and flies
 * there from where it was pressed. AMLL puts a line anywhere (centred at the end of a song, say),
 * where a list would run out of content, so the list gets the room above and below that this
 * takes. Sized from the estimate before the first scroll: vueuc picks its window from the last
 * scroll it saw, so padding changed after a scroll renders the wrong rows. One line of slack
 * covers the estimate, which near either end spans few lines.
 */
export function useShareOpening(ctx: ShareContext, options: ShareOpeningOptions) {
  const { list, scroller, column, ghost, twin, rowFloor, cardUnit } = options;
  const { visible, isMobile, request, rows, originIndex } = ctx;
  const setting = settingStore();
  const lineEls = new Map<number, HTMLElement>();
  let userScrolled = false;

  const pad = ref<[number, number]>([0, 0]);
  // The pressed line stays hidden until it sits where it was pressed: AMLL's own,
  // still on screen under the layer, covers it meanwhile.
  const aligning = ref(false);
  // Phone only: lifted where it was pressed, flying into the card, landed.
  const phase = ref<"lift" | "fly" | "landing" | "done">("done");
  const flying = computed(() => phase.value === "lift" || phase.value === "fly");
  let settleRaf = 0;
  let flyAnimations: Array<{ stop?: () => void }> = [];

  function stopPendingMotion() {
    if (settleRaf) {
      cancelAnimationFrame(settleRaf);
      settleRaf = 0;
    }
    if (flyAnimations.length) {
      for (const anim of flyAnimations) anim.stop?.();
      flyAnimations = [];
    }
  }

  /** Room above and below the pressed line, so it can sit `target` px into the list. */
  function padFor(target: number) {
    const size = rowFloor.value;
    const above = originIndex.value * size;
    const below = (rows.value.length - originIndex.value) * size;
    pad.value = [
      Math.max(0, target - above + size),
      Math.max(0, list.value!.clientHeight - target - below + size),
    ];
  }

  // A resize settled on desktop: back to where AMLL now has the pressed line.
  function realign(origin: LyricShareOrigin) {
    if (!visible.value || isMobile.value || userScrolled || !list.value) return;
    const listTop = list.value.getBoundingClientRect().top;
    const target = origin.rect.top - listTop;
    padFor(target);
    void nextTick(() => {
      if (!visible.value || isMobile.value || userScrolled) return;
      stopPendingMotion();
      settle(listTop + target, 20);
    });
  }

  // Set before the layer's first render: rendered as "done" first, the measuring
  // below resolves the card visible and its opacity transition then fades it out.
  // The placing waits for that render, which lays the list out.
  ctx.onOpen(async () => {
    stopPendingMotion();
    userScrolled = false;
    aligning.value = true;
    phase.value = isMobile.value ? "lift" : "done";
    await nextTick();
    if (!visible.value || !request.value || !list.value) return;
    cardUnit.value = list.value.clientWidth / CARD_METRICS.width;
    const listTop = list.value.getBoundingClientRect().top;
    const target = isMobile.value
      ? list.value.clientHeight / 3
      : request.value.origin.rect.top - listTop;
    padFor(target);
    await nextTick();
    if (!visible.value) return;
    scroller.value?.scrollTo({ index: originIndex.value });
    settle(listTop + target, SETTLE_FRAMES);
  });
  ctx.onHide(() => {
    stopPendingMotion();
    aligning.value = false;
  });
  ctx.onLeave(() => {
    stopPendingMotion();
    aligning.value = false;
    userScrolled = false;
    phase.value = "done";
    lineEls.clear();
  });
  onBeforeUnmount(() => {
    stopPendingMotion();
    lineEls.clear();
  });

  // vueuc renders a new window on the scroll event and measures its rows a frame
  // later, which moves them; a long jump keeps measuring for a while. Re-aim each
  // frame until the line has held still for a few, within a bound.
  function settle(aim: number, left: number, still = 0) {
    settleRaf = requestAnimationFrame(() => {
      settleRaf = 0;
      const container = scroller.value?.getScrollContainer();
      if (!visible.value || !request.value || !container) {
        aligning.value = false;
        phase.value = "done";
        return;
      }
      const anchor = lineEls.get(originIndex.value);
      let moved = true;
      if (!anchor) scroller.value?.scrollTo({ index: originIndex.value });
      else {
        // Still lifted while it settles: aim the resting box, which shares the lifted one's centre.
        const box = anchor.getBoundingClientRect();
        const top = box.top + (box.height - anchor.offsetHeight) / 2;
        const delta = top - aim;
        moved = Math.abs(delta) > 0.5;
        if (moved) scroller.value?.scrollTo({ top: container.scrollTop + delta });
      }
      const held = moved ? 0 : still + 1;
      if (held < SETTLED_FRAMES && left > 1) settle(aim, left - 1, held);
      else {
        aligning.value = false;
        if (phase.value === "lift") fly();
      }
    });
  }

  // The ghost starts as AMLL left the line, lifted about AMLL's transform origin
  // (expressed from its top-left corner, which the flight scales about), and ends
  // on the card's line at the card's type size; the two cross-fade on landing.
  const lift = computed(() => {
    const rect = request.value?.origin.rect;
    if (!rect) return [0, 0];
    const pivotX = setting.lyricsPosition === "center" ? rect.width / 2 : 0;
    return [pivotX * (1 - LIFT), (rect.height / 2) * (1 - LIFT)];
  });
  const liftTransform = computed(
    () => `translate(${lift.value[0]}px, ${lift.value[1]}px) scale(${LIFT})`,
  );

  function fly() {
    const el = ghost.value;
    const card = twin.value;
    const anchor = lineEls.get(originIndex.value);
    const origin = request.value?.origin;
    if (!el || !card || !anchor || !column.value || !origin) {
      phase.value = "done";
      return;
    }
    // Measured before the card starts growing in: these are its resting places.
    const [padTop, , , padLeft] = origin.padding.split(" ").map(Number.parseFloat);
    const style = getComputedStyle(anchor);
    const box = anchor.getBoundingClientRect();
    const cardLeft = Number.parseFloat(style.paddingLeft);
    const cardTop = Number.parseFloat(style.paddingTop);
    const scale = Number.parseFloat(style.fontSize) / origin.fontSize;
    const x = box.left + cardLeft - origin.rect.left - padLeft * scale;
    const y = box.top + cardTop - origin.rect.top - padTop * scale;
    // The twin rests on the card's line and starts on the lifted ghost, text start on text start.
    const twinScale = LIFT / scale;
    const twinX =
      origin.rect.left + lift.value[0] + LIFT * padLeft - twinScale * cardLeft - box.left;
    const twinY = origin.rect.top + lift.value[1] + LIFT * padTop - twinScale * cardTop - box.top;
    card.style.left = `${box.left}px`;
    card.style.top = `${box.top}px`;
    card.style.width = `${anchor.offsetWidth}px`;

    const duration = motionDuration(FLIGHT);
    const path = { duration, ease: LIFT_EASE };
    // While the line is still moving fast, so neither shape is seen standing still.
    const swap = { duration: duration * 0.4, delay: duration * 0.1 };
    phase.value = "fly";
    const animations = [
      animateMini(
        el,
        { transform: [liftTransform.value, `translate(${x}px, ${y}px) scale(${scale})`] },
        path,
      ),
      animateMini(el, { opacity: [1, 0] }, swap),
      animateMini(
        card,
        { transform: [`translate(${twinX}px, ${twinY}px) scale(${twinScale})`, "none"] },
        path,
      ),
      animateMini(card, { opacity: [0, CARD_SELECTED] }, swap),
      animateMini(
        column.value,
        { opacity: [0, 1], transform: ["translateY(24px) scale(0.92)", "none"] },
        path,
      ),
    ];
    flyAnimations = animations;
    void Promise.all(animations).then(async () => {
      if (flyAnimations === animations) flyAnimations = [];
      if (!visible.value || phase.value !== "fly") return;
      // The card's line takes over unfaded as the twin it matches leaves. Not a
      // frame later: this runs as animations update, before that frame's rAF
      // callbacks, so "landing" would never be styled and the line would fade in.
      phase.value = "landing";
      await nextTick();
      const line = lineEls.get(originIndex.value);
      if (line) void getComputedStyle(line).opacity;
      if (phase.value === "landing") phase.value = "done";
    });
  }

  // It opened where it was pressed, which may sit inside the top/bottom fade or under chrome.
  function revealOrigin() {
    if (!visible.value || userScrolled) return;
    const anchor = lineEls.get(originIndex.value)?.getBoundingClientRect();
    const view = list.value?.getBoundingClientRect();
    if (!anchor || !view) return;
    const edgeMargin = isMobile.value ? 0 : Math.min(view.height * 0.1, 68);
    const topBound = view.top + edgeMargin;
    const bottomBound = view.bottom - edgeMargin;
    const offset = Math.max(0, anchor.bottom - bottomBound) || Math.min(0, anchor.top - topBound);
    const scrolled = scroller.value?.getScrollContainer()?.scrollTop ?? 0;
    if (offset) scroller.value?.scrollTo({ top: scrolled + offset, behavior: "smooth" });
  }

  return {
    pad,
    aligning,
    phase,
    flying,
    liftTransform,
    setLineEl(key: number, el: unknown) {
      if (el instanceof HTMLElement) lineEls.set(key, el);
      else lineEls.delete(key);
    },
    /** The reader scrolled: the list is theirs, and is not put back any more. */
    noteScroll: () => {
      userScrolled = true;
    },
    revealOrigin,
    realign,
  };
}
