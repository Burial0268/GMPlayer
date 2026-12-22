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
            @wheel.passive="userScrolled = true"
            @touchmove.passive="userScrolled = true"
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
          <!-- The image's footer: artwork, title and artist, the app mark. -->
          <div v-if="isMobile" class="meta">
            <img class="cover" :src="cover" alt="" />
            <div class="text">
              <div class="title">{{ song?.name }}</div>
              <div class="artist">{{ artists }}</div>
            </div>
            <div class="brand">
              <img src="/images/logo/favicon.png" alt="" />
              <span class="brand-name">GMPlayer</span>
            </div>
          </div>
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
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { animateMini } from "motion-v";
import type { GlobalThemeOverrides, NVirtualList } from "naive-ui";
import { CloseRound } from "@vicons/material";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import { lyricFontStack } from "@/utils/ui/fontStack";
import { CARD_METRICS } from "@/utils/lyrics/shareCard";
import type { LyricShareOrigin } from "@/composables/useLyricShare";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import ShareLineText from "./ShareLineText.vue";
import ShareStage from "./ShareStage.vue";
import { useShareActions } from "./useShareActions";
import { useShareBreaks } from "./useShareBreaks";
import { useShareCard } from "./useShareCard";
import { useShareContext, type ShareRow } from "./useShareContext";
import { useShareGeometry } from "./useShareGeometry";

const props = defineProps<{
  /** A still of the player's fluid background, when that is what it shows. */
  captureStill: () => Promise<HTMLCanvasElement | undefined>;
}>();

// LyricPlayer's lift: scale and ease.
const LIFT = 1.04;
const LIFT_EASE = [0.32, 0.72, 0, 1] as const;
const FLIGHT = 0.5;
// The mobile card's opacity for a selected line.
const CARD_SELECTED = 0.8;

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
const { unpickAll, song, cover, artists, close } = ctx;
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

const list = useTemplateRef<HTMLElement>("list");
const scroller = useTemplateRef<InstanceType<typeof NVirtualList>>("scroller");
const column = useTemplateRef<HTMLElement>("column");
const backdrop = useTemplateRef<HTMLCanvasElement>("backdrop");
const ghost = useTemplateRef<HTMLElement>("ghost");
const twin = useTemplateRef<HTMLElement>("twin");
const lineEls = new Map<number, HTMLElement>();
const setLineEl = (key: number, el: unknown) => {
  if (el instanceof HTMLElement) lineEls.set(key, el);
  else lineEls.delete(key);
};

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

let userScrolled = false;
const { metrics, liveOrigin } = useShareGeometry(ctx, { realign });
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

// Desktop: the pressed line opens selected and placed exactly where it was
// pressed, so the layer takes it over without it moving. Phone: it is placed a
// third of the way down the card, and flies there from where it was pressed. AMLL puts a line anywhere
// (centred at the end of a song, say), where a list would run out of content,
// so the list gets the room above and below that this takes. Sized from the
// estimate before the first scroll: vueuc picks its window from the last
// scroll it saw, so padding changed after a scroll renders the wrong rows.
// One line of slack covers the estimate, which near either end spans few lines.
// About a second at most; done once it has held for a few frames.
const SETTLE_FRAMES = 60;
const SETTLED_FRAMES = 3;
const pad = ref<[number, number]>([0, 0]);
// The pressed line stays hidden until it sits where it was pressed: AMLL's own,
// still on screen under the layer, covers it meanwhile.
const aligning = ref(false);
// Phone only: lifted where it was pressed, flying into the card, landed.
const phase = ref<"lift" | "fly" | "landing" | "done">("done");
const flying = computed(() => phase.value === "lift" || phase.value === "fly");
let settleRaf = 0;
let flyAnimations: Array<{ stop?: () => void }> = [];

function stopPendingMotion() {
  if (settleRaf) {
    cancelAnimationFrame(settleRaf);
    settleRaf = 0;
  }
  if (flyAnimations.length) {
    for (const anim of flyAnimations) anim.stop?.();
    flyAnimations = [];
  }
}

/** Room above and below the pressed line, so it can sit `target` px into the list. */
function padFor(target: number) {
  const size = rowFloor.value;
  const above = originIndex.value * size;
  const below = (rows.value.length - originIndex.value) * size;
  pad.value = [
    Math.max(0, target - above + size),
    Math.max(0, list.value!.clientHeight - target - below + size),
  ];
}

