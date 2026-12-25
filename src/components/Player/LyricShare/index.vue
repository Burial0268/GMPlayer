<template>
  <n-config-provider abstract :theme-overrides="shareTheme">
    <!-- A page of the player, like its queue: it shows over the player's own background. -->
    <Transition
      name="lyric-share"
      appear
      :duration="{ enter: 650, leave: 250 }"
      @after-enter="revealOrigin"
      @before-leave="beforeLeave"
      @leave="fadeFromPreview"
      @after-leave="leave"
      @leave-cancelled="onLeaveCancelled"
    >
      <div
        v-if="visible"
        ref="layer"
        :class="['lyric-share', `phase-${phase}`, { desktop: !isMobile, aligning }]"
        data-navigation-layer="share-player"
        role="dialog"
        aria-modal="true"
        :aria-label="t('player.share.title')"
        :style="layerStyle"
        @contextmenu.prevent
      >
        <!-- On a phone the column is a card of its own, laid out as the image is:
             lines are picked where they will be shared. -->
        <div ref="column" class="column">
          <canvas v-if="isMobile" ref="backdrop" :class="['backdrop', { shown: backdropShown }]" />
          <div
            ref="list"
            class="lines"
            role="group"
            tabindex="-1"
            autofocus
            :aria-label="t('player.share.title')"
            @wheel.passive="noteScroll"
            @touchmove.passive="noteScroll"
          >
            <!-- Virtual: a lyric can run to thousands of lines. -->
            <n-virtual-list
              ref="scroller"
              class="virtual"
              :items="rows"
              :item-size="rowFloor"
              item-resizable
              :padding-top="pad[0]"
              :padding-bottom="pad[1]"
            >
              <template #default="{ item: row }: { item: ShareRow }">
                <div
                  :key="row.key"
                  :ref="(el) => setLineEl(row.key, el)"
                  v-memo="[row.line, isPicked(row.key), row.key === originIndex, layoutKey]"
                  :class="[
                    'line',
                    { selected: isPicked(row.key), origin: row.key === originIndex },
                  ]"
                  role="checkbox"
                  :aria-checked="isPicked(row.key)"
                  tabindex="0"
                  @click="toggle(row.key)"
                  @keydown.enter.space.prevent="toggle(row.key)"
                >
                  <!-- The card breaks as the image does; desktop as AMLL does. -->
                  <ShareLineText :layout="isMobile ? cardLayout(row) : amllLayout(row)" />
                </div>
              </template>
            </n-virtual-list>
          </div>
          <ShareCardMeta v-if="isMobile" :name="song?.name" :artists="artists" :cover="cover" />
        </div>

        <footer v-if="isMobile" class="foot">
          <n-button
            v-for="action in actions"
            :key="action.key"
            round
            v-bind="action.button"
            :loading="action.loading"
            :disabled="action.disabled"
            :tag="action.href ? 'a' : 'button'"
            :href="action.href"
            :download="action.download"
            @click="action.run?.()"
          >
            <template #icon><n-icon :component="action.icon" /></template>
            {{ action.label }}
          </n-button>
        </footer>

        <ShareStage
          v-else
          :count="picked.length"
          :drawn="drawn"
          :actions="actions"
          @clear="unpickAll"
        />

        <!-- The pressed line as AMLL lifted it, flying into its place in the card. -->
        <div
          v-if="isMobile && flying && originRow"
          ref="ghost"
          class="ghost"
          :style="{ transform: liftTransform }"
        >
          <ShareLineText :layout="amllLayout(originRow)" />
        </div>
        <!-- The card's line, flying with the ghost and fading in over it: the two
             type sizes and wraps trade places in motion, not on top of each other. -->
        <div v-if="isMobile && flying && originRow" ref="twin" class="twin">
          <ShareLineText :layout="cardLayout(originRow)" />
        </div>

        <HintTooltip :label="t('general.dialog.cancel')">
          <n-button
            class="dismiss"
            quaternary
            circle
            size="large"
            :aria-label="t('general.dialog.cancel')"
            @click="close"
          >
            <template #icon><n-icon size="20" :component="CloseRound" /></template>
          </n-button>
        </HintTooltip>
      </div>
    </Transition>
  </n-config-provider>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { computed, ref, useTemplateRef, watch } from "vue";
