import { onBeforeUnmount } from "vue";
import { createPoses, type Poses } from "@/utils/ui/poses";
import { clamp, rangeProgress } from "./motionMath";

/**
 * Where the phone player is:
 * - `open`: 0 in the mini bar, 1 filling the screen;
 * - `compact`: 0 on the cover, 1 under layer 2's header. It carries the artwork and texts between
 *   the two slots; the cover's info fades out over its first half and the header in over its second;
 * - `peer`: 0 lyrics, 1 queue, which crossfade while `compact` stays at 1.
 *
 * Everything that moves is a function of the three (`track`), so any of them can be taken by a
 * finger while another is still on its way, and nothing is left where an interrupted gesture put it.
 */
export type PlayerAxis = "open" | "compact" | "peer";
export type PlayerMotion = Poses<PlayerAxis>;
export type PlayerPlace = Readonly<Record<PlayerAxis, number>>;

export function usePlayerMotion(): PlayerMotion {
  const motion = createPoses<PlayerAxis>({ open: 0, compact: 0, peer: 0 });
  onBeforeUnmount(motion.end);
  return motion;
}

// What can be on screen while the sheet is still low (the handle on its top edge, and in layer 2 the
// title row, the lyrics and the queue) sits exactly where the mini bar is carried, so it waits for
// the bar to be nearly gone (useMiniBar) and two sets of text never share a spot; the handle goes
// first. Layer 1's info and controls start below the screen edge and need no window.
export const handleReveal = ({ open }: PlayerPlace) => rangeProgress(open, 0.25, 0.45);
export const contentReveal = ({ open }: PlayerPlace) => rangeProgress(open, 0.3, 0.55);

export const coverShare = ({ compact }: PlayerPlace) => clamp(1 - 2 * compact);
export const headerShare = ({ compact }: PlayerPlace) => clamp(2 * compact - 1);
/** Of layer 2's two pages, how much of each there is. */
export const lyricsShare = ({ peer }: PlayerPlace) => clamp(1 - 2 * peer);
export const queueShare = ({ peer }: PlayerPlace) => clamp(2 * peer - 1);
