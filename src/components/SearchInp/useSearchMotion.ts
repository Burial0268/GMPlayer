import { nextTick, ref, watch, type Ref } from "vue";
import { animateMini } from "motion-v";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import { screenCornerRadius } from "@/utils/ui/screenCorner";

type Motion = ReturnType<typeof animateMini>;
type Ease = typeof layerMotion.search.ease;

// The visible list's sections and first rows, which cascade in after the field.
const CASCADE_ROWS = [
  ".suggest-tip",
  ".history-list",
  ".hot-list .list-title",
  ".hot-item",
  ".suggest-item",
]
  .map((row) => `:scope > .list ${row}`)
  .join(", ");
const CASCADE_LIMIT = 10;

const cascade = (rows: HTMLElement[], delay: number) => {
  const duration = motionDuration(layerMotion.search.enter);
  return rows.map((row, index) =>
    animateMini(
      row,
      { opacity: [0, 1], transform: ["translateY(-12px)", "translateY(0px)"] },
      {
        duration: duration * 0.75,
        delay: delay + index * motionDuration(layerMotion.search.stagger),
        ease: layerMotion.search.ease,
      },
    ),
  );
};

const FRAMES = 16;
const CORNER = 28; // on the way, where the screen's own radius is unknown

/** How far `open` has got between two points of it, 0–1. */
const stretch = (open: number, from: number, to: number) =>
  Math.min(1, Math.max(0, (open - from) / (to - from)));

/**
 * The phone's search layer unfolds from the top, like HyperOS's island: out of the Nav button into a
 * bar as wide as the screen, then down over the page, which blurs and dims behind it. Everything
 * follows from how far it is open (0–1), so a reversal or a gesture goes on from where it stands.
 */
