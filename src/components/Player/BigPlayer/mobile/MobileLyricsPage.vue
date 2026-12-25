<template>
  <div
    ref="layer"
    data-navigation-layer="lyrics-player"
    :class="['mobile-lyric-layout', { active, 'controls-visible': controlsShown }]"
    :inert="!active"
  >
    <div v-if="hasLyrics" class="mobile-lyric" v-bind="controls.summon">
      <Motion class="mobile-lyric-inner" :style="sheet.contentStyle">
        <RollingLyrics class="mobile-lyrics" />
        <LyricOffsetControl class="mobile-lyric-offset" />
      </Motion>
    </div>
    <div v-else class="no-lyrics" v-bind="controls.summon">
      <!-- Only while on screen: its SVG animation restyles the page every frame, hidden or not. -->
      <Motion v-if="lyricsPending && visible" class="mobile-ui-empty" :style="sheet.contentStyle">
        <n-spin size="small" stroke="var(--main-cover-color)" />
      </Motion>
    </div>
    <!-- Apple Music's translate button: floats over the lyrics' foot, shown with the controls. -->
    <LyricLayersButton
      v-if="hasLyrics"
      class="mobile-transl-toggle"
      placement="top-start"
      :inert="!active || !controlsShown"
      @update:show="controls.menuToggled"
      @focusin="controls.keep"
      @focusout="controls.hideSoon"
    />
  </div>

  <!-- Lyrics pass under the compact header blurred, not sharp. Outside the lyric layer: inside its
       plus-lighter group the backdrop is the lyrics on nothing, and the blur would only lay a soft
       copy over the sharp lines. Out here it is the whole page, so it covers. -->
  <div
    ref="backdrop"
    :class="['mobile-lyric-backdrop', { visible: lyricsShown }]"
    aria-hidden="true"
  ></div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { Motion } from "motion-v";
import RollingLyrics from "../../RollingLyrics.vue";
import LyricLayersButton from "../LyricLayersButton.vue";
import LyricOffsetControl from "../LyricOffsetControl.vue";
import { useMobilePlayer } from "./context";
import { useFrameVar } from "./useFrameVar";

const { visible, pages, sheet, controls } = useMobilePlayer();
const { hasLyrics, lyricsPending, lyricsShown } = pages;
const { shown: controlsShown } = controls;
const active = computed(() => pages.page.value === "lyrics");

const layer = ref<HTMLElement | null>(null);
const backdrop = ref<HTMLElement | null>(null);
const fade = () => pages.compactFade() * pages.lyricsShare();
useFrameVar(layer, "--lyrics-fade", fade, pages.axes);
useFrameVar(backdrop, "--lyrics-fade", fade, pages.axes);
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

@property --lyrics-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

// Registered so the lyric mask's bottom edge can transition: it used to jump the instant the
// controls were asked for, while the controls themselves took half a second to fade, so the last
// lines vanished (or reappeared on top of the fading controls) before anything else moved. Not
// inherited, and transitioned by its two readers themselves (`transitioned-inset`), so no lyric line
// under them is restyled on every frame. What they move to, `--mobile-lyric-room`, changes once.
@property --mobile-lyric-bottom-inset {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}

// Same duration and curve as the controls (MobilePlaybackPanel), so the lyrics make room as they
// arrive and give the space back as they leave.
@mixin transitioned-inset {
  --mobile-lyric-bottom-inset: var(--mobile-lyric-room);
  transition: --mobile-lyric-bottom-inset var(--duration-500) var(--ease-out);
}

.mobile-lyric-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-rows: 12px [controls] var(--mobile-small-cover) [lyric-view] minmax(0, 1fr);
  // Same gutters as the controls below (MobileCoverPage), so the header lines up with them.
  grid-template-columns:
    var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
    var(--mobile-gutter);
  mix-blend-mode: plus-lighter;
  // On the blending element itself, which keeps its plus-lighter blend intact during transitions.
  opacity: var(--lyrics-fade);
  pointer-events: none;
  --mobile-lyric-room: 0px;

  &.controls-visible {
    --mobile-lyric-room: calc(
      var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding)
    );
  }

  .mobile-pages.interactive.page-lyrics & {
    pointer-events: auto;
  }
}

