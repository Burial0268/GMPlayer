import { nextTick, onBeforeUnmount, ref, type Ref } from "vue";
import { musicStore } from "@/store";
import { createPoses } from "@/utils/ui/poses";
import type { DragFollower } from "@/utils/ui/verticalDrag";

/** Over this many pixels the song's texts have faded out; `x` counts in it. */
const REACH = 96;
/** Let go where its speed would take it past this, the song changes. */
const FAR = 0.5;
/** For how long its speed counts, in seconds. */
const CARRY = 0.12;
/** What is left of the way out is over by then. */
const LEAVE_MS = 120;
/** How much of the finger's way is followed where there is no song to go to. */
const STIFF = 0.25;

/**
 * A finger going across the bar's cover or texts changes the song: to the left the next, to the right
 * the previous. The texts go with the finger, and the new song's come in from the other side.
 */
export const useBarSwipe = (track: Ref<HTMLElement | null>, texts: Ref<HTMLElement | null>) => {
  const music = musicStore();
  const motion = createPoses({ x: 0 });
  // Its lines and not the box, which cuts them off at the cover.
  motion.track(
    () => (texts.value ? (Array.from(texts.value.children) as HTMLElement[]) : []),
    ({ x }) => (x ? { translate: `${x * REACH}px`, opacity: Math.max(0, 1 - Math.abs(x)) } : {}),
  );
  onBeforeUnmount(motion.end);

  /** The song is being changed by a swipe: its title is swapped unseen, without a fade of its own. */
  const swapping = ref(false);
  let leaving = false;

  const rest = () => motion.settle({ x: 0 }, () => (swapping.value = false));
  const change = (side: number) => {
    swapping.value = true;
    leaving = true;
    motion.settle({ x: side });
    setTimeout(async () => {
      music.setPlaySongIndex(side < 0 ? "next" : "prev");
      await nextTick();
      leaving = false;
      motion.jump({ x: -side });
      rest();
    }, LEAVE_MS);
  };

  const start = ({ target }: { target: Element | null }): DragFollower | undefined => {
    if (leaving || !target || !track.value?.contains(target)) return;
    // Personal FM only goes forward.
    const allowed = (x: number) =>
      x < 0 ? !music.nextTrackBlocked : !music.getPersonalFmMode && !music.isMultiRoom;
    motion.hold("x");
    const from = motion.get("x");
    return {
      move: (distance) => {
        const x = from + distance / REACH;
        motion.set("x", allowed(x) ? x : x * STIFF);
      },
      end: () => {
        const x = motion.get("x");
        const lands = x + motion.velocity("x") * CARRY;
        const side = Math.sign(x);
        if (lands * side > FAR && allowed(x)) change(side);
        else rest();
      },
      cancel: rest,
    };
  };

  return { start, swapping };
};
