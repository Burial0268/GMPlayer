import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { animate, useMotionValue, type MotionValue } from "motion-v";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore } from "@/store";
import { hasRealLyrics, isLyricsPending } from "@/utils/LyricsProcessor";
import { useLayerNavigation } from "@/utils/navigation";
import { layerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { clamp } from "./motionMath";

/** Cover is layer 1; lyrics and queue are peers in layer 2, under one compact header. */
export type MobilePlayerPage = "cover" | "lyrics" | "queue";

/** The finger's way for a whole switch, in player heights: about how far the artwork's foot moves. */
const COMPACT_TRAVEL = 0.4;
/** Progress per second: a faster release goes on the way it was going. */
export const FLING_VELOCITY = 0.6;

/** A position on one axis and the spring that takes it to 0 or 1. */
function usePageAxis(initial: number) {
  const value = useMotionValue(initial);
  let animation: ReturnType<typeof animate> | undefined;
  const stop = () => {
    animation?.stop();
    animation = undefined;
  };
  const jump = (to: number) => {
    stop();
    value.jump(to);
  };
  const settle = (to: number) => {
    stop();
    const there = Math.abs(value.get() - to) < 1e-4 && Math.abs(value.getVelocity()) < 1e-2;
    if (there || prefersReducedMotion()) value.set(to);
    else animation = animate(value, to, layerMotion.settle);
  };
  onBeforeUnmount(stop);
  return { value, stop, jump, settle };
}

/**
 * Which page the phone player shows, and where it is between two of them. Two axes:
 * - `compact` (0 cover, 1 compact header) carries the artwork and texts between the two slots; the
 *   cover's info fades out over its first half and the header in over its second.
 * - `peer` (0 lyrics, 1 queue) crossfades the two layer 2 pages while `compact` stays at 1.
 */
export function useMobilePages(visible: Ref<boolean>) {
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

  const compact = usePageAxis(page.value === "cover" ? 0 : 1);
  const peer = usePageAxis(page.value === "queue" ? 1 : 0);

  const coverFade = () => clamp(1 - 2 * compact.value.get());
  const compactFade = () => clamp(2 * compact.value.get() - 1);
  const lyricsShare = () => clamp(1 - 2 * peer.value.get());
  const queueShare = () => clamp(2 * peer.value.get() - 1);

  // For what changes with the layers at rest: flipped at the ends of the way, never per frame.
  const onCover = ref(true);
  const onHeader = ref(false);
  const lyricsShown = ref(false);
  const updateFlags = () => {
    onCover.value = compact.value.get() <= 0;
    onHeader.value = compact.value.get() >= 1;
    lyricsShown.value = compactFade() * lyricsShare() > 0;
  };
  updateFlags();
  const axes: MotionValue<number>[] = [compact.value, peer.value];
  const stopFlags = axes.map((axis) => axis.on("change", updateFlags));
  onBeforeUnmount(() => stopFlags.forEach((stop) => stop()));

  const settle = (to = page.value) => {
    if (to === "cover") {
      // Whichever peer was up fades out as it is, not crossfading toward the other.
      peer.stop();
      compact.settle(0);
      return;
    }
    // Out of sight still, the incoming peer is simply there.
    if (compact.value.get() <= 0.5) peer.jump(to === "queue" ? 1 : 0);
    else peer.settle(to === "queue" ? 1 : 0);
    compact.settle(1);
  };

  const openLyrics = () => {
    if (!lyricsUnavailable.value) void navigation.openLyrics();
  };
  const leaveLayer2 = () => {
    if (page.value === "queue") navigation.closeQueue();
    else if (page.value === "lyrics") navigation.closeLyrics();
  };

  /** Hold the way where it is; what comes back moves it, by a share of the whole way toward the cover. */
  const grab = () => {
    const from = clamp(compact.value.get());
    compact.jump(from);
    return (share: number) => compact.value.set(clamp(from - share));
  };

  /** A finger pulling the cover up into the queue, or layer 2 down to the cover. */
  const drag = (height: number) => {
    // Upwards from the cover it is the queue that comes.
    if (page.value === "cover") peer.jump(1);
    const pull = grab();
    const travel = (height || window.innerHeight || 1) * COMPACT_TRAVEL;
    return {
      move: (distance: number) => pull(distance / travel),
      end: () => {
        const velocity = compact.value.getVelocity();
        const fromCover = page.value === "cover";
        // From either end, 35% of the way switches the page.
        const toLayer2 =
          Math.abs(velocity) > FLING_VELOCITY
            ? velocity > 0
            : compact.value.get() > (fromCover ? 0.35 : 0.65);
        compact.settle(toLayer2 ? 1 : 0);
        if (toLayer2 && fromCover) navigation.openQueue();
        else if (!toLayer2) leaveLayer2();
      },
      cancel: () => settle(),
    };
  };

  watch(page, (to) => {
    // Closed with the player, the page leaves with it; `rest` puts it back after.
    if (music.showBigPlayer) settle(to);
  });

  /** Where a closed player waits. */
  const rest = () => {
    compact.jump(closedOnLyrics.value ? 1 : 0);
    peer.jump(0);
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
    return { move: (value) => pull(value * BACK_PREVIEW_DEPTH), cancel: () => settle() };
  });

  useMotionInterruption(() => {
    compact.stop();
    peer.stop();
    compact.value.set(page.value === "cover" ? 0 : 1);
    if (page.value !== "cover") peer.value.set(page.value === "queue" ? 1 : 0);
  });
  onBeforeUnmount(navigation.onNavigationCancelled(() => settle()));

  return {
    page,
    hasLyrics,
    lyricsPending,
    lyricsUnavailable,
    compact: compact.value,
    /** Everything the fades are computed from. */
    axes,
    coverFade,
    compactFade,
    lyricsShare,
    queueShare,
    onCover,
    onHeader,
    lyricsShown,
    openLyrics,
    openQueue: () => navigation.openQueue(),
    leaveLayer2,
    drag,
    rest,
  };
}