// A resize settled on desktop: back to where AMLL now has the pressed line.
function realign(origin: LyricShareOrigin) {
  if (!visible.value || isMobile.value || userScrolled || !list.value) return;
  const listTop = list.value.getBoundingClientRect().top;
  const target = origin.rect.top - listTop;
  padFor(target);
  void nextTick(() => {
    if (!visible.value || isMobile.value || userScrolled) return;
    stopPendingMotion();
    settle(listTop + target, 20);
  });
}

// Set before the layer's first render: rendered as "done" first, the measuring
// below resolves the card visible and its opacity transition then fades it out.
// The placing waits for that render, which lays the list out.
ctx.onOpen(async () => {
  stopPendingMotion();
  userScrolled = false;
  aligning.value = true;
  phase.value = isMobile.value ? "lift" : "done";
  await nextTick();
  if (!visible.value || !request.value || !list.value) return;
  cardUnit.value = list.value.clientWidth / CARD_METRICS.width;
  const listTop = list.value.getBoundingClientRect().top;
  const target = isMobile.value
    ? list.value.clientHeight / 3
    : request.value.origin.rect.top - listTop;
  padFor(target);
  await nextTick();
  if (!visible.value) return;
  scroller.value?.scrollTo({ index: originIndex.value });
  settle(listTop + target, SETTLE_FRAMES);
});
ctx.onHide(() => {
  stopPendingMotion();
  aligning.value = false;
});
ctx.onLeave(() => {
  stopPendingMotion();
  aligning.value = false;
  userScrolled = false;
  phase.value = "done";
  lineEls.clear();
});
onBeforeUnmount(() => {
  stopPendingMotion();
  lineEls.clear();
});

// vueuc renders a new window on the scroll event and measures its rows a frame
// later, which moves them; a long jump keeps measuring for a while. Re-aim each
// frame until the line has held still for a few, within a bound.
function settle(aim: number, left: number, still = 0) {
  settleRaf = requestAnimationFrame(() => {
    settleRaf = 0;
    const container = scroller.value?.getScrollContainer();
    if (!visible.value || !request.value || !container) {
      aligning.value = false;
      phase.value = "done";
      return;
    }
    const anchor = lineEls.get(originIndex.value);
    let moved = true;
    if (!anchor) scroller.value?.scrollTo({ index: originIndex.value });
    else {
      // Still lifted while it settles: aim the resting box, which shares the lifted one's centre.
      const box = anchor.getBoundingClientRect();
      const top = box.top + (box.height - anchor.offsetHeight) / 2;
      const delta = top - aim;
      moved = Math.abs(delta) > 0.5;
      if (moved) scroller.value?.scrollTo({ top: container.scrollTop + delta });
    }
    const held = moved ? 0 : still + 1;
    if (held < SETTLED_FRAMES && left > 1) settle(aim, left - 1, held);
    else {
      aligning.value = false;
      if (phase.value === "lift") fly();
    }
  });
}

// The ghost starts as AMLL left the line, lifted about AMLL's transform origin
// (expressed from its top-left corner, which the flight scales about), and ends
// on the card's line at the card's type size; the two cross-fade on landing.
const lift = computed(() => {
  const rect = request.value?.origin.rect;
  if (!rect) return [0, 0];
  const pivotX = setting.lyricsPosition === "center" ? rect.width / 2 : 0;
  return [pivotX * (1 - LIFT), (rect.height / 2) * (1 - LIFT)];
});
const liftTransform = computed(
  () => `translate(${lift.value[0]}px, ${lift.value[1]}px) scale(${LIFT})`,
);