export const useSearchMotion = (options: {
  root: Ref<HTMLElement | null>;
  /** Blurs and dims the page around the layer. */
  scrim: Ref<HTMLElement | null>;
  /** Holds the button the layer grows from. */
  anchor: Ref<HTMLElement | null>;
  isMobile: Ref<boolean>;
  active: Ref<boolean>;
  /** The layer is there to be seen, on its way out included. */
  presented: Ref<boolean>;
  /** Out of sight, but still in the history below another page. */
  isSuspended: () => boolean;
}) => {
  const { root, scrim, anchor, isMobile, active, presented, isSuspended } = options;
  const rendered = ref(false);
  /** Not at rest, so that there is something around the layer to be seen. */
  const moving = ref(false);
  let motions: Motion[] = [];
  /** Tells a run from the ones it replaced. */
  let generation = 0;
  let suspended = false;
  /** How far open the layer is, or a motion under way began and ends. */
  let way = { from: 0, to: 0 };

  const parts = () => {
    const layer = root.value;
    const all = (selector: string) => [...(layer?.querySelectorAll<HTMLElement>(selector) ?? [])];
    return {
      layer,
      content: all(":scope > .search-toolbar, :scope > .list"),
      rows: all(CASCADE_ROWS)
        .filter((row) => row.getClientRects().length)
        .slice(0, CASCADE_LIMIT),
    };
  };

  /** What the layer, its content and the scrim look like, by how far it is open. */
  const look = (layer: HTMLElement) => {
    const button = anchor.value?.querySelector(".search-trigger .input")?.getBoundingClientRect();
    if (!button) return;
    const { width, height } = layer.getBoundingClientRect();
    const corner = screenCornerRadius();
    return (open: number) => {
      const wide = 1 - (1 - stretch(open, 0, 0.3)) ** 2;
      const tall = stretch(open, 0.2, 1);
      const radius = corner || CORNER * Math.min(1, (1 - tall) * 8);
      // Right and bottom from the top left: the keyboard changes the height on the way.
      const right = button.right + (width - button.right) * wide;
      const bottom = button.bottom + (height - button.bottom) * tall;
      const sides = `calc(100% - ${right}px) calc(100% - ${bottom}px) ${button.left * (1 - wide)}px`;
      return {
        layer: {
          clipPath: `inset(${button.top * (1 - wide)}px ${sides} round ${radius}px)`,
          // At its smallest it gives way to the button. Never quite opaque: Chromium takes an opaque
          // box for covering its corners too, and left the scrim out there while the clip moved.
          opacity: stretch(open, 0, 0.12) * 0.999,
        },
        content: { opacity: stretch(open, 0.2, 0.6) },
        scrim: { opacity: stretch(open, 0, 0.6) },
      };
    };
  };

  const stop = () => {
    for (const motion of motions) motion.cancel();
    motions = [];
  };

  const finish = () => {
    generation++;
    stop();
    const { layer, content, rows } = parts();
    for (const element of [layer, scrim.value, ...content, ...rows]) {
      for (const name of ["opacity", "clip-path", "transform"]) element?.style.removeProperty(name);
    }
    moving.value = false;
    rendered.value = presented.value;
  };

  /** Cleans up once the last row has landed, not when the layer's own fade ends. */
  const settle = async (own: number) => {
    await Promise.allSettled(motions);
    if (own === generation) finish();
  };

  /** Where a motion under way, or a held gesture, has got to. */
  const standing = () => {
    const timing = root.value?.getAnimations()[0]?.effect?.getComputedTiming();
    return way.from + (way.to - way.from) * (timing?.progress ?? 1);
  };

  /** Moves the layer on from `from`. False where there is no button to grow from. */
  const run = (from: number, to: number, ease: Ease) => {
    const { layer, content } = parts();
    const at = layer && look(layer);
    if (!at) return false;
    way = { from, to };
    const frames = Array.from({ length: FRAMES + 1 }, (_, i) =>
      at(from + ((to - from) * i) / FRAMES),
    );
    const duration = motionDuration(to ? layerMotion.search.enter : layerMotion.search.exit);
    const opacity = frames.map((frame) => frame.content.opacity);
    motions = [
      animateMini(
        layer,
        {
          clipPath: frames.map((frame) => frame.layer.clipPath),
          opacity: frames.map((frame) => frame.layer.opacity),
        },
        { duration, ease },
      ),
      ...content.map((element) => animateMini(element, { opacity }, { duration, ease })),
    ];
    if (scrim.value)
      motions.push(
        animateMini(
          scrim.value,
          { opacity: frames.map((frame) => frame.scrim.opacity) },
          { duration, ease },
        ),
      );
    return true;
  };

  watch(
    presented,
    async (show) => {
      const own = ++generation;
      // A reversal, or the exit a gesture began, starts from there.
      const from = moving.value ? standing() : Number(!show);
      stop();
      const resume = suspended && show;
      suspended = !show && isSuspended();
      if (show) rendered.value = true;
      if (!isMobile.value || resume || suspended) {
        finish();
        rendered.value = show;
        return;
      }
      moving.value = true;
      await nextTick();
      if (own !== generation) return;
      const { search } = layerMotion;
      if (!run(from, Number(show), show ? search.ease : search.exitEase)) return finish();
      // The rows come down with the lower edge.
      if (show && !from)
        motions.push(...cascade(parts().rows, motionDuration(search.enter) * 0.25));
      await settle(own);
    },
    { immediate: true },
  );

  // Part of the exit; the rest of it then starts from there (`standing`).
  useBackPreview(() => {
    if (!isMobile.value || !active.value || !rendered.value) return;
    finish();
    const { layer, content } = parts();
    const at = layer && look(layer);
    if (!at) return;
    moving.value = true;
    way = { from: 1, to: 1 };
    return {
      move: (progress) => {
        const open = 1 - progress * BACK_PREVIEW_DEPTH;
        way = { from: open, to: open };
        const frame = at(open);
        Object.assign(layer.style, frame.layer);
        for (const element of content) Object.assign(element.style, frame.content);
        if (scrim.value) Object.assign(scrim.value.style, frame.scrim);
      },
      cancel: () => {
        if (!active.value) return;
        const own = ++generation;
        if (run(way.to, 1, layerMotion.search.ease)) void settle(own);
        else finish();
      },
    };
  });

  // The soft keyboard changes height without invalidating the search anchor.
  useMotionInterruption(finish, { viewport: "width" });

  /** Rows that land while the layer is up cascade in like the rest instead of replacing the placeholder. */
  const cascadeIn = async (selector: string) => {
    if (!isMobile.value || !presented.value) return;
    await nextTick();
    cascade(
      parts().rows.filter((row) => row.closest(selector)),
      0,
    );
  };

  return { rendered, moving, finish, cascadeIn };
};