import type { GlobalThemeOverrides, NVirtualList } from "naive-ui";
import { CloseRound } from "@vicons/material";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import { lyricFontStack } from "@/utils/ui/fontStack";
import { CARD_METRICS } from "@/utils/lyrics/shareCard";
import ShareCardMeta from "./ShareCardMeta.vue";
import ShareLineText from "./ShareLineText.vue";
import ShareStage from "./ShareStage.vue";
import { useShareActions } from "./useShareActions";
import { useShareBreaks } from "./useShareBreaks";
import { useShareCard } from "./useShareCard";
import { useShareContext, type ShareRow } from "./useShareContext";
import { useShareGeometry } from "./useShareGeometry";
import { useShareLeave } from "./useShareLeave";
import { useShareOpening } from "./useShareOpening";

const props = defineProps<{
  /** A still of the player's fluid background, when that is what it shows. */
  captureStill: () => Promise<HTMLCanvasElement | undefined>;
}>();

// The layer sits on the player's background, dark whatever the app theme.
const BUTTON_THEME: GlobalThemeOverrides["Button"] = {
  fontWeight: "600",
  textColor: "#fff",
  colorSecondary: "rgb(255 255 255 / 0.12)",
  colorSecondaryHover: "rgb(255 255 255 / 0.2)",
  colorSecondaryPressed: "rgb(255 255 255 / 0.26)",
  colorQuaternaryHover: "rgb(255 255 255 / 0.16)",
  colorQuaternaryPressed: "rgb(255 255 255 / 0.24)",
  opacityDisabled: "0.42",
};

const { t } = useI18n();
const setting = settingStore();
const ctx = useShareContext();
const { visible, isMobile, request, rows, originIndex, originRow, picked, isPicked, toggle } = ctx;
const { unpickAll, song, cover, artists, close, leave } = ctx;
// Touch fires the scrollbar's hover show/hide on every tap, flashing the bar
// in and out; phones scroll by touch and get no bar, as naive does on iOS.
const shareTheme = computed<GlobalThemeOverrides>(() => ({
  Button: BUTTON_THEME,
  Scrollbar: isMobile.value
    ? { color: "transparent", colorHover: "transparent" }
    : {
        color: "rgb(255 255 255 / 0.2)",
        colorHover: "rgb(255 255 255 / 0.36)",
        width: "6px",
      },
}));

const layer = useTemplateRef<HTMLElement>("layer");
const list = useTemplateRef<HTMLElement>("list");
const scroller = useTemplateRef<InstanceType<typeof NVirtualList>>("scroller");
const column = useTemplateRef<HTMLElement>("column");
const backdrop = useTemplateRef<HTMLCanvasElement>("backdrop");
const ghost = useTemplateRef<HTMLElement>("ghost");
const twin = useTemplateRef<HTMLElement>("twin");
// The phone's card, in pixels per 1080-wide unit of the image; measured on opening.
const cardUnit = ref(0);
watch(list, (el, _, onCleanup) => {
  if (!el) return;
  const observer = new ResizeObserver(() => {
    const next = el.clientWidth / CARD_METRICS.width;
    if (next && Math.abs(next - cardUnit.value) > 0.0001) cardUnit.value = next;
  });
  observer.observe(el);
  onCleanup(() => observer.disconnect());
});

