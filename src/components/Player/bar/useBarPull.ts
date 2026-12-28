import { musicStore } from "@/store";
import { useVerticalDrag } from "@/composables/useVerticalDrag";
import type { DragFollower } from "@/utils/ui/verticalDrag";
import type { BigPlayerHost } from "../useBigPlayer";
import type { useBarSwipe } from "./useBarSwipe";

/** A finger on the bar pulls the big player up, or goes across it (`useBarSwipe`). */
export const useBarPull = (
  bigPlayer: BigPlayerHost,
  startAcross: ReturnType<typeof useBarSwipe>["start"],
) => {
  const music = musicStore();
  /** The browser still sends a click after a drag, to whatever is under the finger. */
  let ignoreClick = false;
  const withoutClick = (follower: DragFollower | undefined): DragFollower | undefined => {
    if (!follower) return;
    ignoreClick = true;
    const allowClickSoon = () => window.setTimeout(() => (ignoreClick = false), 240);
    return {
      move: follower.move,
      end: () => {
        follower.end();
        allowClickSoon();
      },
      cancel: () => {
        follower.cancel();
        allowClickSoon();
      },
    };
  };

  const pullable = () => !music.showBigPlayer && music.getPlaylists[0] && music.showPlayBar;
  const listeners = useVerticalDrag(
    ({ down }) => {
      const player = bigPlayer.instance.value;
      if (!down && player && pullable()) return withoutClick(player.pullFromBar());
    },
    { startAcross: (touch) => withoutClick(startAcross(touch)) },
  ).listen("bar");

  return {
    listeners: {
      ...listeners,
      onClickCapture: (event: MouseEvent) => {
        if (ignoreClick) event.stopPropagation();
        ignoreClick = false;
      },
      onTouchstartPassive: (event: TouchEvent) => {
        // With its code already here, it is there before the first move.
        if (pullable() && !bigPlayer.instance.value) void bigPlayer.create();
        listeners.onTouchstartPassive(event);
      },
    },
  };
};
