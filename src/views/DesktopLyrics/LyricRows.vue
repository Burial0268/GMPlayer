<template>
  <TransitionGroup
    :name="animated ? 'lyric-slide' : ''"
    tag="div"
    class="lyric-container"
    :class="`pos-${align}`"
  >
    <div
      v-for="(row, i) in rows"
      :key="row.key"
      class="lyric-line"
      :class="{ current: row.isLit, hidden: row.hidden }"
      :style="rowStyle(row, i)"
    >
      <div class="lyric-inner" :style="textStyle">
        <div
          v-if="row.dots"
          class="interlude-dots"
          :style="{ opacity: row.dots.opacity, transform: `scale(${row.dots.scale})` }"
        >
          <span
            v-for="(opacity, di) in row.dots.dots"
            :key="di"
            class="interlude-dot"
            :style="{ opacity }"
          />
        </div>
        <LyricScroll
          v-else
          class="lyric-scroll-line"
          :style="{ transform: `scale(${row.textScale})` }"
          :text="row.text"
          :progress="rowProgress(row)"
          :align="align"
          :end-padding="SCROLL_END_PADDING"
        >
          <template v-if="byWord && row.words.length > 1">
            <span
              v-for="(word, wi) in row.words"
              :key="wi"
              class="lyric-word"
              :data-text="word.word"
              :style="wordStyle(word)"
              >{{ word.word }}</span
            >
          </template>
          <span v-else class="lyric-text" :data-text="row.text">{{ row.text }}</span>
        </LyricScroll>
      </div>
      <LyricScroll
        v-for="sub in row.subs"
        :key="sub.kind"
        :class="['lyric-tran', { 'lyric-roma': sub.kind === 'roman' }]"
        :style="{ fontSize: `${subFontSize}px` }"
        :text="sub.text"
        :progress="rowProgress(row)"
        :align="align"
        :end-padding="SCROLL_END_PADDING"
      >
        <span class="lyric-sub-text">{{ sub.text }}</span>
      </LyricScroll>
    </div>
  </TransitionGroup>
</template>

<script setup lang="ts">
import type { CSSProperties } from "vue";
import LyricScroll from "@/components/Lyric/LyricScroll.vue";
import type { AMLLWord } from "@/utils/LyricsProcessor";
import type { LyricRow } from "./lyricLayout";

const SCROLL_END_PADDING = 14;
/** AMLL staggers a scroll by 50 ms a row, top to bottom. */
const ROW_STAGGER_MS = 50;

const props = defineProps<{
  rows: LyricRow[];
  timeMs: number;
  textStyle: CSSProperties;
  subFontSize: number;
  align: "left" | "center" | "right";
  /** Fill the words as they are sung. */
  byWord: boolean;
  animated: boolean;
}>();

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const rowStyle = (row: LyricRow, index: number) => ({
  top: `${row.top}px`,
  scale: String(row.scale),
  // Staggers `top` and an entering row's slide; the list matches the row's `transition` (top,
  // color, opacity, scale, sung alpha, then the slide's transform).
  transitionDelay: `${index * ROW_STAGGER_MS}ms, 0ms, 0ms, 0ms, 0ms, ${index * ROW_STAGGER_MS}ms`,
});

/** How far a row too long for the window has scrolled. */
const rowProgress = (row: LyricRow) =>
  clamp((props.timeMs - row.startTime) / Math.max(800, row.endTime - row.startTime), 0, 1);

/**
 * Drives the word's fade mask; past either end the mask settles (see `.lyric-word`). On the
 * clock that lights the lines, as AMLL fills them: a fill ahead of it was half done on a line
 * lit at its first word before the row had grown in.
 */
const wordStyle = ({ startTime, endTime }: AMLLWord) => {
  const duration = endTime - startTime;
  const sung = props.timeMs - startTime;
  return { "--word-progress": clamp(duration > 0 ? sung / duration : sung >= 0 ? 2 : -1, -1, 2) };
};
</script>

<style lang="scss" scoped>
.lyric-container {
  position: relative;
  width: 100%;
  height: 100%;
  cursor: move;
}

.lyric-line {
  position: absolute;
  left: 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 4px max(10px, 0.2em);
  overflow: hidden;
  line-height: normal;
  white-space: nowrap;
  cursor: default;
  pointer-events: none;
  // The last one is an entering row's slide: a row that moves or shrinks before its slide ends
  // would otherwise jump there.
  transition:
    top 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    color 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    opacity 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    scale 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    --lyric-sung-alpha 0.3s ease-out;
  will-change: top;
  // A dimmed row scales from its top edge, inside the height the layout gave it.
  transform-origin: left top;
  --lyric-scroll-shadow-bleed: max(10px, 0.22em);

  // An unlit row reads as secondary to the current line's unsung words. Its own opacity is safe
  // here: what it scales is the opaque base alone, the same lit or not.
  &:not(.current) {
    --lyric-sung-alpha: 0;
    opacity: 0.6;
  }

  &.hidden {
    opacity: 0;
  }
}

.pos-left .lyric-line {
  text-align: left;
}

.pos-center .lyric-line {
  text-align: center;
  transform-origin: center top;
}

.pos-right .lyric-line {
  text-align: right;
  transform-origin: right top;
}