const { metrics, liveOrigin } = useShareGeometry(ctx, {
  realign: (origin) => realign(origin),
});
const { layoutKey, amllLayout, cardLayout } = useShareBreaks(ctx, { metrics, liveOrigin });
const { drawn, backdropShown } = useShareCard(ctx, {
  cardLayout,
  backdrop,
  cardUnit,
  captureStill: props.captureStill,
});
const { actions } = useShareActions(ctx, { drawn });

// vueuc renders `listHeight / itemSize + 1` rows from the window's start, so an
// estimate above any real row leaves the window short: the shortest a line can
// be, one text row (AMLL's 1.2 line height, the card's 1.25) plus its padding.
const rowFloor = computed(() => {
  if (isMobile.value) return cardUnit.value * (CARD_METRICS.main * 1.25 + CARD_METRICS.gap) || 24;
  if (!(liveOrigin.value ?? request.value?.origin)) return 48;
  const [top, , bottom = top] = metrics.value.padding.split(" ").map(Number.parseFloat);
  return metrics.value.fontSize * 1.2 + top + bottom;
});

const {
  pad,
  aligning,
  phase,
  flying,
  liftTransform,
  setLineEl,
  noteScroll,
  revealOrigin,
  realign,
} = useShareOpening(ctx, { list, scroller, column, ghost, twin, rowFloor, cardUnit });

const { beforeLeave, fadeFromPreview, onLeaveCancelled } = useShareLeave(ctx, { layer, list });

const layerStyle = computed(() => {
  const m = metrics.value;
  return {
    "--share-stage-width": `${m.stageWidth}px`,
    "--share-left": `${m.columnLeft}px`,
    "--share-top": `${m.originTop}px`,
    "--share-width": `${m.columnWidth}px`,
    "--share-font-size": `${m.fontSize}px`,
    "--share-padding": m.padding,
    "--card-unit": `${cardUnit.value}px`,
    ...Object.fromEntries(Object.entries(CARD_METRICS).map(([k, v]) => [`--card-${k}`, v])),
    "--share-font": lyricFontStack(setting.lyricFont),
    "--share-weight": setting.lyricFontWeight,
    "--share-spacing": setting.lyricLetterSpacing,
    "--share-align": setting.lyricsPosition === "center" ? "center" : "left",
  };
});
</script>

<style lang="scss" scoped>
.lyric-share {
  position: absolute;
  inset: 0;
  z-index: 20;
  color: #fff;

  // 桌面的歌词列与右侧歌词同款：主色 plus-lighter 混到背景画布上。根节点因此不能是 stacking
  // context（z-index 会把混合关在里面），层级下放给三块子元素，仍压过淡出的顶栏和开关。
  &.desktop {
    z-index: auto;

    > .stage,
    > .dismiss,
    > .column {
      z-index: 20;
    }

    > .column {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;
    }

    // 与 RollingLyrics 一致的上下羽化遮罩，滚动歌词柔和隐入顶底边缘而不硬切。
    .lines {
      mask-image: linear-gradient(
        180deg,
        transparent 0%,
        rgb(0 0 0 / 0.5) 6%,
        #000 14%,
        #000 84%,
        rgb(0 0 0 / 0.5) 93%,
        transparent 100%
      );
      -webkit-mask-image: linear-gradient(
        180deg,
        transparent 0%,
        rgb(0 0 0 / 0.5) 6%,
        #000 14%,
        #000 84%,
        rgb(0 0 0 / 0.5) 93%,
        transparent 100%
      );
    }

    .dismiss {
      width: 38px;
      height: 38px;
      background: rgb(255 255 255 / 0.1);
      -webkit-backdrop-filter: blur(14px) saturate(140%);
      backdrop-filter: blur(14px) saturate(140%);
      box-shadow:
        inset 0 1px 0 rgb(255 255 255 / 0.14),
        inset 0 0 0 1px rgb(255 255 255 / 0.1);
      transition:
        background-color var(--duration-150) var(--ease-out),
        transform var(--duration-150) var(--ease-out),
        opacity var(--duration-150) var(--ease-out);

      @media (hover: hover) {
        &:hover {
          background: rgb(255 255 255 / 0.2);
          transform: scale(1.05);
        }
      }

      &:active {
        transform: scale(0.93);
      }
    }
  }
}

