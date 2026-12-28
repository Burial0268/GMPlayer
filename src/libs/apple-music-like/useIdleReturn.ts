import { onBeforeUnmount, type Ref, type ShallowRef } from "vue";
import { LayoutReason, type DomLyricPlayer } from "@applemusic-like-lyrics/core";
import { musicStore } from "@/store";

const IDLE_RETURN_MS = 5000;

/**
 * AMLL follows the playing line again only when the next line starts already on screen (upstream
 * #617), so lyrics scrolled far away, or backwards, stayed there until a seek. Once they are left
 * alone for a while during playback, reset the scroll and lay out again.
 * As a scroll, not a playback tick: a tick staggers the lines 50 ms apart from the top, which reads
 * as flow going forward, but going back the top lines start down first and pile into the ones
 * below, so the view looked reloaded. Without the stagger every line rides the same spring.
 */
export function useIdleReturn(
  player: ShallowRef<DomLyricPlayer | undefined>,
  shown: Ref<boolean>,
  /** Something over the lyrics needs them to stay where they are. */
  held: () => boolean,
) {
  const music = musicStore();
  let timer = 0;
  let touching = false;
  let scrolledAway = false;

  const returnToPlayingLine = () => {
    // Paused, the reader keeps their place; playing again re-arms the return.
    if (!player.value || !shown.value || held() || touching || !music.playState) return;
    scrolledAway = false;
    player.value.resetScroll();
    player.value.calcLayout(LayoutReason.DiscreteScroll);
  };
  /** Once nothing holds the lyrics and the song plays, back to its line after a while. */
  const resume = () => {
    if (!scrolledAway || touching || !music.playState) return;
    clearTimeout(timer);
    timer = window.setTimeout(returnToPlayingLine, IDLE_RETURN_MS);
  };
  onBeforeUnmount(() => clearTimeout(timer));

  return {
    resume,
    /** The reader scrolled, or touched the lyrics to. */
    note: (event: WheelEvent | TouchEvent) => {
      clearTimeout(timer);
      scrolledAway = true;
      touching = "touches" in event && event.touches.length > 0;
      resume();
    },
    /** The view is at the playing line. */
    clear: () => {
      clearTimeout(timer);
      scrolledAway = false;
    },
  };
}