function fly() {
  const el = ghost.value;
  const card = twin.value;
  const anchor = lineEls.get(originIndex.value);
  const origin = request.value?.origin;
  if (!el || !card || !anchor || !column.value || !origin) {
    phase.value = "done";
    return;
  }
  // Measured before the card starts growing in: these are its resting places.
  const [padTop, , , padLeft] = origin.padding.split(" ").map(Number.parseFloat);
  const style = getComputedStyle(anchor);
  const box = anchor.getBoundingClientRect();
  const cardLeft = Number.parseFloat(style.paddingLeft);
  const cardTop = Number.parseFloat(style.paddingTop);
  const scale = Number.parseFloat(style.fontSize) / origin.fontSize;
  const x = box.left + cardLeft - origin.rect.left - padLeft * scale;
  const y = box.top + cardTop - origin.rect.top - padTop * scale;
  // The twin rests on the card's line and starts on the lifted ghost, text start on text start.
  const twinScale = LIFT / scale;
  const twinX = origin.rect.left + lift.value[0] + LIFT * padLeft - twinScale * cardLeft - box.left;
  const twinY = origin.rect.top + lift.value[1] + LIFT * padTop - twinScale * cardTop - box.top;
  card.style.left = `${box.left}px`;
  card.style.top = `${box.top}px`;
  card.style.width = `${anchor.offsetWidth}px`;

  const duration = motionDuration(FLIGHT);
  const path = { duration, ease: LIFT_EASE };
  // While the line is still moving fast, so neither shape is seen standing still.
  const swap = { duration: duration * 0.4, delay: duration * 0.1 };
  phase.value = "fly";
  const animations = [
    animateMini(
      el,
      { transform: [liftTransform.value, `translate(${x}px, ${y}px) scale(${scale})`] },
      path,
    ),
    animateMini(el, { opacity: [1, 0] }, swap),
    animateMini(
      card,
      { transform: [`translate(${twinX}px, ${twinY}px) scale(${twinScale})`, "none"] },
      path,
    ),
    animateMini(card, { opacity: [0, CARD_SELECTED] }, swap),
    animateMini(
      column.value,
      { opacity: [0, 1], transform: ["translateY(24px) scale(0.92)", "none"] },
      path,
    ),
  ];
  flyAnimations = animations;
  void Promise.all(animations).then(async () => {
    if (flyAnimations === animations) flyAnimations = [];
    if (!visible.value || phase.value !== "fly") return;
    // The card's line takes over unfaded as the twin it matches leaves. Not a
    // frame later: this runs as animations update, before that frame's rAF
    // callbacks, so "landing" would never be styled and the line would fade in.
    phase.value = "landing";
    await nextTick();
    const line = lineEls.get(originIndex.value);
    if (line) void getComputedStyle(line).opacity;
    if (phase.value === "landing") phase.value = "done";
  });
}

// It opened where it was pressed, which may sit inside the top/bottom fade or under chrome.
function revealOrigin() {
  if (!visible.value || userScrolled) return;
  const anchor = lineEls.get(originIndex.value)?.getBoundingClientRect();
  const view = list.value?.getBoundingClientRect();
  if (!anchor || !view) return;
  const edgeMargin = isMobile.value ? 0 : Math.min(view.height * 0.1, 68);
  const topBound = view.top + edgeMargin;
  const bottomBound = view.bottom - edgeMargin;
  const offset = Math.max(0, anchor.bottom - bottomBound) || Math.min(0, anchor.top - topBound);
  const scrolled = scroller.value?.getScrollContainer()?.scrollTop ?? 0;
  if (offset) scroller.value?.scrollTo({ top: scrolled + offset, behavior: "smooth" });
}

// Runs synchronously during Vue's leave patch, before `useLayerPresentation`'s post watcher:
// making the leaving overlay inert and dropping `autofocus` ensures focus returns to the player
// and clicks pass straight through while the 250ms fade runs.
function beforeLeave(el: Element) {
  (el as HTMLElement).inert = true;
  el.querySelector("[autofocus]")?.removeAttribute("autofocus");
}

// A phone's layer gives way to a system back gesture by fading, as its exit does.
const layer = useTemplateRef<HTMLElement>("layer");
let previewFade: ReturnType<typeof animateMini> | undefined;
useBackPreview(() => {
  const el = layer.value;
  if (!el || !isMobile.value || !visible.value) return;
  previewFade?.cancel();
  let opacity = 1;
  return {
    move: (progress) => {
      opacity = 1 - progress * BACK_PREVIEW_DEPTH;
      el.style.opacity = String(opacity);
    },
    cancel: () => {
      el.style.removeProperty("opacity");
      previewFade = animateMini(
        el,
        { opacity: [opacity, 1] },
        { duration: motionDuration(layerMotion.content), ease: layerMotion.ease },
      );
      const fade = previewFade;
      void Promise.resolve(fade).then(() => {
        if (previewFade !== fade) return;
        fade.cancel();
        previewFade = undefined;
        el.style.removeProperty("opacity");
      });
    },
  };
});