.dismiss {
  position: absolute;
  top: calc(var(--app-safe-area-top, 0px) + 20px);
  right: calc(var(--app-shell-edge-right, 0px) + clamp(16px, 2.2vw, 28px));
  z-index: 1;
}

// Compact height (short desktop windows & landscape tablets/phones falling into desktop layout).
@media (max-height: 560px) {
  .lyric-share.desktop {
    .dismiss {
      top: calc(var(--app-safe-area-top, 0px) + 10px);
      right: calc(var(--app-shell-edge-right, 0px) + 12px);
    }
  }
}

// AMLL's type (`lyricMainLine` 1em / 1.2, `lyricSubLine` 0.5em / 1.5), and its
// word layout: the desktop list and the line flying into the phone's card. The
// line itself is a `ShareLineText`, hence `:deep`.
@mixin amll-type {
  padding: var(--share-padding);
  font-size: var(--share-font-size);

  :deep(.text) {
    line-height: 1.2;

    // AMLL's `lyricMainLine > span`: a word never breaks, a line breaks between words.
    > span {
      display: inline-block;
      white-space: pre-wrap;
      vertical-align: bottom;
    }
  }

  :deep(.sub) {
    font-size: 0.5em;
    line-height: 1.5;
    opacity: 0.75;
  }
}

