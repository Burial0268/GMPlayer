import { musicStore } from "@/store";
import { useVerticalDrag } from "@/composables/useVerticalDrag";
import type { BigPlayerHost } from "../useBigPlayer";

/** A finger on the bar pulls the big player up; a click opens it. */
export const useBarPull = (bigPlayer: BigPlayerHost) => {
  const music = musicStore();
  /** The browser still sends a click after a pull. */
  let ignoreClick = false;
  const allowClickSoon = () => {
    window.setTimeout(() => (ignoreClick = false), 240);
  };

  const pullable = () => !music.showBigPlayer && music.getPlaylists[0] && music.showPlayBar;
  const listeners = useVerticalDrag(({ down }) => {
    const player = bigPlayer.instance.value;
    if (down || !player || !pullable()) return;
    ignoreClick = true;
    const { move, end, cancel } = player.pullFromBar();
    return {
      move,
      end: () => {
        end();
        allowClickSoon();
      },
      cancel: () => {
        cancel();
        allowClickSoon();
      },
    };
  }).listen("bar");

  return {
    listeners: {
      ...listeners,
      onTouchstartPassive: (event: TouchEvent) => {
        // With its code already here, it is there before the first move.
        if (pullable() && !bigPlayer.instance.value) void bigPlayer.create();
        listeners.onTouchstartPassive(event);
      },
    },
    onClick: (opens: boolean) => {
      if (ignoreClick) ignoreClick = false;
      else if (opens) void bigPlayer.openFromBar();
    },
  };
};