// Inline opacity outranks the leave classes, so after a preview the exit is finished inline too.
function fadeFromPreview(el: Element) {
  const { style } = el as HTMLElement;
  if (style.opacity) style.opacity = "0";
}

function onLeaveCancelled(el: Element) {
  (el as HTMLElement).style.removeProperty("opacity");
  (el as HTMLElement).inert = false;
  list.value?.setAttribute("autofocus", "");
}

const leave = ctx.leave;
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
  // canvas rather than the player. The cover image stays source-over.
  .lines,
  .meta .text,
  .meta .brand-name {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
  }

  .meta {
    display: flex;
    align-items: center;
    gap: calc(28 * var(--card-unit));
    padding: card(gap) card(pad) card(pad);

    .cover {
      width: card(cover);
      height: card(cover);
      border-radius: calc(14 * var(--card-unit));
      object-fit: cover;
      box-shadow: 0 4px 12px rgb(0 0 0 / 0.3);
    }

    .text {
      flex: 1;
      min-width: 0;
    }

    .title,
    .artist {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .title {
      font-size: calc(38 * var(--card-unit));
      font-weight: 700;
      opacity: 0.8;
    }

    .artist {
      font-size: calc(30 * var(--card-unit));
      font-weight: 500;
      opacity: 0.7;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: calc(12 * var(--card-unit));
      font-size: calc(28 * var(--card-unit));
      font-weight: 600;
      opacity: 0.8;

      img {
        width: card(logo);
        height: card(logo);
      }
    }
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

// Apple Music's order: the pressed line is already lifted (LyricPlayer lifts
// it on a long press) and the player fades from around it. On desktop the
// other lines and the bars come in and the lifted line settles into its
// selection; on a phone the line flies into the card as the card comes in.
.lyric-share-enter-active {
  &::before,
  .foot,
  .stage,
  .dismiss {
    transition:
      opacity var(--duration-300) ease-out var(--duration-200),
      translate 0.45s cubic-bezier(0.32, 0.72, 0, 1) var(--duration-200);
  }

  &.desktop .line {
    transition:
      opacity var(--duration-300) ease-out var(--duration-150),
      scale var(--duration-400) cubic-bezier(0.32, 0.72, 0, 1) var(--duration-200);

    &::before {
      transition: opacity var(--duration-300) ease-out var(--duration-300);
    }
  }
}

.lyric-share-enter-from {
  &::before {
    opacity: 0;
  }

  .foot {
    opacity: 0;
    translate: 0 16px;
  }

  .stage {
    opacity: 0;
    translate: -16px 0;
  }

  .dismiss {
    opacity: 0;
  }

  &.desktop .line {
    opacity: 0;
  }

  &.desktop .line.origin {
    opacity: 1;
    scale: 1.04;

    &::before {
      opacity: 0;
    }
  }
}

// Until it is aligned; its enter transition runs on underneath, so it shows
// mid-lift, where AMLL's lifted line is.
.lyric-share.aligning .line.origin {
  visibility: hidden;
}

.lyric-share-leave-active {
  pointer-events: none;
  transition: opacity 0.25s ease-in;

  // 桌面淡出落在子元素上：根节点一带 opacity 就成了 stacking context，歌词列会先失去混合变暗再淡出。
  &.desktop {
    transition: none;

    > * {
      pointer-events: none;
      transition: opacity 0.25s ease-in;
    }
  }

  // A phone's card sinks back as it fades, the actions drop away under it.
  &:not(.desktop) {
    .column,
    .foot {
      transition:
        scale 0.25s ease-in,
        translate 0.25s ease-in;
    }
  }
}

.lyric-share-leave-to {
  opacity: 0;

  &.desktop {
    opacity: 1;

    > * {
      opacity: 0;
    }
  }

  &:not(.desktop) {
    .column {
      scale: 0.94;
    }

    .foot {
      translate: 0 16px;
    }
  }
}
</style>
