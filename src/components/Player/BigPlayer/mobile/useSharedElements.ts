import { computed, nextTick, reactive, ref, shallowRef, watch, type Ref } from "vue";
import { useI18n } from "vue-i18n";
import { musicStore } from "@/store";
import type { Pose } from "@/utils/ui/poses";
import { clamp, easeOutCubic, mix, parseColor, rangeProgress } from "./motionMath";
import { contentReveal, type PlayerMotion, type PlayerPlace } from "./playerMotion";
import type { useMiniBar } from "./useMiniBar";
import {
  KINDS,
  mixFrames,
  useSharedSlots,
  type SharedTextKind,
  type Spot,
  type TextSpot,
} from "./useSharedSlots";

/** The sheet's background fades in over this much of its way, and the shared colours turn with it. */
export const sheetFade = (open: number) => easeOutCubic(rangeProgress(open, 0, 0.12));

const BAR_TEXT: Record<SharedTextKind, string> = {
  name: "[data-mobile-player-title]",
  artists: "[data-mobile-player-artists]",
};

/**
 * The one visible artwork, song name and artists line. They float over the stage and move between
 * three places: the mini bar, the cover page's slots and the compact header's. The slots themselves
 * only hold the room and are never seen, so there is no hand-over to time. Each is drawn at one size
 * for as long as it moves and scaled from there: a move lays nothing out.
 */
