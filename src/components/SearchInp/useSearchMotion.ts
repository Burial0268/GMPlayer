import { nextTick, ref, watch, type Ref } from "vue";
import { animateMini } from "motion-v";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";

type Motion = ReturnType<typeof animateMini>;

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
      { opacity: [0, 1], transform: ["translateY(12px)", "translateY(0px)"] },
      {
        duration: duration * 0.75,
        delay: delay + index * motionDuration(layerMotion.search.stagger),
        ease: layerMotion.search.ease,
      },
    ),
  );
};

/**
 * The phone's search layer: it fades over the page while its field grows out of the Nav button, like a
 * native search bar. Clipping the whole layer instead wiped a hard edge across the page and, on
 * close, collapsed onto the layer's own white field rather than the button it came from.
 */
export const useSearchMotion = (options: {
  root: Ref<HTMLElement | null>;
  /** Holds the button the field grows from. */
  anchor: Ref<HTMLElement | null>;
  isMobile: Ref<boolean>;
  active: Ref<boolean>;
  /** The layer is there to be seen, on its way out included. */
  presented: Ref<boolean>;
  /** Out of sight, but still in the history below another page. */
  isSuspended: () => boolean;
}) => {
  const { root, anchor, isMobile, active, presented, isSuspended } = options;
  const rendered = ref(false);
  let motions: Motion[] = [];
  /** Tells a run from the ones it replaced. */
  let generation = 0;
  let suspended = false;
  /** The layer rests part-way out, held there by a system back gesture. */
  let held = false;

  const parts = () => {
    const layer = root.value;
    const all = (selector: string) => [...(layer?.querySelectorAll<HTMLElement>(selector) ?? [])];
    return {
      layer,
      field: layer?.querySelector<HTMLElement>(".search-toolbar .input"),
      rest: all(":scope > .search-toolbar .search-cancel-slot, :scope > .list"),
      rows: all(CASCADE_ROWS)
        .filter((row) => row.getClientRects().length)
        .slice(0, CASCADE_LIMIT),
    };
  };

  /** The field's clip, `closing` of the way (0–1) from full width to the Nav button it grew from. */
  const fieldClip = (field: HTMLElement, closing: number) => {
    const button = anchor.value?.querySelector(".search-trigger")?.getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const edges = button
      ? [
          button.top - box.top,
          box.right - button.right,
          box.bottom - button.bottom,
          button.left - box.left,
        ]
      : [0, 0, 0, box.width];
    const inset = edges.map((edge) => `${Math.max(0, edge) * closing}px`);
    return `inset(${inset.join(" ")} round 999px)`;
  };

  const stop = () => {
    for (const motion of motions) motion.cancel();
    motions = [];
    held = false;
  };

  const finish = () => {
    generation++;
    stop();
    const { layer, field, rest, rows } = parts();
    for (const element of [layer, field, ...rest, ...rows]) {
      for (const name of ["opacity", "clip-path", "transform"]) element?.style.removeProperty(name);
    }
    rendered.value = presented.value;
  };

  /** Cleans up once the last row has landed, not when the layer's own fade ends. */
  const settle = async (own: number) => {
    await Promise.allSettled(motions);
    if (own === generation) finish();
  };

  /** Where a motion under way, or a held gesture, has got to. */
  const standing = () => {
    const { layer, field } = parts();
    if (!(motions.length || held) || !layer) return undefined;
    return {
      opacity: Number(getComputedStyle(layer).opacity),
      clip: field && getComputedStyle(field).clipPath,
    };
  };

  watch(
    presented,
    async (show) => {
      const own = ++generation;
      // A reversal starts from there.
      const from = standing();
      stop();
      const resume = suspended && show;
      suspended = !show && isSuspended();
      if (show) rendered.value = true;
      if (!isMobile.value || resume || suspended) {
        finish();
        rendered.value = show;
        return;
      }
      await nextTick();
      const { layer, field, rest, rows } = parts();
      if (own !== generation || !layer || !field) return;
      const { search } = layerMotion;
      const duration = motionDuration(show ? search.enter : search.exit);
      const timing = { duration, ease: show ? search.ease : search.exitEase };
      const shut = fieldClip(field, 1);
      const full = fieldClip(field, 0);
      const opacity = [from?.opacity ?? (show ? 0 : 1), show ? 1 : 0];
      const clipPath = [from?.clip ?? (show ? shut : full), show ? full : shut];
      motions = [animateMini(layer, { opacity }, timing), animateMini(field, { clipPath }, timing)];
      // Content follows the field instead of racing it: the panel fades in behind it, then its
      // rows cascade, so the eye lands on the field first and reads down from there.
      if (show) {
        const fade = { duration: duration * 0.5, delay: duration * 0.15 };
        motions.push(
          ...rest.map((element) => animateMini(element, { opacity: [0, 1] }, fade)),
          ...cascade(rows, duration * 0.2),
        );
      }
      await settle(own);
    },
    { immediate: true },
  );

  // The exit's own two motions, part of the way; the exit then starts from there (`standing`).
  useBackPreview(() => {
    if (!isMobile.value || !active.value || !rendered.value) return;
    finish();
    const { layer, field } = parts();
    if (!layer || !field) return;
    held = true;
    let closing = 0;
    return {
      move: (progress) => {
        closing = progress * BACK_PREVIEW_DEPTH;
        layer.style.opacity = String(1 - closing);
        field.style.clipPath = fieldClip(field, closing);
      },
      cancel: () => {
        if (!active.value) return;
        const own = ++generation;
        const timing = {
          duration: motionDuration(layerMotion.search.exit),
          ease: layerMotion.search.ease,
        };
        motions = [
          animateMini(layer, { opacity: [1 - closing, 1] }, timing),
          animateMini(
            field,
            { clipPath: [fieldClip(field, closing), fieldClip(field, 0)] },
            timing,
          ),
        ];
        void settle(own);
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

  return { rendered, finish, cascadeIn };
};