.lyric-inner {
  width: 100%;
  transform-origin: inherit;
  // The outline stays within a pixel of the glyphs so a word's mask cannot crop it into a
  // box; the soft shadow is drawn once for the whole row, after the masks.
  --lyric-text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.8), 1px -1px 0 rgba(0, 0, 0, 0.8), -1px 1px 0 rgba(0, 0, 0, 0.8),
    1px 1px 0 rgba(0, 0, 0, 0.8);
  filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.5));
}

.lyric-scroll-line {
  // The scale sits inside the row's filter and holds no layer of its own: either one would
  // resample glyphs drawn at full size.
  transform-origin: inherit;
  transition: transform 0.6s cubic-bezier(0.55, 0, 0.1, 1);

  // Short lines (the common case) aren't clipped by LyricScroll, so their soft
  // drop-shadow renders as a halo hugging the glyphs. Long lines do clip while
  // scrolling. Keep only vertical breathing room here; horizontal padding shifts
  // the measured start edge and makes scrolling lines misalign with normal lines.
  &[data-scroll="true"] {
    box-sizing: border-box;
    overflow: clip;
    overflow-clip-margin: var(--lyric-scroll-shadow-bleed);
    padding-block: 0.7em;
    padding-inline: 0;
    margin-block: -0.7em;
  }
}

// ── YRC words ────────────────────────────────────────────────────────
// Two opaque colours, as desktop lyrics have them: unsung text is the accent 30% darker, and the
// sung layer (the accent, same outline) covers it under a fade that follows playback. A
// translucent unsung word took its contrast from whatever was behind the window: the accent at
// half alpha over a dark editor was 2.7:1 with its outline gone. 30% keeps unsung about 3:1 on a
// dark desktop and 2:1 from the sung colour.
@property --word-progress {
  syntax: "<number>";
  inherits: false;
  initial-value: -1;
}

// The sung layer's opacity: 1 when lit, 0 when not (AMLL's bright layer, faded as it is). Only the
// layer over an opaque base fades, so lighting a row never dims what is already drawn.
@property --lyric-sung-alpha {
  syntax: "<number>";
  inherits: true;
  initial-value: 1;
}

.lyric-word,
.lyric-text {
  position: relative;
  display: inline-block;
  color: color-mix(in srgb, var(--active-color, #fff) 70%, #000);
  text-shadow: var(--lyric-text-shadow);

  &::after {
    content: attr(data-text);
    position: absolute;
    inset: 0;
    color: var(--active-color, #fff);
    opacity: var(--lyric-sung-alpha);
  }
}

.lyric-word {
  --word-fade: 0.5em;
  --word-edge: clamp(
    calc(var(--word-fade) / -2),
    calc(var(--word-progress) * 100%),
    calc(100% + var(--word-fade) / 2)
  );
  // Resolved here, where `--word-progress` is set: it does not inherit into the sung layer.
  --word-mask: linear-gradient(
    to right,
    #000 calc(var(--word-edge) - var(--word-fade) / 2),
    transparent calc(var(--word-edge) + var(--word-fade) / 2)
  );
  // TTML lyrics rely on trailing spaces inside each word.
  white-space: pre;

  &::after {
    mask-image: var(--word-mask);
    -webkit-mask-image: var(--word-mask);
  }
}

// AMLL's interlude dots, sized by the row's font
.interlude-dots {
  display: inline-flex;
  align-items: center;
  gap: 0.18em;
  height: 1.18em;
  transform-origin: center;
}

.interlude-dot {
  width: 0.3em;
  height: 0.3em;
  border-radius: 50%;
  background: var(--active-color, rgb(255, 255, 255));
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.8);
}

// A row's translation and romanisation.
.lyric-tran {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-top: 2px;
  font-family:
    "HarmonyOS Sans SC",
    "Segoe UI",
    system-ui,
    -apple-system,
    sans-serif;
  color: rgba(255, 255, 255, 0.7);
  text-align: center;
  text-shadow: none;
  opacity: var(--lyric-sung-alpha);

  &[data-scroll="true"] {
    box-sizing: border-box;
    overflow: clip;
    overflow-clip-margin: var(--lyric-scroll-shadow-bleed);
    padding-block: 0.5em;
    padding-inline: 0;
    margin-block: -0.5em 0;
  }
}

.pos-left .lyric-tran {
  text-align: left;
}

.pos-right .lyric-tran {
  text-align: right;
}

.lyric-roma {
  font-style: italic;
}

.lyric-sub-text {
  text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.6),
    1px -1px 0 rgba(0, 0, 0, 0.6),
    -1px 1px 0 rgba(0, 0, 0, 0.6),
    1px 1px 0 rgba(0, 0, 0, 0.6),
    0 1px 4px rgba(0, 0, 0, 0.4);
}

.lyric-container .lyric-line {
  &.lyric-slide-enter-active,
  &.lyric-slide-leave-active {
    // The row's own list plus the slide: an entering row that moves or shrinks before its slide
    // ends would otherwise jump there.
    transition:
      top 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      color 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      opacity 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      scale 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      --lyric-sung-alpha 0.3s ease-out,
      transform 0.6s cubic-bezier(0.55, 0, 0.1, 1);
    will-change: transform, opacity;
  }

  &.lyric-slide-enter-from {
    opacity: 0;
    transform: translateY(100%);
  }

  &.lyric-slide-leave-to {
    opacity: 0;
    transform: translateY(-100%);
  }
}

.no-animation {
  .lyric-line,
  .lyric-scroll-line,
  .lyric-tran {
    transition: none !important;
  }
}
</style>
