import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore } from "@/store";
import { hasRealLyrics, isLyricsPending } from "@gmplayer/lyrics";
import { useLayerNavigation } from "@/utils/navigation";
import type { DragFollower } from "@/utils/ui/verticalDrag";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { clamp } from "./motionMath";
import type { PlayerMotion } from "./playerMotion";

/** Cover is layer 1; lyrics and queue are peers in layer 2, under one compact header. */
export type MobilePlayerPage = "cover" | "lyrics" | "queue";

/** The finger's way for a whole switch, in player heights: about how far the artwork's foot moves. */
const COMPACT_TRAVEL = 0.4;
/** Progress per second: a faster release goes on the way it was going. */
export const FLING_VELOCITY = 0.6;

/** Which page the phone player shows, and its way between two of them (`compact` and `peer`). */
export function useMobilePages(
  motion: PlayerMotion,
  visible: Ref<boolean>,
  /** Between two pages: under a finger, or let go. */
  switching: Ref<boolean>,
) {
  const music = musicStore();
  const navigation = useLayerNavigation();

  const hasLyrics = computed(() => hasRealLyrics(music.getPlaySongLyric));
  /** Reset for a new song, its lyrics not answered yet. */
  const lyricsPending = computed(() => isLyricsPending(music.getPlaySongLyric));
  // As in Apple Music, a song without lyrics has no lyrics page; one still loading opens on a spinner.
  const lyricsUnavailable = computed(() => !hasLyrics.value && !lyricsPending.value);

  // The player reopens on the lyrics it closed on, never on a queue.
  const closedOnLyrics = ref(false);
  const reopeningLyrics = ref(false);
  const page = computed<MobilePlayerPage>(() => {
    if (navigation.playerQueueVisible.value) return "queue";
    if (navigation.playerLyricsVisible.value) return "lyrics";
    if ((!music.showBigPlayer || reopeningLyrics.value) && closedOnLyrics.value) return "lyrics";
    return "cover";
  });

  // Which of layer 2's pages there is anything of to see.
  const lyricsShown = ref(false);
  const queueShown = ref(false);
  const show = () => {
    const between = [motion.get("peer"), motion.target("peer")];
    const layer2 = switching.value || page.value !== "cover";
    lyricsShown.value = layer2 && Math.min(...between) < 1;
    queueShown.value = layer2 && Math.max(...between) > 0;
  };

  const settle = (to: MobilePlayerPage) => {
    if (to === "cover") {
      // Whichever peer was up fades out as it is, not crossfading toward the other.
      if (motion.get("peer") % 1) motion.jump({ peer: motion.get("peer") });
      motion.settle({ compact: 0 }, arrive);
    } else {
      const peer = to === "queue" ? 1 : 0;
      // Out of sight still, the incoming peer is simply there.
      if (motion.get("compact") <= 0.5 && motion.get("peer") !== peer) motion.jump({ peer });
      motion.settle({ compact: 1, peer }, arrive);
    }
  };
  /** Starts the way at once: the page itself only follows, and that takes several frames. */
  const go = (to: MobilePlayerPage) => {
    switching.value = true;
    settle(to);
    show();
  };
  function arrive() {
    switching.value = false;
    show();
    // At rest what is shared is drawn at the size it has there.
    motion.refresh();
  }

  const openLyrics = async () => {
    if (lyricsUnavailable.value) return;
    go("lyrics");
    await yieldToBrowser();
    void navigation.openLyrics();
  };
  const openQueue = async () => {
    go("queue");
    await yieldToBrowser();
    navigation.openQueue();
  };
  const leaveLayer2 = async () => {
    if (page.value === "cover") return;
    go("cover");
    await yieldToBrowser();
    if (page.value === "queue") navigation.closeQueue();
    else if (page.value === "lyrics") navigation.closeLyrics();
  };

  /** Hold the way where it is; what comes back moves it, by a share of the whole way toward the cover. */
  const grab = () => {
    switching.value = true;
    motion.hold("compact");
    show();
    const from = clamp(motion.get("compact"));
    motion.refresh();
    return (share: number) => motion.set("compact", clamp(from - share));
  };

  /** A finger pulling the cover up into the queue, or layer 2 down to the cover. */
  const drag = (height: number): DragFollower => {
    const fromCover = page.value === "cover";
    // Upwards from the cover it is the queue that comes.
    if (fromCover) motion.jump({ peer: 1 });
    const pull = grab();
    const travel = (height || window.innerHeight || 1) * COMPACT_TRAVEL;
    return {
      move: (distance) => pull(distance / travel),
      end: () => {
        const velocity = motion.velocity("compact");
        // From either end, 35% of the way switches the page.
        const toLayer2 =
          Math.abs(velocity) > FLING_VELOCITY
            ? velocity > 0
            : motion.get("compact") > (fromCover ? 0.35 : 0.65);
        if (toLayer2 === !fromCover) go(page.value);
        else if (toLayer2) void openQueue();
        else void leaveLayer2();
      },
      cancel: () => go(page.value),
    };
  };

  watch(page, (to) => {
    // Closed with the player, the page leaves with it; `rest` puts it back after.
    if (music.showBigPlayer) go(to);
  });

  /** On its page, without a way. */
  const place = () => {
    switching.value = false;
    motion.jump({ compact: page.value === "cover" ? 0 : 1, peer: page.value === "queue" ? 1 : 0 });
    show();
  };
  place();
  /** Where a closed player waits. */
  const rest = () => {
    switching.value = false;
    motion.jump({ compact: closedOnLyrics.value ? 1 : 0, peer: 0 });
    show();
  };

  // Transitions within an open player say which page it would close on. Opening one from underneath
  // marks `reopeningLyrics` before `showBigPlayer` flips, so `page` never passes through "cover".
  watch(
    () => navigation.transition.value,
    ({ from, to }) => {
      if (!to.some((layer) => layer.kind === "player")) return;
      if (!from.some((layer) => layer.kind === "player")) {
        if (closedOnLyrics.value && !lyricsUnavailable.value) reopeningLyrics.value = true;
        return;
      }
      const top = to.at(-1);
      const inPlayer =
        top?.kind === "player" ||
        ["lyrics-player", "queue-player", "share-player"].includes(top?.presentation ?? "");
      if (inPlayer) {
        closedOnLyrics.value = to.some((layer) => layer.presentation === "lyrics-player");
      }
    },
    { flush: "sync" },
  );
  watch(
    () => music.showBigPlayer,
    (open) => {
      if (open && closedOnLyrics.value && !lyricsUnavailable.value) {
        reopeningLyrics.value = true;
        void Promise.resolve(navigation.openLyrics()).finally(() => {
          reopeningLyrics.value = false;
        });
      } else if (!open) {
        reopeningLyrics.value = false;
      }
    },
  );
  // The page leaves when its song turns out to have none. A closed player forgets it (once its close
  // has finished, not under it), so it reopens on the cover instead of the lyrics it closed on.
  watch([lyricsUnavailable, visible], ([unavailable, shown]) => {
    if (!unavailable) return;
    if (navigation.playerLyricsVisible.value) {
      navigation.closeLyrics();
    } else if (!shown) {
      closedOnLyrics.value = false;
      rest();
    }
  });

  useBackPreview(() => {
    const presentation = navigation.current.value?.presentation;
    if (presentation !== "lyrics-player" && presentation !== "queue-player") return;
    // Side by side (landscape) the pages do not travel far enough to follow a finger.
    if (page.value === "cover" || window.matchMedia("(orientation: landscape)").matches) return;
    const pull = grab();
    return { move: (value) => pull(value * BACK_PREVIEW_DEPTH), cancel: () => go(page.value) };
  });

  useMotionInterruption(place);
  onBeforeUnmount(
    navigation.onNavigationCancelled(() => {
      if (visible.value) go(page.value);
    }),
  );

  return {
    page,
    hasLyrics,
    lyricsPending,
    lyricsUnavailable,
    lyricsShown,
    queueShown,
    openLyrics,
    openQueue,
    leaveLayer2,
    drag,
    rest,
  };
}