export function useSharedElements(
  motion: PlayerMotion,
  /** On the way between the bar and the player. */
  travelling: Ref<boolean>,
  /** On the way between two of the player's pages. */
  switching: Ref<boolean>,
  bar: ReturnType<typeof useMiniBar>,
) {
  const music = musicStore();
  const { t } = useI18n();
  const { slots, measureSpot } = useSharedSlots();

  const spots = shallowRef<{ cover: Spot; header: Spot }>();
  // In the window's coordinates, as long as the player is on its way to or from it.
  let mini: Spot | undefined;

  const elements = {
    artwork: ref<HTMLElement | null>(null),
    name: ref<HTMLElement | null>(null),
    artists: ref<HTMLElement | null>(null),
  };

  /** What a text is laid out at, for as long as it lives: the larger of its two slots. */
  const layoutOf = (kind: SharedTextKind) =>
    computed(() => {
      const ends = [spots.value?.cover.texts[kind], spots.value?.header.texts[kind]];
      const best = ends.reduce((a, b) => ((b?.frame.size ?? 0) > (a?.frame.size ?? 0) ? b : a));
      return best && { size: best.frame.size, height: best.height };
    });
  const texts = {
    name: reactive({
      content: computed(() => music.getPlaySongData?.name || t("other.noSong")),
      layout: layoutOf("name"),
    }),
    artists: reactive({
      content: computed(() =>
        (music.getPlaySongData?.artist ?? []).map((artist) => artist.name).join(" / "),
      ),
      layout: layoutOf("artists"),
    }),
  };

  const offset = (open: number) => (1 - clamp(open)) * bar.lift();
  const pageArtwork = ({ compact }: PlayerPlace) =>
    mixFrames(spots.value!.cover.artwork, spots.value!.header.artwork, clamp(compact));
  /** Its path on screen is a straight blend over the sheet's own way, so the two leave the bar
   * together and land together. It lives inside the sheet, hence the subtraction. */
  const artworkAt = (place: PlayerPlace) => {
    const page = pageArtwork(place);
    if (!travelling.value || !mini) return page;
    const frame = mixFrames(mini.artwork, page, clamp(place.open));
    frame.top -= offset(place.open);
    return frame;
  };

  motion.track(
    () => [elements.artwork.value],
    (place): Pose => {
      if (!spots.value) return {};
      const { left, top, size, radius } = artworkAt(place);
      // At rest as large as it is there, or the header's would be a small picture of a large one.
      const drawn =
        travelling.value || switching.value ? spots.value.cover.artwork.size : Math.round(size);
      const scale = size / drawn;
      return {
        // About its centre, as the pause shrink between the two (MobileCoverFrame).
        translate: `${left + (size - drawn) / 2}px ${top + (size - drawn) / 2}px`,
        transform: `scale(${scale})`,
        borderRadius: `${radius / scale}px`,
        width: `${drawn}px`,
        height: `${drawn}px`,
      };
    },
  );

  const textAt = (kind: SharedTextKind, place: PlayerPlace) => {
    const { cover, header } = spots.value!;
    const [from, to] = [cover.texts[kind], header.texts[kind]];
    if (!from || !to) return;
    const page = mixFrames(from.frame, to.frame, clamp(place.compact));
    const start = travelling.value ? mini?.texts[kind] : undefined;
    if (!start) return page;
    // In the sheet's space: a text starts out riding the sheet with the rest of the bar's content (a
    // smoothstep has no slope at 0) and has caught up with a straight blend by the middle.
    const open = clamp(place.open);
    const origin = { ...start.frame, top: start.frame.top - bar.lift() };
    return mixFrames(origin, page, open * open * (3 - 2 * open));
  };
  /** One width for all of a way, or a long name would be laid out on every frame of it: that of the
   * end it goes to, and under a finger the narrowest it can come to. */
  const windowOf = (kind: SharedTextKind) => {
    const at = { open: motion.target("open"), compact: motion.target("compact"), peer: 0 };
    const ends = [at];
    if (at.open % 1) ends.push({ ...at, open: 0 }, { ...at, open: 1 });
    if (at.compact % 1) ends.push({ ...at, compact: 0 }, { ...at, compact: 1 });
    return Math.min(
      ...ends.map((end) => {
        const frame = textAt(kind, end)!;
        return frame.width / frame.size;
      }),
    );
  };
  // The colour turns with the sheet's fade-in, so the text and what is behind it change together.
  const colorAt = (kind: SharedTextKind, { open, compact }: PlayerPlace) => {
    const from = travelling.value ? mini?.texts[kind]?.color : undefined;
    const to = spots.value![compact < 0.5 ? "cover" : "header"].texts[kind]?.color;
    if (!from || !to || open >= 1) return;
    const [r, g, b, a] = from.map((channel, i) => mix(channel, to[i], sheetFade(open)));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  };
  for (const kind of KINDS) {
    motion.track(
      () => [elements[kind].value],
      (place): Pose => {
        const { layout } = texts[kind];
        const frame = layout && spots.value && textAt(kind, place);
        if (!frame) return {};
        const color = colorAt(kind, place);
        return {
          transform: `translate3d(${frame.left}px, ${frame.top}px, 0) scale(${frame.size / layout.size})`,
          width: `${windowOf(kind) * layout.size}px`,
          // A bar that shows a lyric has no artists to take over: they come with the content.
          opacity: travelling.value && !mini?.texts[kind] ? contentReveal(place) : 1,
          ...(color && { color }),
        };
      },
    );
  }

  /** Where the pages keep room for them now. */
  const measure = () => {
    const [cover, header] = [measureSpot("cover"), measureSpot("header")];
    if (cover && header) spots.value = { cover, header };
  };

  /** Before the player leaves the bar or an open screen: where the bar has them. */
  const depart = () => {
    measure();
    const from = bar.measure();
    mini = undefined;
    if (!from) return;
    const { left, top, width } = from.artwork;
    mini = { artwork: { left, top, size: width, radius: from.radius }, texts: {} };
    for (const kind of KINDS) {
      const el = document.querySelector<HTMLElement>(BAR_TEXT[kind]);
      if (!el || !spots.value?.cover.texts[kind]) continue;
      const rect = bar.restRect(el);
      mini.texts[kind] = {
        frame: {
          left: rect.left,
          top: rect.top,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
          width: rect.width,
        },
        height: rect.height,
        // The artists are n-text spans inside the bar's row; their colour is on the span.
        color: parseColor(getComputedStyle(el.querySelector(".name") ?? el).color),
      } satisfies TextSpot;
    }
    bar.take(Object.keys(mini.texts));
  };

  /** Again, once the layout has caught up with whatever moved the slots. */
  const restSoon = () =>
    void nextTick(() =>
      requestAnimationFrame(() => {
        if (travelling.value || !music.showBigPlayer) return;
        measure();
        motion.refresh();
      }),
    );
  watch(() => music.getPlaySongData, restSoon);
  // They are in the document only once they have been measured.
  watch([() => texts.name.layout, () => texts.artists.layout], motion.refresh, { flush: "post" });

  return {
    slots,
    elements,
    texts,
    /** The artwork has a place to be drawn at. */
    ready: computed(() => spots.value !== undefined),
    measure,
    depart,
    restSoon,
    /** How far below its slot in the open player the artwork is: layer 2's title row sits beside the
     * small cover and rides its way. */
    headerShift: (place: PlayerPlace) =>
      spots.value ? artworkAt(place).top - pageArtwork(place).top : 0,
  };
}