// A length in the image's 1080-wide units, at the phone card's size.
@function card($name) {
  @return calc(var(--card-#{$name}) * var(--card-unit));
}

// The image's type, in the image's rows (`cardLayout`). CSS wraps only a row the DOM's face sets
// wider than the canvas measured it.
@mixin card-type {
  padding: calc(#{card(gap)} / 2) card(pad);
  font-family: var(--share-font), system-ui, sans-serif;
  font-size: card(main);
  font-weight: 800;
  letter-spacing: normal;
  text-align: left;

  :deep(.text) {
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  :deep(.sub) {
    font-size: calc(var(--card-sub) / var(--card-main) * 1em);
    font-weight: 600;
    line-height: 1.4;
    opacity: 0.8;
  }
}

// AMLL's column: the list stays where the lyrics were. Not env(): the Android
// WebView reports only the cutout there, never the system bars.
.column {
  position: absolute;
  top: var(--app-safe-area-top, 0px);
  bottom: var(--app-safe-area-bottom, 0px);
  left: var(--share-left);
  width: var(--share-width);
  display: flex;
  flex-direction: column;
}

.lines {
  flex: 1;
  min-height: 0;
  // Focused on open only as the dialog's start; its lines carry the rings.
  outline: none;
  font-family: var(--share-font);
  font-weight: var(--share-weight);
  letter-spacing: var(--share-spacing);
  text-align: var(--share-align);

  .virtual {
    height: 100%;
  }
}

.line {
  @include amll-type;
  position: relative;
  border-radius: var(--radius-lg);
  cursor: pointer;
  opacity: 0.38;
  outline: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transform-origin: var(--share-align) center;
  transition:
    opacity var(--duration-200, 200ms) var(--ease-out),
    scale var(--duration-150, 150ms) var(--ease-out);

  // Desktop highlight pill inset vertically by 4px so consecutive selected rows keep an airy
  // 8px gap without changing `offsetHeight` or shifting AMLL's in-place line alignment.
  &::before {
    content: "";
    position: absolute;
    inset: 4px 0;
    border-radius: var(--radius-lg);
    background-color: transparent;
    box-shadow: inset 0 1px 0 transparent;
    pointer-events: none;
    transition:
      background-color var(--duration-200, 200ms) var(--ease-out),
      box-shadow var(--duration-200, 200ms) var(--ease-out),
      opacity var(--duration-200, 200ms) var(--ease-out);
  }

  // Touch keeps :hover on the last tapped line, which then sits between states.
  @media (hover: hover) and (pointer: fine) {
    &:hover {
      opacity: 0.72;

      &::before {
        background-color: rgb(255 255 255 / 0.06);
      }
    }

    &.selected:hover::before {
      background-color: rgb(255 255 255 / 0.18);
    }
  }

  &:active {
    scale: 0.992;
  }

  &:focus-visible {
    opacity: 0.85;

    &::before {
      background-color: rgb(255 255 255 / 0.1);
      box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.35);
    }
  }

  &.selected {
    opacity: 1;

    &::before {
      background-color: rgb(255 255 255 / 0.13);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.12);
    }
  }
}

// A phone dims the player and centres the card over its actions.
.lyric-share:not(.desktop) {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: calc(var(--app-safe-area-top, 0px) + 56px) 24px
    calc(var(--app-safe-area-bottom, 0px) + 16px);

  &::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    background: rgb(0 0 0 / 0.35);
  }

  .dismiss {
    top: calc(var(--app-safe-area-top, 0px) + 8px);
    right: calc(var(--app-safe-area-right, 0px) + 8px);
  }

  // The image's shape at the least; shorter if the screen is.
  .column {
    position: relative;
    inset: auto;
    flex: 0 1 auto;
    width: min(100%, 400px);
    aspect-ratio: 4 / 5;
    min-height: 0;
    max-height: 100%;
    border-radius: var(--radius-lg);
    overflow: hidden;
    isolation: isolate;
    background: rgb(0 0 0 / 0.3);
    box-shadow:
      inset 0 0 0 1px rgb(255 255 255 / 0.1),
      0 16px 48px rgb(0 0 0 / 0.35);
    transition: opacity var(--duration-400) ease-out;
  }

  // Laid out but unseen while the line is still lifted, so it can be aimed at.
  &.phase-lift .column {
    opacity: 0;
  }

  .backdrop {
    position: absolute;
    inset: 0;
    z-index: -1;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity var(--duration-300) ease-out;

    &.shown {
      opacity: 1;
    }
  }

  .lines {
    mask-image: linear-gradient(
      transparent,
      #000 #{card(pad)},
      #000 calc(100% - #{card(gap)}),
      transparent
    );
  }

  .line {
    @include card-type;
    border-radius: 0;
    opacity: 0.4;

    &::before {
      display: none;
    }

    &:active {
      scale: none;
    }

    // Bright or dim, as the image will have it; no boxes.
    &.selected {
      opacity: 0.8;
      background-color: transparent;
    }
  }

  // The ghost stands in for it until it lands.
  &.phase-lift .line.origin,
  &.phase-fly .line.origin {
    opacity: 0;
  }

  // The twin covers it exactly, so it takes over at once; a fade would dip.
  &.phase-landing .line.origin {
    transition: none;
  }

  // The column is isolated, so this blends the lines onto the card's own backdrop
  // canvas rather than the player.
  .lines {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
  }
}

// Where AMLL drew the pressed line, in its type; `fly` moves it from there.
.ghost {
  @include amll-type;
  position: absolute;
  top: var(--share-top);
  left: var(--share-left);
  width: var(--share-width);
  box-sizing: border-box;
  z-index: 2;
  font-family: var(--share-font);
  font-weight: var(--share-weight);
  letter-spacing: var(--share-spacing);
  text-align: var(--share-align);
  transform-origin: top left;
  pointer-events: none;
}

// Positioned on the card's line by `fly`; starts on the ghost.
.twin {
  @include card-type;
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  opacity: 0;
  transform-origin: top left;
  pointer-events: none;
}

.foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  width: min(100%, 400px);
  margin-top: 16px;

  // Fill the row, but never below their own label; wrap instead.
  > * {
    flex: 1 0 auto;
  }
}
</style>

<style lang="scss" scoped src="./transition.scss"></style>
