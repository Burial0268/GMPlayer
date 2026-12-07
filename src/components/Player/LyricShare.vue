<template>
  <n-config-provider abstract :theme-overrides="shareTheme">
    <!-- A page of the player, like its queue: it shows over the player's own background. -->
    <Transition
      name="lyric-share"
      appear
      :duration="{ enter: 650, leave: 250 }"
      @after-enter="revealOrigin"
      @before-leave="beforeLeave"
      @after-leave="leave"
      @leave-cancelled="onLeaveCancelled"
    >
      <div
        v-if="visible"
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
              <template #default="{ item: row }: { item: LineRow }">
                <div
                  :key="row.key"
                  :ref="(el) => setLineEl(row.key, el)"
                  v-memo="[
                    row.line,
                    isSelected(row.key),
                    row.key === originIndex,
                    isMobile,
                    desktopBreakKey,
                  ]"
                  :class="[
                    'line',
                    { selected: isSelected(row.key), origin: row.key === originIndex },
                  ]"
                  role="checkbox"
                  :aria-checked="isSelected(row.key)"
                  tabindex="0"
                  @click="toggle(row.key)"
                  @keydown.enter.space.prevent="toggle(row.key)"
                >
                  <!-- The card wraps as the image does; desktop keeps AMLL's units and
                       its breaks between them (`lyrics/lineBreak`). -->
                  <div v-if="isMobile" class="text">{{ row.line.text }}</div>
                  <div v-else class="text">
                    <template v-for="(units, r) in rowsOf(row)" :key="r">
                      <br v-if="r" />
                      <template v-for="(unit, u) in units" :key="u">
                        <template v-if="plainText || unit.isSpace">{{ unit.text }}</template>
                        <span v-else>{{ unit.text }}</span>
                      </template>
                    </template>
                  </div>
                  <div v-for="(sub, i) in row.line.subs" :key="i" class="sub">{{ sub }}</div>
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
            round
            secondary
            :loading="busyKey === 'copy-text'"
            :disabled="!picked.length || Boolean(busyKey)"
            @click="copyText"
          >
            <template #icon><n-icon :component="ContentCopyRound" /></template>
            {{ t("player.share.copy") }}
          </n-button>
          <n-button
            v-for="action in imageActions"
            :key="action.key"
            round
            v-bind="action.primary ? PRIMARY : SECONDARY"
            :loading="busyKey === action.key"
            :disabled="action.disabled || Boolean(busyKey)"
            :tag="action.href ? 'a' : 'button'"
            :href="action.href"
            :download="action.download"
            @click="action.run?.()"
          >
            <template #icon><n-icon :component="action.icon" /></template>
            {{ action.label }}
          </n-button>
        </footer>

        <!-- Desktop has the room to show the card as it will be shared, so there
             is no separate preview step. -->
        <aside v-if="!isMobile" class="stage">
          <div class="stage-inner">
            <header class="stage-head">
              <div class="stage-heading">
                <span class="stage-title">{{ t("player.share.title") }}</span>
                <span
                  :class="[
                    'stage-count',
                    { full: picked.length >= MAX_LINES, empty: !picked.length },
                  ]"
                >
                  {{ picked.length }} / {{ MAX_LINES }}
                </span>
              </div>
              <button
                type="button"
                :class="['stage-clear', { hidden: !picked.length }]"
                :disabled="!picked.length"
                :tabindex="picked.length ? 0 : -1"
                :aria-hidden="!picked.length"
                @click="clearSelection"
              >
                <n-icon size="15" :component="DeleteSweepRound" />
                <span>{{ t("player.share.clear") }}</span>
              </button>
            </header>

            <!-- Two canvases: each draw goes into the hidden one and fades in over
                 the other. The frame holds their place, so the buttons stay put. -->
            <div ref="frameRef" class="frame" role="img" :aria-label="t('player.share.image')">
              <canvas ref="cardA" :class="['card', { shown: front === 0 }]" />
              <canvas ref="cardB" :class="['card', { shown: front === 1 }]" />
              <div :class="['frame-empty', { shown: !picked.length }]" aria-live="polite">
                <div class="empty-icon">
                  <n-icon size="26" :component="FormatQuoteRound" />
                </div>
                <span class="empty-hint">{{
                  t("player.share.emptyHint", { max: MAX_LINES })
                }}</span>
              </div>
            </div>

            <div class="actions">
              <n-button
                class="action-btn"
                round
                secondary
                :loading="busyKey === 'copy-text'"
                :disabled="!picked.length || Boolean(busyKey)"
                @click="copyText"
              >
                <template #icon><n-icon :component="ContentCopyRound" /></template>
                {{ t("player.share.copyText") }}
              </n-button>
              <n-button
                v-for="action in imageActions"
                :key="action.key"
                :class="['action-btn', { 'is-primary': action.primary }]"
                round
                v-bind="action.primary ? PRIMARY : SECONDARY"
                :loading="busyKey === action.key"
                :disabled="action.disabled || Boolean(busyKey)"
                :tag="action.href ? 'a' : 'button'"
                :href="action.href"
                :download="action.download"
                @click="action.run?.()"
              >
                <template #icon><n-icon :component="action.icon" /></template>
                {{ action.label }}
              </n-button>
            </div>
          </div>
        </aside>
        <!-- The pressed line as AMLL lifted it, flying into its place in the card. -->
        <div
          v-if="isMobile && flying && originRow"
          ref="ghost"
          class="ghost"
          :style="{ transform: liftTransform }"
        >
          <div class="text">
            <template v-for="(units, r) in rowsOf(originRow)" :key="r">
              <br v-if="r" />
              <template v-for="(unit, u) in units" :key="u">
                <template v-if="plainText || unit.isSpace">{{ unit.text }}</template>
                <span v-else>{{ unit.text }}</span>
              </template>
            </template>
          </div>
          <div v-for="(sub, i) in originRow.line.subs" :key="i" class="sub">{{ sub }}</div>
        </div>
        <!-- The card's line, flying with the ghost and fading in over it: the two
             type sizes and wraps trade places in motion, not on top of each other. -->
        <div v-if="isMobile && flying && originRow" ref="twin" class="twin">
          <div class="text">{{ originRow.line.text }}</div>
          <div v-for="(sub, i) in originRow.line.subs" :key="i" class="sub">{{ sub }}</div>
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
import { DEFAULT_LYRIC_FONT, lyricFontStack } from "@/utils/ui/fontStack";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
  type Component,
} from "vue";
import { animateMini } from "motion-v";
import type { GlobalThemeOverrides, NVirtualList } from "naive-ui";
import {
  CloseRound,
  ContentCopyRound,
  DeleteSweepRound,
  DownloadRound,
  FormatQuoteRound,
  ImageRound,
  ShareRound,
} from "@vicons/material";
import { useI18n } from "vue-i18n";
import { musicStore, settingStore, siteStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import { balancedBreaks, lineUnits, type BreakUnit } from "@/utils/lyrics/lineBreak";
import { getTauri, isTauri } from "@/utils/tauri/core/runtime";
import { isMobileDevice } from "@/utils/tauri/platform/mobile";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import {
  measureLiveLyricOrigin,
  useLyricShare,
  type LyricShareOrigin,
} from "@/composables/useLyricShare";
import { useLayerNavigation } from "@/utils/navigation";
import { motionDuration } from "@/utils/navigation/motion";
import {
  CARD_METRICS,
  drawCardBackdrop,
  drawLyricCard,
  encodeLyricCard,
  loadCardAssets,
  type CardAssets,
  type LyricCardInput,
  type LyricShareLine,
} from "@/utils/lyrics/shareCard";

const props = defineProps<{
  /** A still of the player's fluid background, when that is what it shows. */
  captureStill: () => Promise<HTMLCanvasElement | undefined>;
}>();

const MAX_LINES = 5;
// LyricPlayer's lift: scale and ease.
const LIFT = 1.04;
const LIFT_EASE = [0.32, 0.72, 0, 1] as const;
const FLIGHT = 0.5;
// The mobile card's opacity for a selected line.
const CARD_SELECTED = 0.8;
const PRIMARY = { color: "#fff", textColor: "#111" };
const SECONDARY = { secondary: true };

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
const music = musicStore();
const setting = settingStore();
const site = siteStore();
const navigation = useLayerNavigation();
const { request, clear } = useLyricShare();

// The share commands are registered for mobile builds, the saver for desktop.
const inTauri = isTauri();
const isMobileApp = inTauri && isMobileDevice();
const canShareImage = isMobileApp || (!inTauri && typeof navigator.canShare === "function");
// Mobile WebViews have no image clipboard; the share sheet covers it there.
const canCopyImage = !isMobileApp && typeof ClipboardItem !== "undefined";

const { isMobile } = useResponsiveLayout();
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
const frameRef = useTemplateRef<HTMLElement>("frameRef");
const lineEls = new Map<number, HTMLElement>();
const setLineEl = (key: number, el: unknown) => {
  if (el instanceof HTMLElement) lineEls.set(key, el);
  else lineEls.delete(key);
};
// Up to five lines, in lyric order, not necessarily consecutive.
const picked = ref<number[]>([]);
const imageUrl = ref("");
const busyKey = ref<string | null>(null);
// The PNG of the card as last drawn; see `cardBlob`.
let imageBlob: Promise<Blob> | null = null;
// Taken once per opening: every card drawn from it then shows the same frame.
let still: Promise<HTMLCanvasElement | undefined> = Promise.resolve(undefined);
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

const visible = computed(() => navigation.playerShareVisible.value && Boolean(request.value));

// Every line AMLL shows as a row is selectable, `♪` and `……` included: the
// list mirrors the view. Background vocals ride inside their main line's row.
const usable = computed(() =>
  (request.value?.lines ?? []).flatMap((line, raw) => (line.isBG ? [] : [{ line, raw }])),
);
const lines = computed<LyricShareLine[]>(() =>
  usable.value.map(({ line }) => ({
    text: line.words.map((w) => w.word).join(""),
    subs: [line.translatedLyric, line.romanLyric].filter((s): s is string => Boolean(s?.trim())),
  })),
);
// The phone's card, in pixels per 1080-wide unit of the image; measured on opening.
const cardUnit = ref(0);

// Desktop geometry: tracks AMLL's live column via `measureLiveLyricOrigin` across window resizes
// and breakpoint flips so the share column stays aligned with the underlying lyrics when closing.
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
const openedViewport = ref({ w: window.innerWidth, h: window.innerHeight });
const openedOnMobile = ref(isMobile.value);
const liveOrigin = shallowRef<LyricShareOrigin | null>(null);
let userScrolled = false;
let remeasureRaf = 0;
let remeasureTimers: number[] = [];

function stopRemeasure() {
  if (remeasureRaf) {
    cancelAnimationFrame(remeasureRaf);
    remeasureRaf = 0;
  }
  if (remeasureTimers.length) {
    for (const id of remeasureTimers) window.clearTimeout(id);
    remeasureTimers = [];
  }
}

function sameOrigin(a: LyricShareOrigin | null, b: LyricShareOrigin): boolean {
  if (!a) return false;
  return (
    Math.abs(a.rect.left - b.rect.left) <= 0.5 &&
    Math.abs(a.rect.top - b.rect.top) <= 0.5 &&
    Math.abs(a.rect.width - b.rect.width) <= 0.5 &&
    Math.abs(a.fontSize - b.fontSize) <= 0.1 &&
    a.padding === b.padding
  );
}

function realignDesktopAfterResize(origin: LyricShareOrigin) {
  if (!visible.value || isMobile.value || userScrolled || !list.value) return;
  const listTop = list.value.getBoundingClientRect().top;
  const size = rowFloor.value;
  const target = origin.rect.top - listTop;
  const above = originIndex.value * size;
  const below = (lines.value.length - originIndex.value) * size;
  pad.value = [
    Math.max(0, target - above + size),
    Math.max(0, list.value.clientHeight - target - below + size),
  ];
  void nextTick(() => {
    if (!visible.value || isMobile.value || userScrolled) return;
    stopPendingMotion();
    settle(listTop + target, 20);
  });
}

function syncLiveOrigin(realign: boolean) {
  if (!visible.value || !request.value) return;
  const measured = measureLiveLyricOrigin(request.value.lineIndex);
  if (!measured) return;
  const changed = !sameOrigin(liveOrigin.value, measured);
  if (changed) liveOrigin.value = measured;
  if (realign && !isMobile.value) realignDesktopAfterResize(measured);
}

function scheduleRemeasure() {
  stopRemeasure();
  if (!visible.value || !request.value) return;
  // Immediate rAF tracks AMLL smoothly during drag; settle passes catch AMLL's ResizeObserver
  // and spring physics after dragging stops so closing lines up both horizontally and vertically.
  remeasureRaf = requestAnimationFrame(() => {
    remeasureRaf = 0;
    syncLiveOrigin(false);
  });
  remeasureTimers = [
    window.setTimeout(() => syncLiveOrigin(true), 180),
    window.setTimeout(() => syncLiveOrigin(true), 400),
  ];
}

const onViewportResize = () => {
  viewport.value = { w: window.innerWidth, h: window.innerHeight };
  if (visible.value) scheduleRemeasure();
};
onMounted(() => window.addEventListener("resize", onViewportResize));
onBeforeUnmount(() => {
  window.removeEventListener("resize", onViewportResize);
  drawRun++;
  stopPendingMotion();
  stopRemeasure();
  clearTimeout(linkTimer);
  cardObserver?.disconnect();
  cardObserver = undefined;
  lineEls.clear();
  clearImage();
  if (request.value) clear();
});

watch([isMobile, () => setting.playerStyle, () => setting.lyricsPosition], () => {
  if (visible.value) scheduleRemeasure();
});

const desktopMetrics = computed(() => {
  const live = liveOrigin.value;
  if (live && !isMobile.value) {
    return {
      stageWidth: live.rect.left,
      columnLeft: live.rect.left,
      columnWidth: live.rect.width,
      fontSize: live.fontSize,
      padding: live.padding,
      originTop: live.rect.top,
    };
  }
  const origin = request.value?.origin;
  const vw = viewport.value.w;
  const vh = viewport.value.h;
  const openW = openedViewport.value.w || vw || 1;
  const openH = openedViewport.value.h || vh || 1;
  if (!origin) {
    return {
      stageWidth: 0,
      columnLeft: 0,
      columnWidth: 0,
      fontSize: 24,
      padding: "0px",
      originTop: 0,
    };
  }
  const sx = vw / openW;
  const sy = vh / openH;
  const rawLeft = origin.rect.left * sx;
  const rawWidth = origin.rect.width * sx;

  if (isMobile.value) {
    return {
      stageWidth: rawLeft,
      columnLeft: rawLeft,
      columnWidth: rawWidth,
      fontSize: origin.fontSize,
      padding: origin.padding,
      originTop: origin.rect.top * sy,
    };
  }

  const resized = openedOnMobile.value || Math.abs(vw - openW) > 1;
  if (!resized) {
    return {
      stageWidth: rawLeft,
      columnLeft: rawLeft,
      columnWidth: rawWidth,
      fontSize: origin.fontSize,
      padding: origin.padding,
      originTop: origin.rect.top,
    };
  }

  // Fallback only when no live LyricPlayer is mounted (e.g. isolated harness): keep AMLL's
  // proportional column ratio instead of clamping it away from the player layout.
  const columnLeft = openedOnMobile.value ? vw * 0.4 : rawLeft;
  const rightMargin = openedOnMobile.value
    ? Math.max(16, Math.min(40, vw * 0.03))
    : Math.max(16, Math.min(48, vw - (origin.rect.left + origin.rect.width) * sx));
  const columnWidth = Math.max(260, vw - columnLeft - rightMargin);
  const widthScale = origin.rect.width > 0 ? columnWidth / origin.rect.width : 1;
  const fontScale = openedOnMobile.value ? 1 : Math.max(0.72, Math.min(1.15, widthScale));

  return {
    stageWidth: columnLeft,
    columnLeft,
    columnWidth,
    fontSize: origin.fontSize * fontScale,
    padding: origin.padding,
    originTop: origin.rect.top * sy,
  };
});

// vueuc renders `listHeight / itemSize + 1` rows from the window's start, so an
// estimate above any real row leaves the window short: the shortest a line can
// be, one text row (AMLL's 1.2 line height, the card's 1.25) plus its padding.
const rowFloor = computed(() => {
  if (isMobile.value) return cardUnit.value * (CARD_METRICS.main * 1.25 + CARD_METRICS.gap) || 24;
  const origin = liveOrigin.value ?? request.value?.origin;
  if (!origin) return 48;
  const [top, , bottom = top] = desktopMetrics.value.padding.split(" ").map(Number.parseFloat);
  return desktopMetrics.value.fontSize * 1.2 + top + bottom;
});

interface LineRow {
  key: number;
  line: LyricShareLine;
  words: AMLLLine["words"];
}
const rows = computed<LineRow[]>(() =>
  usable.value.map(({ line }, key) => ({ key, line: lines.value[key], words: line.words })),
);

// Lines break where AMLL breaks them. AMLL treats a lyric as plain text when no
// line has more than one word, and balances nothing without a segmenter.
const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;
const plainText = computed(() => (request.value?.lines ?? []).every((l) => l.words.length <= 1));
let measureCtx: CanvasRenderingContext2D | null = null;
// Recomputes when the desktop column width, scaled font, or padding changes during a live resize.
const desktopBreakKey = computed(() =>
  isMobile.value
    ? "m"
    : `${Math.round(desktopMetrics.value.columnWidth)}:${Math.round(desktopMetrics.value.fontSize * 10)}:${desktopMetrics.value.padding}`,
);
// Per opening & desktop measure, and only for the rows the list renders.
const breakCache = computed(
  () => (request.value, desktopBreakKey.value, new Map<number, BreakUnit[][]>()),
);
function canvasLyricFont() {
  const uiStack =
    getComputedStyle(document.documentElement).getPropertyValue("--font-family-ui").trim() ||
    "system-ui, sans-serif";
  const primary = setting.lyricFont || DEFAULT_LYRIC_FONT;
  return `"${primary}", ${uiStack}`;
}

function rowsOf(row: LineRow): BreakUnit[][] {
  const cached = breakCache.value.get(row.key);
  if (cached) return cached;
  const origin = liveOrigin.value ?? request.value?.origin;
  const units = segmenter ? lineUnits(row.words, plainText.value, segmenter) : [];
  let rowsOut = [units.length ? units : [{ text: row.line.text, isSpace: false }]];
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (segmenter && origin && measureCtx) {
    const padding = isMobile.value ? origin.padding : desktopMetrics.value.padding;
    const [, right = 0, , left = right] = padding.split(" ").map(Number.parseFloat);
    const fontSize = isMobile.value ? origin.fontSize : desktopMetrics.value.fontSize;
    const boxWidth = isMobile.value ? origin.rect.width : desktopMetrics.value.columnWidth;
    measureCtx.font = `${setting.lyricFontWeight} ${fontSize}px ${canvasLyricFont()}`;
    measureCtx.letterSpacing =
      setting.lyricLetterSpacing && setting.lyricLetterSpacing !== "normal"
        ? setting.lyricLetterSpacing
        : "0px";
    const widths = units.map((unit) => measureCtx!.measureText(unit.text).width);
    const breaks = balancedBreaks(units, widths, Math.max(80, boxWidth - left - right), segmenter);
    rowsOut = [0, ...breaks].map((start, i) => units.slice(start, breaks[i] ?? units.length));
  }
  breakCache.value.set(row.key, rowsOut);
  return rowsOut;
}
// A background line has no row of its own: take the main line before it.
const originIndex = computed(() => {
  const pressed = request.value?.lineIndex ?? 0;
  return usable.value.reduce((found, { raw }, i) => (raw <= pressed ? i : found), 0);
});
const originRow = computed<LineRow | undefined>(() => rows.value[originIndex.value]);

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
const ghost = useTemplateRef<HTMLElement>("ghost");
const twin = useTemplateRef<HTMLElement>("twin");
const column = useTemplateRef<HTMLElement>("column");
const backdrop = useTemplateRef<HTMLCanvasElement>("backdrop");
const backdropShown = ref(false);
// Before the layer's first render: rendered as "done" first, the measuring
// below resolves the card visible and its opacity transition then fades it out.
watch(visible, (shown) => {
  if (!shown) {
    drawRun++;
    stopPendingMotion();
    stopRemeasure();
    clearTimeout(linkTimer);
    aligning.value = false;
    busyKey.value = null;
    return;
  }
  stopPendingMotion();
  stopRemeasure();
  liveOrigin.value = null;
  userScrolled = false;
  aligning.value = true;
  phase.value = isMobile.value ? "lift" : "done";
});
watch(
  visible,
  async (shown) => {
    if (!shown || !request.value || !list.value) return;
    picked.value = [originIndex.value];
    openedViewport.value = { w: window.innerWidth, h: window.innerHeight };
    openedOnMobile.value = isMobile.value;
    front.value = -1;
    drawn.value = undefined;
    busyKey.value = null;
    backdropShown.value = false;
    clearImage();
    still = props.captureStill();
    assets = undefined;
    loadedFont = "";
    cardUnit.value = list.value.clientWidth / CARD_METRICS.width;
    if (isMobile.value) paintBackdrop();
    const size = rowFloor.value;
    const listTop = list.value.getBoundingClientRect().top;
    const target = isMobile.value
      ? list.value.clientHeight / 3
      : request.value.origin.rect.top - listTop;
    const above = originIndex.value * size;
    const below = (lines.value.length - originIndex.value) * size;
    pad.value = [
      Math.max(0, target - above + size),
      Math.max(0, list.value.clientHeight - target - below + size),
    ];
    await nextTick();
    if (!visible.value) return;
    scroller.value?.scrollTo({ index: originIndex.value });
    settle(listTop + target, SETTLE_FRAMES);
  },
  { flush: "post" },
);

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

// The card's background is the image's. A later theme or size change repaints
// without hiding it first, so the card does not flash empty.
function paintBackdrop() {
  run(async () => {
    const input = cardInput(await still);
    assets ??= loadCardAssets(input);
    const loaded = await assets;
    const canvas = backdrop.value;
    if (!canvas || !visible.value) return;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    drawCardBackdrop(
      input,
      loaded,
      canvas,
      h / w,
      (w * window.devicePixelRatio) / CARD_METRICS.width,
    );
    backdropShown.value = true;
  });
}

// A share layer restored from history (reload, forward) has nothing to show.
watch(
  () => navigation.playerShareVisible.value && !request.value,
  (stale) => stale && navigation.closeTop("share"),
  { immediate: true },
);

// It opened where it was pressed, which may sit inside the top/bottom fade or under chrome.
function revealOrigin() {
  if (!visible.value) return;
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

const close = () => navigation.closeTop("share");

// Runs synchronously during Vue's leave patch, before `useLayerPresentation`'s post watcher:
// making the leaving overlay inert and dropping `autofocus` ensures focus returns to the player
// and clicks pass straight through while the 250ms fade runs.
function beforeLeave(el: Element) {
  (el as HTMLElement).inert = true;
  el.querySelector("[autofocus]")?.removeAttribute("autofocus");
}

function onLeaveCancelled(el: Element) {
  (el as HTMLElement).inert = false;
  list.value?.setAttribute("autofocus", "");
}

function leave() {
  // If reopened while the previous instance was still fading out, this `@after-leave` belongs
  // to the retired DOM node — never wipe the active session.
  if (visible.value) return;
  drawRun++;
  stopPendingMotion();
  stopRemeasure();
  clearTimeout(linkTimer);
  front.value = -1;
  drawn.value = undefined;
  busyKey.value = null;
  backdropShown.value = false;
  aligning.value = false;
  liveOrigin.value = null;
  userScrolled = false;
  phase.value = "done";
  lineEls.clear();
  clear();
  clearImage();
}

// Any lines, up to five, kept in lyric order. Tapping a picked line drops it.
function toggle(index: number) {
  const current = picked.value;
  if (current.includes(index)) {
    picked.value = current.filter((i) => i !== index);
    return;
  }
  if (current.length >= MAX_LINES) {
    window.$message.warning(t("player.share.limit", { max: MAX_LINES }));
    return;
  }
  picked.value = [...current, index].sort((a, b) => a - b);
}

function clearSelection() {
  if (!picked.value.length) return;
  picked.value = [];
}

let cardObserver: ResizeObserver | undefined;
watch(list, (el, _, onCleanup) => {
  cardObserver?.disconnect();
  if (!el) return;
  const measure = () => {
    const next = el.clientWidth / CARD_METRICS.width;
    if (!next || Math.abs(next - cardUnit.value) <= 0.0001) return;
    cardUnit.value = next;
  };
  cardObserver = new ResizeObserver(measure);
  cardObserver.observe(el);
  onCleanup(() => cardObserver?.disconnect());
});

const layerStyle = computed(() => {
  const metrics = desktopMetrics.value;
  return {
    "--share-stage-width": `${metrics.stageWidth}px`,
    "--share-left": `${metrics.columnLeft}px`,
    "--share-top": `${metrics.originTop}px`,
    "--share-width": `${metrics.columnWidth}px`,
    "--share-font-size": `${metrics.fontSize}px`,
    "--share-padding": metrics.padding,
    "--card-unit": `${cardUnit.value}px`,
    ...Object.fromEntries(Object.entries(CARD_METRICS).map(([k, v]) => [`--card-${k}`, v])),
    "--share-font": lyricFontStack(setting.lyricFont),
    "--share-weight": setting.lyricFontWeight,
    "--share-spacing": setting.lyricLetterSpacing,
    "--share-align": setting.lyricsPosition === "center" ? "center" : "left",
  };
});
const isSelected = (index: number) => picked.value.includes(index);
const song = computed(() => music.getPlaySongData);
// PlayerCover's size, so the header shows an image that is already decoded.
const cover = computed(() => coverUrl(song.value?.album?.picUrl, 1024));
const artists = computed(() => (song.value?.artist ?? []).map((a) => a.name).join(" / "));
const fileName = computed(() => [song.value?.name, artists.value].filter(Boolean).join(" - "));
const selected = computed(() =>
  picked.value.flatMap((index) => {
    const line = lines.value[index];
    return line ? [line] : [];
  }),
);
const lyricText = computed(() =>
  selected.value.map((line) => [line.text, ...line.subs].join("\n")).join("\n"),
);

// Desktop draws the card straight into the preview as the selection changes,
// at the size it is shown; a phone's card is the live list itself. The full
// 1080-wide card is rasterised and encoded only when an action needs the PNG.
// A draw the selection has outrun is dropped.
const PREVIEW_WIDTH = 440;
const LINK_DELAY = 400;
const cardA = useTemplateRef<HTMLCanvasElement>("cardA");
const cardB = useTemplateRef<HTMLCanvasElement>("cardB");
const front = ref(-1);
let assets: Promise<CardAssets> | undefined;
let loadedFont = "";
const drawn = shallowRef<{ input: LyricCardInput; assets: CardAssets }>();
let drawRun = 0;
let linkTimer = 0;
watch(
  [
    visible,
    selected,
    isMobile,
    () => site.songPicColor,
    () => setting.immersivePlayer,
    () => setting.lyricFont,
    cardUnit,
  ],
  ([shown, chosen, mobile]) => {
    if (!shown) return;
    if (loadedFont !== setting.lyricFont) {
      assets = undefined;
      loadedFont = setting.lyricFont;
    }
    const current = ++drawRun;
    if (!chosen.length) {
      // Nothing selected: nothing to preview or share.
      clearTimeout(linkTimer);
      clearImage();
      front.value = -1;
      drawn.value = undefined;
      return;
    }
    run(async () => {
      const input = cardInput(await still);
      assets ??= loadCardAssets(input);
      const loaded = await assets;
      if (current !== drawRun) return;
      if (!mobile) {
        const target = front.value === 0 ? cardB.value : cardA.value;
        if (!target) return;
        const displayWidth = Math.max(PREVIEW_WIDTH, frameRef.value?.clientWidth ?? 0);
        const scale = Math.min(1, (displayWidth * window.devicePixelRatio) / CARD_METRICS.width);
        drawLyricCard(input, loaded, target, scale);
        front.value = target === cardA.value ? 0 : 1;
      }
      clearImage();
      drawn.value = { input, assets: loaded };
      // The browser saves through a link, which needs its URL before the click;
      // made once the selection settles, not per tap.
      if (inTauri) return;
      clearTimeout(linkTimer);
      linkTimer = window.setTimeout(
        () =>
          run(async () => {
            const url = URL.createObjectURL(await cardBlob());
            if (current === drawRun) imageUrl.value = url;
            else URL.revokeObjectURL(url);
          }),
        LINK_DELAY,
      );
    });
  },
);

watch(
  [visible, isMobile, () => site.songPicColor, () => setting.immersivePlayer, cardUnit],
  ([shown, mobile]) => {
    if (shown && mobile) paintBackdrop();
  },
);

/** The PNG being shared: the last draw, at full size. */
function cardBlob(): Promise<Blob> {
  if (!imageBlob && drawn.value) {
    const { input, assets: loaded } = drawn.value;
    imageBlob = encodeLyricCard(drawLyricCard(input, loaded), input, loaded);
  }
  return imageBlob!;
}

async function run(task: () => Promise<unknown>) {
  try {
    await task();
  } catch (error) {
    console.error("[lyricShare]", error);
    window.$message.error(t("player.share.failed"));
  }
}

async function runAction(key: string, task: () => Promise<unknown>) {
  if (busyKey.value) return;
  busyKey.value = key;
  try {
    await run(task);
  } finally {
    if (busyKey.value === key) busyKey.value = null;
  }
}

const copyText = () =>
  runAction("copy-text", async () => {
    await navigator.clipboard.writeText(lyricText.value);
    window.$message.success(t("general.message.copySuccess"));
  });

const cardInput = (backdrop?: HTMLCanvasElement): LyricCardInput => ({
  lines: selected.value,
  title: song.value?.name ?? "",
  artist: artists.value,
  coverSrc: coverUrl(song.value?.album?.picUrl, 512),
  backdrop,
  themeRgb: site.songPicColor,
  immersive: setting.immersivePlayer,
  fontFamily: canvasLyricFont(),
  brand: "GMPlayer",
  logoSrc: "/images/logo/favicon.png",
});

function clearImage() {
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
  imageUrl.value = "";
  imageBlob = null;
}

const copyImage = () =>
  runAction("copy", async () => {
    // The promise, not the blob: awaiting the encode first would spend the click's activation.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": cardBlob() })]);
    window.$message.success(t("general.message.copySuccess"));
  });

const nativeImageCall = async (cmd: string) =>
  getTauri()!.core.invoke<boolean | null>(
    cmd,
    new Uint8Array(await (await cardBlob()).arrayBuffer()),
    {
      headers: { "x-share": new URLSearchParams({ name: fileName.value }).toString() },
    },
  );

const saveImage = () =>
  runAction("save", async () => {
    if (await nativeImageCall("share_save_image")) {
      window.$message.success(t("player.share.saved"));
    }
  });

const shareImage = () =>
  runAction("share", async () => {
    if (isMobileApp) {
      await nativeImageCall("share_image");
      return;
    }
    const file = new File([await cardBlob()], `${fileName.value || "lyrics"}.png`, {
      type: "image/png",
    });
    await navigator.share({ files: [file] }).catch(ignoreAbort);
  });

interface ImageAction {
  key: string;
  label: string;
  icon: Component;
  primary?: boolean;
  run?: () => void;
  /** The browser saves through a plain download link; Tauri goes through a native dialog. */
  href?: string;
  disabled?: boolean;
  download?: string;
}
const imageActions = computed(() => {
  const save = t("player.share.saveImage");
  // Nothing to act on before the first draw, nor to link before its encode.
  const disabled = !drawn.value;
  const actions: ImageAction[] = [];
  if (canCopyImage) {
    actions.push({
      key: "copy",
      label: t("player.share.copyImage"),
      icon: ImageRound,
      run: copyImage,
      disabled,
    });
  }
  if (!inTauri) {
    const download = `${fileName.value || "lyrics"}.png`;
    actions.push({
      key: "save",
      label: save,
      icon: DownloadRound,
      primary: !canShareImage,
      href: imageUrl.value,
      download,
      disabled: !imageUrl.value,
    });
  } else if (!isMobileApp) {
    actions.push({
      key: "save",
      label: save,
      icon: DownloadRound,
      primary: true,
      run: saveImage,
      disabled,
    });
  }
  if (canShareImage) {
    actions.push({
      key: "share",
      label: t("player.share.share"),
      icon: ShareRound,
      primary: true,
      run: shareImage,
      disabled,
    });
  }
  return actions;
});

// Dismissing the browser share sheet rejects with AbortError; that is not a failure.
function ignoreAbort(error: unknown) {
  if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
}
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
  right: clamp(16px, 2.2vw, 28px);
  z-index: 1;
}

// Everything left of the lyrics column.
.stage {
  position: absolute;
  top: var(--app-safe-area-top, 0px);
  bottom: var(--app-safe-area-bottom, 0px);
  left: 0;
  width: var(--share-stage-width);
  box-sizing: border-box;
  padding: clamp(24px, 4.5vh, 48px) clamp(16px, 3vw, 44px);
  display: flex;
  align-items: center;
  justify-content: center;
  container-type: inline-size;

  // Hugs the 4:5 card vertically (capped by viewport height) so header, card, and actions
  // stay visually bound as one centred unit instead of drifting to top/bottom edges.
  .stage-inner {
    width: 100%;
    max-width: 440px;
    height: min(100%, calc(min(100cqw, 440px) * 1.28 + 132px));
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: clamp(12px, 2vh, 18px);
  }

  .stage-head {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    padding: 0 2px;
    box-sizing: border-box;
  }

  .stage-heading {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .stage-title {
    font-size: var(--font-size-body);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: rgb(255 255 255 / 0.92);
    white-space: nowrap;
  }

  .stage-count {
    flex: 0 0 auto;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: rgb(255 255 255 / 0.1);
    font-size: var(--font-size-caption);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    color: rgb(255 255 255 / 0.8);
    transition:
      background-color var(--duration-200) var(--ease-out),
      color var(--duration-200) var(--ease-out);

    &.empty {
      background: rgb(255 255 255 / 0.06);
      color: rgb(255 255 255 / 0.48);
    }

    &.full {
      background: rgb(255 255 255 / 0.2);
      color: #fff;
    }
  }

  .stage-clear {
    appearance: none;
    border: none;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    background: transparent;
    color: rgb(255 255 255 / 0.64);
    font: inherit;
    font-size: var(--font-size-footnote);
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      opacity var(--duration-150) var(--ease-out),
      background-color var(--duration-150) var(--ease-out),
      color var(--duration-150) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: rgb(255 255 255 / 0.12);
        color: #fff;
      }
    }

    &:active:not(:disabled) {
      transform: scale(0.95);
    }

    &:focus-visible {
      outline: 2px solid rgb(255 255 255 / 0.65);
      outline-offset: 2px;
    }

    &.hidden {
      opacity: 0;
      pointer-events: none;
    }
  }

  .frame {
    position: relative;
    flex: 1;
    min-height: 0;
    width: 100%;
    container-type: size;
  }

  // Stacked and centred at their own aspect ratio; the shown one fades in over the other.
  .card {
    position: absolute;
    inset: 0;
    margin: auto;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    border-radius: var(--radius-lg);
    outline: 1px solid rgb(255 255 255 / 0.14);
    outline-offset: -1px;
    box-shadow:
      0 24px 64px rgb(0 0 0 / 0.46),
      0 6px 20px rgb(0 0 0 / 0.28);
    opacity: 0;
    transform: scale(0.985);
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform 240ms var(--ease-out);

    &.shown {
      opacity: 1;
      transform: scale(1);
    }
  }

  // Matches the 4:5 card footprint so clearing the last line never collapses the stage into a void.
  .frame-empty {
    position: absolute;
    inset: 0;
    margin: auto;
    width: min(100cqw, calc(100cqh * 0.8), 440px);
    aspect-ratio: 4 / 5;
    border-radius: var(--radius-lg);
    background: linear-gradient(180deg, rgb(255 255 255 / 0.08) 0%, rgb(255 255 255 / 0.04) 100%);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      inset 0 0 0 1px rgb(255 255 255 / 0.1),
      0 20px 56px rgb(0 0 0 / 0.26);
    -webkit-backdrop-filter: blur(16px) saturate(140%);
    backdrop-filter: blur(16px) saturate(140%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
    color: rgb(255 255 255 / 0.72);
    opacity: 0;
    transform: scale(0.985);
    pointer-events: none;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform 240ms var(--ease-out);

    .empty-icon {
      width: 48px;
      height: 48px;
      border-radius: 50%;
      background: rgb(255 255 255 / 0.09);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.14);
      display: grid;
      place-items: center;
      color: rgb(255 255 255 / 0.78);
    }

    .empty-hint {
      max-width: 220px;
      font-size: var(--font-size-footnote);
      line-height: 1.5;
    }

    &.shown {
      opacity: 1;
      transform: scale(1);
    }
  }

  .actions {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px;

    .action-btn {
      white-space: nowrap;
      --n-height: 36px;
      --n-padding: 0 16px;
      --n-font-size: 13.5px;
      transition:
        transform var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out),
        opacity var(--duration-150) var(--ease-out);

      &:active:not(:disabled) {
        transform: scale(0.96);
      }

      &.is-primary {
        box-shadow: 0 6px 20px rgb(0 0 0 / 0.24);
      }

      &:not(.is-primary) {
        -webkit-backdrop-filter: blur(14px) saturate(140%);
        backdrop-filter: blur(14px) saturate(140%);
        box-shadow:
          inset 0 1px 0 rgb(255 255 255 / 0.14),
          inset 0 0 0 1px rgb(255 255 255 / 0.1);
      }
    }
  }

  // Narrow desktop / split-screen stage: 2-column grid (odd last button spans full width),
  // avoiding ragged wrapping or stacked full-width buttons on web.
  @container (max-width: 360px) {
    .stage-head {
      gap: 8px;
    }

    .stage-title {
      font-size: var(--font-size-body);
    }

    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;

      .action-btn {
        width: 100%;
        --n-padding: 0 12px;
        --n-height: 34px;
        --n-font-size: 13px;

        &:last-child:nth-child(odd) {
          grid-column: 1 / -1;
        }
      }
    }
  }
}