// Frosts what scrolls under the compact header, fading out below it so the lyrics sharpen as they
// leave. Between the lyric layer (2) and the header (4); the artwork is far above (60). Not drawn at
// all where there are no lyrics, so the cover and the queue pay nothing for its blur.
.mobile-lyric-backdrop {
  grid-row: thumb / -1;
  grid-column: 1 / 2;
  align-self: start;
  position: relative;
  z-index: 3;
  height: calc(var(--app-safe-area-top, 0px) + 30px + 12px + var(--mobile-small-cover) + 36px);
  pointer-events: none;
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  @include mask(linear-gradient(180deg, #000 calc(100% - 36px), transparent));
  opacity: var(--lyrics-fade);

  &:not(.visible) {
    visibility: hidden;
  }
}

// ── AMLL .lyric — 歌词区域 ──
// 上探进 header 行（小封面/标题下方），歌词行从其下穿过时靠 mask 渐隐 + AMLL
// 逐行距离模糊构成 Apple 式过渡；否则会在 lyric-view 行顶被硬切出可见边界。
// （RollingLyrics 的 .lyric-am 桌面 mask 在移动端被显式关闭，移动端遮罩由这里负责）
.mobile-lyric {
  @include transitioned-inset;
  grid-row: controls / -1;
  grid-column: 1 / -1;
  min-height: 0;
  position: relative;
  z-index: 1;
  @include mask(
    linear-gradient(
      180deg,
      transparent 0,
      transparent calc(var(--mobile-small-cover) * 0.7),
      rgba(0, 0, 0, 0.55) calc(var(--mobile-small-cover) + 24px),
      #000 calc(var(--mobile-small-cover) + 60px),
      #000 calc(100% - var(--mobile-lyric-bottom-inset, 0px) - 48px),
      transparent calc(100% - var(--mobile-lyric-bottom-inset, 0px))
    )
  );

  .mobile-lyric-inner {
    position: relative;
    height: 100%;
    min-height: 0;
    will-change: transform, opacity;
  }

  .mobile-lyric-offset {
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
  }

  .mobile-lyrics {
    height: 100%;
    overflow-y: auto;
    padding: 0;
    -ms-overflow-style: none;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  // AMLL sets its own 20px on the player itself under 500px wide; the text takes the gutter.
  :deep(.amll-lyric-player) {
    --lyric-line-padding-x: var(--mobile-gutter);
  }
}

// Over the lyrics' fading foot, a gap above the progress bar. Positioned from the controls' own
// height rather than the transitioning mask inset, so it fades in place instead of sliding.
// `:deep`: the button renders inside ActionMenu, out of reach of the scoped attribute.
.mobile-lyric-layout :deep(.mobile-transl-toggle) {
  grid-row: lyric-view;
  grid-column: cover-side / -2;
  justify-self: start;
  align-self: end;
  // The tile's edge on the gutter, with the artwork, the progress bar and the lyrics, as Apple
  // Music places its translate button.
  margin-left: calc(-5 * var(--mobile-px));
  position: relative;
  z-index: 4;
  // The bottom bar's button: a 44px target round a 34px icon (IconTranslateOn draws its own tile).
  width: calc(44 * var(--mobile-px));
  height: calc(44 * var(--mobile-px));
  padding: calc(5 * var(--mobile-px));
  margin-bottom: calc(
    var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding) +
      clamp(12px, 3vh, 28px)
  );
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  appearance: none;
  cursor: pointer;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  // Same arrival as the controls (MobilePlaybackPanel): rise 12px while fading in.
  opacity: 0;
  transform: translate3d(0, 12px, 0);
  pointer-events: none;
  transition:
    opacity var(--duration-500) var(--ease-out),
    transform var(--duration-500) var(--ease-out);

  @media (prefers-reduced-motion: reduce) {
    transform: none;
  }
}

.mobile-lyric-layout.controls-visible :deep(.mobile-transl-toggle) {
  opacity: 0.6;
  transform: none;

  &.is-on {
    opacity: 1;
  }

  &:active {
    transform: scale(0.92);
  }
}

.mobile-pages.interactive.page-lyrics
  .mobile-lyric-layout.controls-visible
  :deep(.mobile-transl-toggle) {
  pointer-events: auto;
}

.no-lyrics {
  grid-row: lyric-view;
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  // The controls come and go over this row's foot, above this layer (MobileCoverPage, z-index 3)
  // and adding to it: centred in what they leave, moving with the lyrics' mask edge.
  @include transitioned-inset;
  padding-bottom: var(--mobile-lyric-bottom-inset);

  .mobile-ui-empty {
    will-change: transform, opacity;
  }

  .n-spin-body {
    opacity: 0.5;
  }
}

@media (orientation: landscape) {
  .mobile-lyric-layout {
    grid-template-columns:
      var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
      calc(50% + 16px);

    // Beside the lyrics, the controls take none of their height.
    &.controls-visible {
      --mobile-lyric-room: var(--mobile-controls-bottom-padding);
    }

    // The controls are in the other column: the toggle sits just above the screen's foot instead.
    :deep(.mobile-transl-toggle) {
      margin-bottom: calc(var(--mobile-controls-bottom-padding) + 12px);
    }
  }

  .mobile-lyric,
  .no-lyrics {
    grid-column: 1 / -2;
  }

  // AMLL's narrow-screen size is 8vw of the window; the lyrics get half of it here.
  .mobile-lyric {
    --amll-lp-font-size: max(4vw, 12px);
  }

  .mobile-lyric-backdrop {
    width: calc(50% - 16px);
  }
}
</style>
