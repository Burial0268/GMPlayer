import { nextTick, watch, type Ref } from "vue";
import { animateMini } from "motion-v";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { HEADER, type QueueGroup } from "./queueGroups";

// Moved one by one: a transform on the row isolates its text (QueueRow).
const BOXES = ".queue-row-body > *";
const SWITCH = { duration: 0.38, ease: [0.25, 1, 0.5, 1] as [number, number, number, number] };

type Plan = {
  songId: string;
  /** Viewport top of the first row after the new song, i.e. where the remaining list starts. */
  restTop: number;
  leaving: { el: HTMLElement; top: number; left: number; width: number; opacity: number }[];
};

/**
 * When the new song was on screen in the list, the list moves as one: the rows it skipped (and the
 * song itself, now playing) fade out sliding up, and the rows after it glide up into "Playing
 * Next" from where they were. Without this the groups re-sorted in one frame and the parent's smooth
 * scroll followed, which read as the list scrolling first and the song changing after. Read before
 * the DOM patches (`flush: "pre"`), played after it.
 */
export function useQueueSongChange(
  scroller: Ref<HTMLElement | null>,
  queue: {
    /** Position of the playing song. */
    playing: Ref<number>;
    playingId: () => number | undefined;
    groups: Ref<QueueGroup[]>;
    /** Nobody is looking at the list, or a finger is moving a row of it. */
    idle: () => boolean;
    scrollToCurrent: () => void;
  },
) {
  let switching = false;

  const plan = (from: number, to: number): Plan | null => {
    const list = scroller.value;
    if (!list || to <= from || queue.idle() || prefersReducedMotion()) return null;
    const box = list.getBoundingClientRect();
    const seen = [...list.querySelectorAll<HTMLElement>(".queue-row[data-index]")]
      .map((el) => ({ el, index: Number(el.dataset.index), rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.bottom > box.top && rect.top < box.bottom);
    const target = seen.find(({ index }) => index === to);
    if (!target) return null;
    return {
      // From the row as it was rendered (`data-key` is "id#n"), not from the store: if the queue was
      // replaced, that already holds the new list, and the check in `play` would check nothing.
      songId: target.el.dataset.key?.split("#")[0] ?? "",
      restTop: target.rect.bottom,
      leaving: seen
        .filter(({ index }) => index > from && index <= to)
        .map(({ el, rect }) => ({
          el,
          top: rect.top,
          left: rect.left,
          width: rect.width,
          // The edge fade included. Not to be read from the copy, which has none: its scroll timeline
          // has yet to run, and without `viewTimelines` the variable has come off the row.
          opacity: Number(getComputedStyle(el.querySelector(BOXES)!).opacity),
        })),
    };
  };

  // The skipped rows have already left the DOM (Vue re-sorted the groups), so copies of them play
  // the exit where they stood.
  const ghostsOf = (leaving: Plan["leaving"], list: HTMLElement, box: DOMRect) =>
    leaving.map(({ el, top, left, width }) => {
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("id");
      Object.assign(ghost.style, {
        position: "absolute",
        top: `${top - box.top + list.scrollTop}px`,
        left: `${left - box.left}px`,
        width: `${width}px`,
        pointerEvents: "none",
      });
      list.appendChild(ghost);
      return ghost;
    });

  const play = async ({ songId, restTop, leaving }: Plan) => {
    const list = scroller.value;
    // A replaced list moves the cursor too; only animate the song that was actually on screen.
    if (!list || String(queue.playingId()) !== songId) return;
    queue.scrollToCurrent();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = list.getBoundingClientRect();
    const anchor = queue.groups.value.findIndex((group) => group.anchor);
    if (anchor < 0) return;
    // Where the remaining list starts now. "Playing Next" keeps its title at the top, so its rows
    // start under it; with nothing left after the song, "from the top" (title included) moves up.
    const keepsTitle = queue.groups.value[anchor].key === "next";
    const shift = restTop - box.top - (keepsTitle ? HEADER : 0);
    const titles = [...list.querySelectorAll<HTMLElement>(".queue-section")];
    const moving = [
      ...list.querySelectorAll<HTMLElement>(BOXES),
      ...titles.filter((_, index) => !keepsTitle || index !== anchor),
    ];
    const ghosts = ghostsOf(leaving, list, box);
    // WAAPI, so the boxes' own CSS transform transition never sees a change. Ending on `none`: the
    // final keyframe is committed inline, and a leftover transform would shut out the stylesheet's.
    const arrive = { transform: [`translateY(${shift}px)`, "none"] };
    const leave = (ghost: HTMLElement, opacity: number) =>
      [...ghost.querySelectorAll<HTMLElement>(BOXES)].map((el) =>
        animateMini(
          el,
          { transform: ["none", `translateY(${-shift}px)`], opacity: [opacity, 0] },
          SWITCH,
        ),
      );
    await Promise.all([
      ...moving.map((el) => animateMini(el, arrive, SWITCH)),
      ...ghosts.flatMap((ghost, index) => leave(ghost, leaving[index].opacity)),
    ]);
    ghosts.forEach((ghost) => ghost.remove());
    moving.forEach((el) => el.style.removeProperty("transform"));
  };

  watch(
    queue.playing,
    async (to, from) => {
      const change = plan(from, to);
      if (!change) return;
      switching = true;
      // The first tick renders the new groups; scrolling then moves the window, which the second
      // renders.
      await nextTick();
      queue.scrollToCurrent();
      await nextTick();
      await play(change).finally(() => (switching = false));
    },
    { flush: "pre" },
  );

  /** The list is moving to its place already: nothing else should scroll it there. */
  return { switching: () => switching };
}
