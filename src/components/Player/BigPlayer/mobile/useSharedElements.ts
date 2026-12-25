import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from "vue";
import {
  animate,
  useMotionTemplate,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "motion-v";
import { useI18n } from "vue-i18n";
import { musicStore } from "@/store";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { clamp, easeOutCubic, mix, parseColor, rangeProgress, type Rgba } from "./motionMath";
import type { MiniFrames, useMiniBar } from "./useMiniBar";

/** The sheet's background fades in over this much of its way, and the shared colours turn with it. */
export const SHEET_FADE_END = 0.12;

const ALBUM_SPRING = {
  type: "spring",
  stiffness: 380,
  damping: 42,
  mass: 0.95,
  restDelta: 0.001,
  restSpeed: 0.02,
} as const;

type ArtworkFrame = Record<"left" | "top" | "width" | "height" | "borderRadius", number>;
/** Top-left corner, glyph size, and how wide a window it may run in before it is cut off. */
type TextFrame = Record<"left" | "top" | "size" | "width", number>;
type Values<Frame> = { [Key in keyof Frame]: MotionValue<number> };

const keysOf = <Frame extends object>(frame: Frame) => Object.keys(frame) as (keyof Frame)[];
const readFrame = <Frame extends Record<string, number>>(values: Values<Frame>) =>
  Object.fromEntries(keysOf(values).map((key) => [key, values[key].get()])) as Frame;
const setFrame = <Frame extends Record<string, number>>(values: Values<Frame>, frame: Frame) =>
  keysOf(values).forEach((key) => values[key].set(frame[key]));
const mixFrames = <Frame extends Record<string, number>>(
  from: Frame,
  to: Frame,
  progress: number,
) =>
  Object.fromEntries(keysOf(from).map((key) => [key, mix(from[key], to[key], progress)])) as Frame;

export type SharedTextKind = "name" | "artists";
const KINDS: SharedTextKind[] = ["name", "artists"];
const BAR_TEXT: Record<SharedTextKind, string> = {
  name: "[data-mobile-player-title]",
  artists: "[data-mobile-player-artists]",
};

/**
 * What a floating text is laid out at: the larger of its two slots, for as long as it lives. The
 * size on screen is a frame value drawn as a scale of this, so a move never lays anything out.
 */
type TextMetrics = { size: number; height: number };

function useSharedText(content: () => string) {
  const frame: Values<TextFrame> = {
    left: useMotionValue(0),
    top: useMotionValue(0),
    size: useMotionValue(0),
    width: useMotionValue(0),
  };
  const base = useMotionValue(0);
  // Empty is the page's own colour.
  const color = useMotionValue("");
  // Every input is read unconditionally: useTransform subscribes only to what its first run reads,
  // and `base` starts at 0, so a short-circuit left these deaf to `size` for good.
  const scale = useTransform(() => {
    const [b, s] = [base.get(), frame.size.get()];
    return b ? s / b : 1;
  });
  const width = useTransform(() => {
    const [b, s, w] = [base.get(), frame.size.get(), frame.width.get()];
    return s ? (w * b) / s : w;
  });
  const metrics = ref<TextMetrics | null>(null);
  /** Only when the numbers differ: it re-renders the text. */
  const layOut = (next: TextMetrics | null) => {
    base.set(next?.size ?? 0);
    const now = metrics.value;
    if (next?.size === now?.size && next?.height === now?.height) return;
    metrics.value = next;
  };
  const style = computed(() => ({
    x: frame.left,
    y: frame.top,
    scale,
    width,
    color,
    "--text-size": `${metrics.value?.size}px`,
    "--text-height": `${metrics.value?.height}px`,
  }));
  return { content: computed(content), frame, color, metrics, layOut, style };
}

/** The way between the bar and the player, in the window's coordinates. */
type Journey = {
  artwork: [ArtworkFrame, ArtworkFrame];
  texts: Partial<
    Record<SharedTextKind, { way: [TextFrame, TextFrame]; color: [Rgba, Rgba] | null }>
  >;
};

// A rect carries the translation of every ancestor: layer 2's header rides the cover during a
// gesture, and the controls sit low while hidden and rise as they come back. A slot is where the
// text is in the page without those; measured with them, a text lands as far off as they were at
// the moment of measuring. Computed styles and rects are read from the same state, so they agree.
const ancestorShift = (el: HTMLElement, root: HTMLElement) => {
  let x = 0;
  let y = 0;
  for (let node = el.parentElement; node && node !== root; node = node.parentElement) {
    const { transform } = getComputedStyle(node);
    if (transform === "none") continue;
    const matrix = new DOMMatrixReadOnly(transform);
    x += matrix.m41;
    y += matrix.m42;
  }
  return { x, y };
};

/**
 * The one visible artwork, song name and artists line. They float over the stage and move between
 * three places: the mini bar, the cover page's slots and the compact header's. The slots themselves
 * only hold the room and are never seen, so there is no hand-over to time: any interruption is just
 * a new target.
 */
export function useSharedElements(
  /** 0 = cover, 1 = compact header. */
  compact: MotionValue<number>,
  /** On the way between the bar and the player. */
  travelling: Ref<boolean>,
  bar: ReturnType<typeof useMiniBar>,
) {
  const music = musicStore();
  const { t } = useI18n();
  const slots = {
    stage: shallowRef<HTMLElement | null>(null),
    coverArtwork: shallowRef<HTMLElement | null>(null),
    headerArtwork: shallowRef<HTMLElement | null>(null),
    coverInfo: shallowRef<HTMLElement | null>(null),
    headerInfo: shallowRef<HTMLElement | null>(null),
  };

  const artwork: Values<ArtworkFrame> = {
    left: useMotionValue(0),
    top: useMotionValue(0),
    width: useMotionValue(0),
    height: useMotionValue(0),
    borderRadius: useMotionValue(12),
  };
  // With their unit: motion-v writes a bare number when it mounts an element, which CSS drops, and
  // under reduced motion nothing changes afterwards to put it right.
  const px = (key: keyof ArtworkFrame) => useMotionTemplate`${artwork[key]}px`;
  const artworkStyle = {
    left: px("left"),
    top: px("top"),
    width: px("width"),
    height: px("height"),
    borderRadius: px("borderRadius"),
  };
  /** The artwork has a place to be drawn at. */
  const artworkReady = ref(false);
  const texts = {
    name: useSharedText(() => music.getPlaySongData?.name || t("other.noSong")),
    artists: useSharedText(() =>
      (music.getPlaySongData?.artist ?? []).map((artist) => artist.name).join(" / "),
    ),
  };
  // Layer 2's title row sits beside the small cover, so it rides the cover's way inside the sheet.
  const headerY = useMotionValue(0);

  let glides: ReturnType<typeof animate>[] = [];
  let journey: Journey | null = null;
  // Where everything was when a close began, if a page switch had not finished: the journey's open
  // end, instead of a slot nothing had reached. Kept for the journey's second measuring.
  let left: { artwork?: ArtworkFrame; texts: Partial<Record<SharedTextKind, TextFrame>> } | null =
    null;
  let pageWay: {
    artwork: [ArtworkFrame, ArtworkFrame];
    texts: Partial<Record<SharedTextKind, [TextFrame, TextFrame]>>;
  } | null = null;

  const stop = () => {
    glides.forEach((glide) => glide.stop());
    glides = [];
    pageWay = null;
  };

  const placeArtwork = (frame: ArtworkFrame) => {
    setFrame(artwork, frame);
    artworkReady.value = true;
  };

  const inHeader = () => compact.get() >= 0.5;

  // Measured against the stage, which moves with the sheet, so a slot is where it always is.
  const artworkSlot = (header = inHeader()): ArtworkFrame | null => {
    const stage = slots.stage.value?.getBoundingClientRect();
    const slot = (header ? slots.headerArtwork : slots.coverArtwork).value;
    const size = slot && Math.min(slot.clientWidth, slot.clientHeight);
    if (!stage || !slot || !size) return null;
    const rect = slot.getBoundingClientRect();
    return {
      left: rect.x - stage.x + (rect.width - size) / 2,
      top: rect.y - stage.y + (rect.height - size) / 2,
      width: size,
      height: size,
      borderRadius: header ? 8 : 12,
    };
  };

  const textMetrics = (kind: SharedTextKind): TextMetrics | null => {
    let best: TextMetrics | null = null;
    for (const info of [slots.coverInfo.value, slots.headerInfo.value]) {
      const el = info?.querySelector<HTMLElement>(`.${kind}`);
      const size = el ? Number.parseFloat(getComputedStyle(el).fontSize) : 0;
      if (el && size > (best?.size ?? 0))
        best = { size, height: el.getBoundingClientRect().height };
    }
    return best;
  };

  /** Where a text rests, and in what colour: the slot's own, with its opacity folded in. */
  const textSlot = (kind: SharedTextKind, header = inHeader()) => {
    const stage = slots.stage.value;
    const info = (header ? slots.headerInfo : slots.coverInfo).value;
    const el = info?.querySelector<HTMLElement>(`.${kind}`);
    const metrics = textMetrics(kind);
    if (!stage || !el || !metrics) return null;
    const style = getComputedStyle(el);
    const origin = stage.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const shift = ancestorShift(el, stage);
    const color = parseColor(style.color);
    if (color) color[3] *= Number(style.opacity);
    return {
      metrics,
      color,
      frame: {
        left: rect.left - origin.left - shift.x,
        top: rect.top - origin.top - shift.y,
        size: Number.parseFloat(style.fontSize),
        width: rect.width,
      } satisfies TextFrame,
    };
  };

  // The artists line floats only once a gesture started it, from a bar that shows artists rather
  // than a lyric.
  const restText = (kind: SharedTextKind, glide = false) => {
    const text = texts[kind];
    if (kind === "artists" && !text.metrics.value) return;
    const slot = textSlot(kind);
    const floating = Boolean(text.metrics.value);
    text.layOut(slot?.metrics ?? null);
    if (!slot) return;
    text.color.set("");
    if (glide && floating) glideTo(text.frame, slot.frame);
    else setFrame(text.frame, slot.frame);
  };

  const glideTo = <Frame extends Record<string, number>>(values: Values<Frame>, frame: Frame) => {
    if (prefersReducedMotion()) return setFrame(values, frame);
    for (const key of keysOf(values)) {
      // Already there: a spring would only play out the speed it arrived with.
      if (Math.abs(values[key].get() - frame[key]) < 0.5) values[key].jump(frame[key]);
      else glides.push(animate(values[key], frame[key], ALBUM_SPRING));
    }
  };

  /** To the page's slots: at once, or for what a gesture left short of them, the rest of the way. */
  const rest = ({ glide = false } = {}) => {
    const frame = artworkSlot();
    if (frame) {
      stop();
      if (glide) glideTo(artwork, frame);
      else setFrame(artwork, frame);
      artworkReady.value = true;
    }
    KINDS.forEach((kind) => restText(kind, glide && Boolean(frame)));
  };

  /** Once the layout has caught up with whatever moved the slots. */
  const restSoon = () =>
    void nextTick(() =>
      requestAnimationFrame(() => {
        // A page switch places them itself, every frame, and lands on the slot.
        if (!travelling.value && !pageWay && music.showBigPlayer) rest();
      }),
    );
  watch(() => music.getPlaySongData, restSoon);

  const measurePageWay = (): typeof pageWay => {
    const [cover, header] = [artworkSlot(false), artworkSlot(true)];
    if (!cover || !header) return null;
    const way: NonNullable<typeof pageWay> = { artwork: [cover, header], texts: {} };
    // Only texts that float; without one each layer shows its own.
    for (const kind of KINDS) {
      if (!texts[kind].metrics.value) continue;
      const [from, to] = [textSlot(kind, false), textSlot(kind, true)];
      if (!from || !to) continue;
      way.texts[kind] = [from.frame, to.frame];
      texts[kind].layOut(to.metrics);
      texts[kind].color.set("");
    }
    return way;
  };

  const followPages = (value: number) => {
    const progress = clamp(value);
    if (!travelling.value && music.showBigPlayer) {
      const way = pageWay ?? measurePageWay();
      if (way) {
        stop();
        placeArtwork(mixFrames(...way.artwork, progress));
        for (const kind of KINDS) {
          const ends = way.texts[kind];
          if (ends) setFrame(texts[kind].frame, mixFrames(...ends, progress));
        }
      }
      pageWay = way;
    }
    // At rest the next switch measures again: a resize or a new song may have moved the slots.
    if (progress === 0 || progress === 1) pageWay = null;
  };
  const stopFollowing = compact.on("change", followPages);

  /** Again once the page has been laid out: a finger does not wait for that. */
  const measureJourney = (frames?: MiniFrames) => {
    const mini = bar.measure(frames);
    const open = left?.artwork ?? artworkSlot();
    if (!mini.artwork || !mini.background || !open) return;
    const { left: x, top, width, height } = mini.artwork;
    journey = {
      artwork: [{ left: x, top, width, height, borderRadius: mini.artworkRadius }, open],
      texts: {},
    };
    for (const kind of KINDS) {
      const slot = textSlot(kind);
      const el = document.querySelector<HTMLElement>(BAR_TEXT[kind]);
      // A lyric instead of the artists: nothing to share.
      if (!slot || !el) {
        texts[kind].layOut(null);
        continue;
      }
      const rect = bar.textRect(el);
      // The artists are n-text spans inside the bar's row; their colour is on the span.
      const from = parseColor(getComputedStyle(el.querySelector(".name") ?? el).color);
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      texts[kind].layOut(slot.metrics);
      journey.texts[kind] = {
        way: [
          { left: rect.left, top: rect.top, size, width: rect.width },
          left?.texts[kind] ?? slot.frame,
        ],
        color: from && slot.color ? [from, slot.color] : null,
      };
    }
  };

  /** Measure the way between the bar and the player. */
  const depart = (from: "bar" | "player", frames?: MiniFrames) => {
    if (from === "player") {
      left = { artwork: artworkReady.value ? readFrame(artwork) : undefined, texts: {} };
      for (const kind of KINDS) {
        if (texts[kind].metrics.value) left.texts[kind] = readFrame(texts[kind].frame);
      }
    }
    measureJourney(frames);
  };

  /** Along the way, inside a sheet that is `offset` px below its open place. */
  const travel = (progress: number, offset: number, lift: number) => {
    if (!travelling.value || !journey) return void headerY.set(0);
    // The blend is the artwork's path on screen, on the sheet's own 0→1 span, so they leave the bar
    // together and land together. It lives inside the sheet, hence the subtraction.
    const frame = mixFrames(...journey.artwork, progress);
    frame.top -= offset;
    placeArtwork(frame);
    headerY.set(frame.top - journey.artwork[1].top);
    // In the sheet's space: a text starts out riding the sheet with the rest of the bar's content (a
    // smoothstep has no slope at 0) and has caught up with a straight blend by the middle.
    const weight = progress * progress * (3 - 2 * progress);
    // The colour turns with the sheet's fade-in, so the text and what is behind it change together.
    const turn = easeOutCubic(rangeProgress(progress, 0, SHEET_FADE_END));
    for (const kind of KINDS) {
      const text = journey.texts[kind];
      if (!text) continue;
      const [mini, full] = text.way;
      setFrame(texts[kind].frame, mixFrames({ ...mini, top: mini.top - lift }, full, weight));
      if (!text.color) continue;
      const [from, to] = text.color;
      const [r, g, b, a] = from.map((channel, i) => mix(channel, to[i], turn));
      texts[kind].color.set(`rgba(${r}, ${g}, ${b}, ${a})`);
    }
  };

  /** The way is over. The texts stay for as long as the player is open, like the artwork. */
  const arrive = () => {
    journey = null;
    left = null;
  };

  /** Back in the bar. */
  const leave = () => {
    stop();
    arrive();
    artworkReady.value = false;
    KINDS.forEach((kind) => texts[kind].layOut(null));
    headerY.set(0);
  };

  onBeforeUnmount(() => {
    stopFollowing();
    stop();
  });

  return {
    slots,
    artworkStyle,
    artworkReady,
    texts,
    headerY,
    onTheWay: () => journey !== null,
    depart,
    measureJourney,
    travel,
    arrive,
    leave,
    rest,
    restSoon,
    stop,
  };
}