// Compact height (short desktop windows & landscape tablets/phones falling into desktop layout).
@media (max-height: 560px) {
  .lyric-share.desktop {
    .stage {
      padding: 14px clamp(14px, 2.5vw, 28px);

      .stage-inner {
        gap: 10px;
      }

      .stage-head {
        min-height: 26px;
      }

      .stage-title {
        font-size: var(--font-size-body);
      }

      .actions {
        gap: 6px;

        .action-btn {
          --n-height: 30px;
          --n-padding: 0 12px;
          --n-font-size: 12px;
        }
      }
    }

    .dismiss {
      top: calc(var(--app-safe-area-top, 0px) + 10px);
      right: 12px;
    }
  }
}

// AMLL's type (`lyricMainLine` 1em / 1.2, `lyricSubLine` 0.5em / 1.5), and its
// word layout: the desktop list and the line flying into the phone's card.
@mixin amll-type {
  padding: var(--share-padding);
  font-size: var(--share-font-size);

  .text {
    line-height: 1.2;

    // AMLL's `lyricMainLine > span`: a word never breaks, a line breaks between words.
    > span {
      display: inline-block;
      white-space: pre-wrap;
      vertical-align: bottom;
    }
  }

  .sub {
    font-size: 0.5em;
    line-height: 1.5;
    opacity: 0.75;
  }
}

// A length in the image's 1080-wide units, at the phone card's size.
@function card($name) {
  @return calc(var(--card-#{$name}) * var(--card-unit));
}

// The image's type: 800 at its main size, wrapped anywhere a word must break.
@mixin card-type {
  padding: calc(#{card(gap)} / 2) card(pad);
  font-family: var(--share-font), system-ui, sans-serif;
  font-size: card(main);
  font-weight: 700;
  letter-spacing: normal;
  text-align: left;

  .text {
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .sub {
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
    right: 8px;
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
