<template>
  <div
    ref="pagesRef"
    :class="['mobile-pages', { 'queue-open': queueOpen, 'queue-shown': queueShown, tinted }]"
    :style="{
      '--mobile-lyric-controls-height': `${lyricControlsHeight}px`,
    }"
  >
    <div class="mobile-player-page">
      <div class="mobile-player-content">
        <div class="mobile-full-ui">
          <!-- AMLL .thumb — 抽屉把手 -->
          <Motion
            class="mobile-thumb"
            :style="handleUiMotionStyle"
            @click="handleThumbClick"
            @touchstart.passive="handlePlayerTouchStart"
            @touchmove.passive="handlePlayerTouchMove"
            @touchend.passive="handlePlayerTouchEnd"
            @touchcancel="handlePlayerTouchCancel"
          >
            <div class="handle-bar"></div>
          </Motion>

          <!-- AMLL .lyricLayout — Layer 2: 紧凑封面信息 + 歌词 -->
          <div
            :ref="readsQueueProgress"
            data-navigation-layer="lyrics-player"
            :class="[
              'mobile-lyric-layout',
              { active: activeMobileLayer === 2, 'controls-visible': lyricControlsVisible },
            ]"
          >
            <div
              v-if="hasLyrics"
              class="mobile-lyric"
              @touchmove.capture.passive="revealLyricControls"
              @wheel.capture.passive="handleLyricWheel"
            >
              <Motion class="mobile-lyric-inner" :style="contentUiMotionStyle">
                <RollingLyrics
                  @mouseenter="$emit('lrcMouseEnter')"
                  @mouseleave="$emit('lrcAllLeave')"
                  @lrcTextClick="$emit('lrcTextClick', $event)"
                  class="mobile-lyrics"
                />
                <LyricOffsetControl class="mobile-lyric-offset" />
              </Motion>
            </div>
            <div
              v-else
              class="no-lyrics"
              @touchmove.capture.passive="revealLyricControls"
              @wheel.capture.passive="handleLyricWheel"
            >
              <Motion v-if="lyricsPending" class="mobile-ui-empty" :style="contentUiMotionStyle">
                <n-spin size="small" stroke="var(--main-cover-color)" />
              </Motion>
            </div>
            <!-- Apple Music's translate button: floats over the lyrics' foot, shown with the controls. -->
            <LyricLayersButton
              v-if="hasLyrics"
              class="mobile-transl-toggle"
              placement="top-start"
              :inert="!lyricControlsVisible"
              @update:show="onControlMenuShow"
              @focusin="clearLyricControlsTimer"
              @focusout="scheduleLyricControlsHide"
            />
          </div>

          <!-- Lyrics pass under the header blurred, not sharp. Outside the lyric layer: inside its
               plus-lighter group the backdrop is the lyrics on nothing, and the blur would only
               lay a soft copy over the sharp lines. Out here it is the whole page, so it covers. -->
          <div :class="['mobile-lyric-backdrop', { active: lyricsShown }]" aria-hidden="true"></div>

          <!-- AMLL .smallControls — Layer 2's header, its own plus-lighter group above the band.
               The queue's too: Layer 1 shrinks into it as the queue rises. -->
          <div class="mobile-lyric-header">
            <div class="mobile-phony-small-cover mobile-cover-slot" ref="phonySmallCoverRef"></div>
            <div :ref="readsQueueProgress" class="mobile-small-controls">
              <Motion class="mobile-small-controls-inner" :style="smallControlsMotionStyle">
                <div ref="smallSongInfoRef" class="mobile-song-info">
                  <Motion as-child :style="titleRealStyle">
                    <div class="name-wrapper">
                      <div class="name" :class="{ 'is-marquee': isNameOverflow }">
                        <span class="name-inner name-measure">{{
                          songName || $t("other.noSong")
                        }}</span>
                        <OverflowMarquee
                          v-if="isNameOverflow"
                          class="mobile-name-marquee"
                          :speed="36"
                        >
                          <span class="mobile-name-marquee-content">
                            {{ songName || $t("other.noSong") }}
                          </span>
                        </OverflowMarquee>
                      </div>
                    </div>
                  </Motion>
                  <div
                    :class="[
                      'artists',
                      { 'text-hidden': artistsMetrics, 'is-shared': artistsMetrics },
                    ]"
                    v-if="artistList.length"
                  >
                    <OverflowMarquee v-if="!artistsMetrics" :speed="32">{{
                      artistNames
                    }}</OverflowMarquee>
                    <template v-else>{{ artistNames }}</template>
                  </div>
                </div>
                <!-- In the queue, shuffle and repeat take the place of star and more. Personal FM
                     has no modes, so it keeps them. -->
                <div :ref="readsQueueProgress" class="mobile-header-tools">
                  <QueueModeButtons
                    v-if="!music.getPersonalFmMode"
                    class="mobile-header-modes"
                    :inert="!queueOpen"
                  />
                  <div class="mobile-header-actions" :inert="queueOpen && !music.getPersonalFmMode">
                    <n-icon
                      v-button
                      :aria-label="
                        $t(
                          music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id)
                            ? 'player.controls.unlike'
                            : 'player.controls.like',
                        )
                      "
                      size="24"
                      :component="
                        music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id)
                          ? StarRound
                          : StarBorderRound
                      "
                      @click.stop="
                        music.getPlaySongData &&
                        (music.getSongIsLike(music.getPlaySongData.id)
                          ? music.changeLikeList(music.getPlaySongData.id, false)
                          : music.changeLikeList(music.getPlaySongData.id, true))
                      "
                    />
                    <n-icon
                      v-button
                      :aria-label="$t('player.controls.more')"
                      size="24"
                      :component="MoreVertRound"
                      @click.stop="$emit('openMenu')"
                    />
                  </div>
                </div>
              </Motion>
            </div>
          </div>

          <!-- AMLL .noLyricLayout — Layer 1: 大封面 + 歌曲信息 + controls -->
          <div :class="['mobile-cover-layout', { 'lyric-layer': activeMobileLayer === 2 }]">
            <div class="mobile-phony-big-cover mobile-cover-slot" ref="phonyBigCoverRef"></div>
            <!-- Over the lyrics they come and go; under the queue they stay, as Apple Music's do. -->
            <div
              :class="[
                'mobile-big-controls',
                { 'lyric-controls-visible': lyricControlsVisible || queueOpen },
              ]"
              :inert="controlsHidden"
              :aria-hidden="controlsHidden"
            >
              <div class="mobile-big-controls-inner" :style="contentShellStyle">
                <!-- 歌曲信息（展开） -->
                <div
                  :ref="readsQueueProgress"
                  class="mobile-song-info-row"
                  :inert="activeMobileLayer === 2 || queueOpen"
                  :aria-hidden="activeMobileLayer === 2 || queueOpen"
                >
                  <div ref="bigSongInfoRef" class="mobile-song-info">
                    <Motion as-child :style="titleRealStyle">
                      <div class="name-wrapper" ref="nameWrapperRef">
                        <div
                          class="name"
                          ref="nameTextRef"
                          :class="{ 'is-marquee': isNameOverflow }"
                        >
                          <span class="name-inner name-measure">{{
                            songName || $t("other.noSong")
                          }}</span>
                          <OverflowMarquee
                            v-if="isNameOverflow"
                            class="mobile-name-marquee"
                            :speed="36"
                          >
                            <span class="mobile-name-marquee-content">
                              {{ songName || $t("other.noSong") }}
                            </span>
                          </OverflowMarquee>
                        </div>
                      </div>
                    </Motion>
                    <div
                      :class="[
                        'artists',
                        { 'text-hidden': artistsMetrics, 'is-shared': artistsMetrics },
                      ]"
                      v-if="artistList.length"
                    >
                      <OverflowMarquee v-if="!artistsMetrics" :speed="32">{{
                        artistNames
                      }}</OverflowMarquee>
                      <template v-else>{{ artistNames }}</template>
                    </div>
                  </div>
                  <div class="mobile-header-actions">
                    <n-icon
                      v-button
                      :aria-label="
                        $t(
                          music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id)
                            ? 'player.controls.unlike'
                            : 'player.controls.like',
                        )
                      "
                      size="calc(24 * var(--mobile-px))"
                      :component="
                        music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id)
                          ? StarRound
                          : StarBorderRound
                      "
                      @click.stop="
                        music.getPlaySongData &&
                        (music.getSongIsLike(music.getPlaySongData.id)
                          ? music.changeLikeList(music.getPlaySongData.id, false)
                          : music.changeLikeList(music.getPlaySongData.id, true))
                      "
                    />
                    <n-icon
                      v-button
                      :aria-label="$t('player.controls.more')"
                      size="calc(24 * var(--mobile-px))"
                      :component="MoreVertRound"
                      @click.stop="$emit('openMenu')"
                    />
                  </div>
                </div>
                <div
                  ref="playbackControlsRef"
                  class="mobile-controls-motion"
                  @pointerdown.capture="holdLyricControls"
                  @click.capture="scheduleLyricControlsHide"
                  @focusin="clearLyricControlsTimer"
                  @focusout="scheduleLyricControlsHide"
                >
                  <!-- 进度条 -->
                  <div class="mobile-progress">
                    <BouncingSlider
                      :value="music.getPlaySongTime.currentTime || 0"
                      :min="0"
                      :max="music.getPlaySongTime.duration || 1"
                      :is-playing="music.getPlayState"
                      :buffered="music.bufferedTime"
                      :transition-phase="autoMixBarPhase"
                      @update:value="handleProgressSeek"
                    />
                    <div class="time-display">
                      <span>{{ elapsedLabel }}</span>
                      <QualityBadge :transitioning="autoMixTransitioning" />
                      <span>{{ remainingTime }}</span>
                    </div>
                  </div>
                  <!-- 控制按钮 + 音量 -->
                  <MobileControls @toComment="$emit('toComment')" />
                  <!-- Apple Music's bottom bar: lyrics and queue are toggles, and each goes
                       straight to its page from the other. -->
                  <div class="mobile-bottom-bar">
                    <button
                      type="button"
                      :aria-pressed="lyricsShown"
                      :disabled="!hasLyrics && !lyricsPending"
                      :aria-label="$t('player.controls.lyrics')"
                      @click.stop="$emit('switchLayer')"
                    >
                      <component :is="lyricsShown ? IconLyricsOn : IconLyricsOff" />
                    </button>
                    <OutputDeviceButton v-if="nativeOutput" @update:show="onControlMenuShow" />
                    <button
                      type="button"
                      :aria-pressed="queueOpen"
                      :aria-label="$t('general.name.playlists')"
                      @click.stop="queueOpen ? $emit('closeQueue') : $emit('openQueue')"
                    >
                      <component :is="queueOpen ? IconPlaylistOn : IconPlaylistOff" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Single visible album layer. The cover slots above are measurement anchors only. -->
        <MobileCoverFrame
          :visible="albumLayerVisible"
          :motionStyle="albumLayerStyle"
          :coverUrl="coverImageUrl500"
          :incomingCoverUrl="incomingCoverUrl"
          :layoutTransition="layoutTransition"
          :layoutDependency="mobileLayer"
          :layoutEnabled="false"
          :layoutId="null"
          :borderRadius="12"
          :shrunk="coverShrunk"
          :dimmed="coverShrunk && music.getLoadingState"
          interactive
          @click="handleCoverClick"
          @touchstart.passive="handlePlayerTouchStart"
          @touchmove.passive="handlePlayerTouchMove"
          @touchend.passive="handlePlayerTouchEnd"
          @touchcancel="handlePlayerTouchCancel"
        />

        <!-- 唯一可见的歌名：和封面一样不受两层布局的裁剪，从 mini 条的歌名位置缩放到各层的
             歌名位置并留在那里；两层里真实的歌名只用来量位置，不显示。 -->
        <Motion
          v-if="titleMetrics"
          class="mobile-title-frame"
          aria-hidden="true"
          :style="titleFrameStyle"
        >
          <!-- A song change (an AutoMix switch included) fades the old name out, then the new in. -->
          <Transition name="automix-meta" mode="out-in">
            <div :key="songName" class="title-name">
              <OverflowMarquee v-if="!textTravelling" class="title-marquee" :speed="36">
                <span class="title-marquee-content">{{ songName || $t("other.noSong") }}</span>
              </OverflowMarquee>
              <template v-else>{{ songName || $t("other.noSong") }}</template>
            </div>
          </Transition>
        </Motion>

        <!-- 歌手行同理，只在 mini 条显示的是歌手（不是歌词）时共享。 -->
        <Motion
          v-if="artistsMetrics"
          class="mobile-artists-frame"
          aria-hidden="true"
          :style="artistsFrameStyle"
        >
          <Transition name="automix-meta" mode="out-in">
            <div :key="artistNames" class="artists-line">
              <OverflowMarquee v-if="!textTravelling">{{ artistNames }}</OverflowMarquee>
              <template v-else>{{ artistNames }}</template>
            </div>
          </Transition>
        </Motion>
      </div>
    </div>

    <!-- 移动端待播清单 — under the header Layer 1 shrinks into, above the controls, which stay. -->
    <div
      :ref="readsQueueProgress"
      class="mobile-queue-layout"
      data-navigation-layer="queue-player"
      :inert="!queueOpen"
      :style="contentShellStyle"
      @touchstart.passive="handleQueueTouchStart"
      @touchmove="handleQueueTouchMove"
      @touchend.passive="handleQueueTouchEnd"
      @touchcancel="handleQueueTouchCancel"
    >
      <div class="mobile-queue-panel">
        <PlayerQueueList
          v-if="music.getPlaylists.length"
          ref="queueListRef"
          class="mobile-queue-list"
          row-prefix="mobile-queue"
          :now-playing="false"
          @scroll="handleQueueScroll"
        />
        <div class="queue-empty" v-else>
          {{ $t("other.playlistEmpty") }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import { MoreVertRound, StarBorderRound, StarRound } from "@vicons/material";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { animate, Motion, type MotionValue } from "motion-v";
import { musicStore } from "@/store";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { touchById } from "@/utils/ui/trackedTouch";
import { useLayerNavigation } from "@/utils/navigation";
import { getRemainingTime } from "@/utils/timeTools";
import { layerMotion } from "@/utils/navigation/motion";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import RollingLyrics from "../RollingLyrics.vue";
import BouncingSlider from "../BouncingSlider.vue";
import MobileControls from "./MobileControls.vue";
import MobileCoverFrame from "./MobileCoverFrame.vue";
import LyricOffsetControl from "./LyricOffsetControl.vue";
import IconLyricsOff from "../icons/IconLyricsOff.vue";
import IconLyricsOn from "../icons/IconLyricsOn.vue";
import IconPlaylistOff from "../icons/IconPlaylistOff.vue";
import IconPlaylistOn from "../icons/IconPlaylistOn.vue";
import QualityBadge from "../QualityBadge.vue";
import OutputDeviceButton from "./OutputDeviceButton.vue";
import LyricLayersButton from "./LyricLayersButton.vue";
import PlayerQueueList from "./PlayerQueueList.vue";
import QueueModeButtons from "./QueueModeButtons.vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import {
  useAutoMixBarPhase,
  useAutoMixElapsed,
  useAutoMixTransition,
} from "@/composables/useAutoMixTransition";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { coverUrl } from "@/utils/ncm/coverUrl";

type Artist = { name: string };
type StaticStyleRecord = Record<string, string | number | undefined>;
type MotionStyleRecord = Record<string, string | number | MotionValue | undefined>;
// Typography and slot of a real text (the song name, the artists) in the active layer, which its
// floating copy mirrors.
// What a float is laid out at; its glyph size and window on screen are motion values.
type TextMetrics = {
  size: number;
  height: number;
};

const props = defineProps<{
  songName: string;
  artistList: Artist[];
  isNameOverflow: boolean;
  hasLyrics: boolean;
  // Reset for a new song, its lyrics not answered yet.
  lyricsPending: boolean;
  coverImageUrl500: string;
  handleProgressSeek: (val: number) => void;
  queueOpen: boolean;
  // 0 shows the layer, 1 the queue. BigPlayer reads it too, to shrink Layer 1 into the header.
  queueProgress: MotionValue<number>;
  mobileLayer: number;
  layoutTransition: Record<string, unknown>;
  contentShellStyle: StaticStyleRecord;
  fullUiMotionStyle: MotionStyleRecord;
  headerMotionStyle: MotionStyleRecord;
  handleMotionStyle: MotionStyleRecord;
  titleMotionStyle: MotionStyleRecord;
  titleRealStyle: MotionStyleRecord;
  titleMetrics: TextMetrics | null;
  // The floats are on their way between the bar and a slot.
  textTravelling: boolean;
  artistsMotionStyle: MotionStyleRecord;
  artistsMetrics: TextMetrics | null;
  albumLayerStyle: MotionStyleRecord;
  albumLayerVisible: boolean;
  tinted: boolean;
}>();

const emit = defineEmits<{
  close: [];
  openQueue: [];
  closeQueue: [];
  switchLayer: [];
  lrcMouseEnter: [];
  lrcAllLeave: [];
  lrcTextClick: [time: number];
  toComment: [];
  openMenu: [];
  closeDragStart: [];
  closeDragMove: [distance: number];
  closeDragEnd: [];
  closeDragCancel: [];
}>();

const music = musicStore();
const navigation = useLayerNavigation();

// Read here, not passed in: BigPlayer renders this layout inside a <Motion>'s slot, and a slot
// reading the clock re-renders that Motion — which restarts its animation — every second.
const remainingTime = computed(() => getRemainingTime(music.getPlaySongTime));

// Expose phony refs and name refs for parent (cover frame composable + name overflow)
const phonyBigCoverRef = ref<HTMLElement | null>(null);
const phonySmallCoverRef = ref<HTMLElement | null>(null);
const nameWrapperRef = ref<HTMLElement | null>(null);
const nameTextRef = ref<HTMLElement | null>(null);
// The real title blocks of each layer: their natural slots are what the floating copy lands on.
const bigSongInfoRef = ref<HTMLElement | null>(null);
const smallSongInfoRef = ref<HTMLElement | null>(null);
const queueListRef = ref<InstanceType<typeof PlayerQueueList> | null>(null);
const queueScrollTop = ref(0);
const suppressCoverClick = ref(false);
const playerTouch = ref<{
  id: number;
  x: number;
  y: number;
  dragging: boolean;
  // Started on the handle bar, which closes the player from every page.
  onHandle: boolean;
  mode: "queue" | "close" | null;
  progress: number;
  travel: number;
} | null>(null);
const queueTouch = ref<{
  id: number;
  x: number;
  y: number;
  dragging: boolean;
  scrollTop: number;
  progress: number;
  travel: number;
} | null>(null);

const activeMobileLayer = computed(() => (props.mobileLayer === 2 ? 2 : 1));
const lyricsShown = computed(() => activeMobileLayer.value === 2 && !props.queueOpen);
const autoMixBarPhase = useAutoMixBarPhase();
const autoMixTransitioning = useAutoMixTransition(autoMixBarPhase);
const elapsedLabel = useAutoMixElapsed(autoMixTransitioning);
// Same size as `coverImageUrl500`, so the base it hands off to is already in the cache.
const { incoming: mixIncoming } = useAutoMixVisual();
const incomingCoverUrl = computed(() =>
  mixIncoming.value ? coverUrl(mixIncoming.value.album?.picUrl, 500) : null,
);
// The output menu drives the native backend; the web player has no device list to offer.
const nativeOutput = isTauri();
const playbackControlsRef = ref<HTMLElement | null>(null);
const lyricControlsHeight = ref(0);
const lyricControlsVisible = ref(false);
const lyricControlsActive = computed(() => lyricsShown.value && music.showBigPlayer);
const controlsHidden = computed(
  () => activeMobileLayer.value === 2 && !lyricControlsVisible.value && !props.queueOpen,
);
// Side by side (landscape) the controls sit beside the lyrics, not over them, so they stay up.
// The stylesheet's `@media (orientation: landscape)` block is the same query; keep them in step.
const sideBySideQuery = window.matchMedia("(orientation: landscape)");
const sideBySide = ref(sideBySideQuery.matches);
const syncSideBySide = () => {
  sideBySide.value = sideBySideQuery.matches;
};
const LYRIC_CONTROLS_IDLE_MS = 3000;
let lyricControlsTimer: ReturnType<typeof setTimeout> | null = null;
let controlsPointerId: number | null = null;
let controlMenusOpen = 0;
let controlsResizeObserver: ResizeObserver | null = null;

const clearLyricControlsTimer = () => {
  if (lyricControlsTimer !== null) clearTimeout(lyricControlsTimer);
  lyricControlsTimer = null;
};

const onControlMenuShow = (open: boolean) => {
  controlMenusOpen = Math.max(0, controlMenusOpen + (open ? 1 : -1));
  if (controlMenusOpen > 0) clearLyricControlsTimer();
  else scheduleLyricControlsHide();
};

const scheduleLyricControlsHide = () => {
  clearLyricControlsTimer();
  if (
    sideBySide.value ||
    !lyricControlsActive.value ||
    !lyricControlsVisible.value ||
    controlsPointerId !== null ||
    controlMenusOpen > 0
  )
    return;
  lyricControlsTimer = setTimeout(() => {
    lyricControlsTimer = null;
    if (controlMenusOpen > 0 || playbackControlsRef.value?.contains(document.activeElement)) return;
    lyricControlsVisible.value = false;
  }, LYRIC_CONTROLS_IDLE_MS);
};

// 只监听手指/滚轮输入；AMLL 的播放跟随滚动不能唤出控件。
const revealLyricControls = () => {
  if (!lyricControlsActive.value) return;
  lyricControlsVisible.value = true;
  scheduleLyricControlsHide();
};

const handleLyricWheel = (event: WheelEvent) => {
  if (event.deltaY !== 0) revealLyricControls();
};

const holdLyricControls = (event: PointerEvent) => {
  // The first finger down holds them; a second one lifting must not start the hide timer.
  if (!lyricControlsActive.value || !lyricControlsVisible.value || controlsPointerId !== null)
    return;
  controlsPointerId = event.pointerId;
  clearLyricControlsTimer();
};

const releaseLyricControls = (event: PointerEvent) => {
  if (event.pointerId !== controlsPointerId) return;
  controlsPointerId = null;
  scheduleLyricControlsHide();
};

watch(
  lyricControlsActive,
  (active) => {
    clearLyricControlsTimer();
    controlsPointerId = null;
    lyricControlsVisible.value = false;
    if (active) revealLyricControls();
  },
  { immediate: true },
);

// Turning the phone over shows the controls; back upright, they hide again after the idle wait.
watch(sideBySide, () => revealLyricControls());

const contentUiMotionStyle = computed<MotionStyleRecord>(() => ({
  ...props.contentShellStyle,
  ...props.fullUiMotionStyle,
}));
const smallControlsMotionStyle = computed<MotionStyleRecord>(() => ({
  ...props.contentShellStyle,
  ...props.headerMotionStyle,
}));
const textFrameStyle = (motion: MotionStyleRecord, metrics: TextMetrics | null) =>
  metrics
    ? {
        ...motion,
        "--text-size": `${metrics.size}px`,
        "--text-height": `${metrics.height}px`,
      }
    : motion;
// Same text the real line renders: names joined by " / ".
const artistNames = computed(() => props.artistList.map((item) => item.name).join(" / "));

// ── 队列：Layer 1 shrinks into Layer 2's header as the queue rises, and the list fades in under it ──
// One progress for both, 0 = the layer, 1 = the queue: BigPlayer moves the artwork and the texts
// between the two layers' slots on it, and the rest reads `--queue-progress`. Nothing slides, so
// nothing under a blend carries a transform or an opacity of its own.
const pagesRef = ref<HTMLElement | null>(null);
const pagerProgress = props.queueProgress;
pagerProgress.jump(props.queueOpen ? 1 : 0);
let pagerAnimation: ReturnType<typeof animate> | null = null;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
// The finger's travel for a whole switch: about how far the artwork's foot moves up into the
// header on a phone.
const QUEUE_TRAVEL = 0.4;
const queueTravel = () => (pagesRef.value?.clientHeight || window.innerHeight || 1) * QUEUE_TRAVEL;
// Write `--queue-progress` directly on the DOM nodes instead of a reactive ref: the queue spring
// ticks at 60–120 Hz and binding it in the template re-rendered the whole mobile player subtree
// on every frame. Only on the elements that read it, where it is not inherited (`@property`
// below): on `.mobile-pages` every frame restyled the whole player under it.
const queueProgressReaders = new Set<HTMLElement>();
const readsQueueProgress = (el: unknown) => {
  if (!(el instanceof HTMLElement) || queueProgressReaders.has(el)) return;
  queueProgressReaders.add(el);
  el.style.setProperty("--queue-progress", String(clamp01(pagerProgress.get())));
};
const writeQueueProgressCss = (value: number) => {
  const progress = clamp01(value);
  for (const el of queueProgressReaders) el.style.setProperty("--queue-progress", String(progress));
  const shown = progress > 0;
  if (queueShown.value !== shown) queueShown.value = shown;
};
// The queue is on screen, or on its way: CSS lets the header follow the progress with no lag.
const queueShown = ref(pagerProgress.get() > 0);
const stopQueueProgress = pagerProgress.on("change", writeQueueProgressCss);

const titleFrameStyle = computed(() => textFrameStyle(props.titleMotionStyle, props.titleMetrics));
const artistsFrameStyle = computed(() =>
  textFrameStyle(props.artistsMotionStyle, props.artistsMetrics),
);
const handleUiMotionStyle = computed<MotionStyleRecord>(() => ({
  ...props.contentShellStyle,
  ...props.handleMotionStyle,
}));
// Layer 1 only, where the artwork is the page; and not while it travels to or from the mini bar or
// into the queue's header, where a shrunk frame would land off its slot.
const coverShrunk = computed(
  () =>
    activeMobileLayer.value === 1 &&
    !props.textTravelling &&
    !queueShown.value &&
    (!music.getPlayState || music.getLoadingState),
);

const stopPagerAnimation = () => {
  pagerAnimation?.stop();
  pagerAnimation = null;
};

const grabPager = () => {
  const progress = clamp01(pagerProgress.get());
  stopPagerAnimation();
  pagerProgress.jump(progress);
  return progress;
};

const settlePager = (open: boolean) => {
  stopPagerAnimation();
  if (prefersReducedMotion()) pagerProgress.set(open ? 1 : 0);
  else pagerAnimation = animate(pagerProgress, open ? 1 : 0, layerMotion.settle);
  if (open !== props.queueOpen) {
    if (open) emit("openQueue");
    else emit("closeQueue");
  }
};

const settlePagerFromGesture = () => {
  const velocity = pagerProgress.getVelocity();
  if (Math.abs(velocity) > 0.6) {
    settlePager(velocity > 0);
    return;
  }
  // 位置阈值带方向偏置：从任一端出发都需拖过 35% 行程才切页
  settlePager(pagerProgress.get() > (props.queueOpen ? 0.65 : 0.35));
};

const shouldIgnorePlayerSwipe = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      ".mobile-lyrics, .lyric-player-wrapper, .amll-lyric-player, .mobile-lyric-offset, .mobile-progress, .mobile-control-buttons, .mobile-volume, .mobile-header-actions, button, .n-button, [role='slider']",
    ),
  );
};

const resetPlayerTouch = () => {
  playerTouch.value = null;
};

const handlePlayerTouchStart = (event: TouchEvent) => {
  if (shouldIgnorePlayerSwipe(event.target)) return;
  // A second finger leaves the gesture with the first.
  if (playerTouch.value && touchById(event.touches, playerTouch.value.id)) return;
  const touch = event.changedTouches?.[0];
  if (!touch) return;
  playerTouch.value = {
    id: touch.identifier,
    x: touch.clientX,
    y: touch.clientY,
    dragging: false,
    onHandle:
      event.currentTarget instanceof Element && event.currentTarget.matches(".mobile-thumb"),
    mode: null,
    progress: 0,
    travel: 0,
  };
};

const handlePlayerTouchMove = (event: TouchEvent) => {
  const start = playerTouch.value;
  const touch = start && touchById(event.changedTouches, start.id);
  if (!start || !touch) return;

  const deltaX = touch.clientX - start.x;
  const deltaY = touch.clientY - start.y;
  if (!start.dragging) {
    if (Math.abs(deltaY) < 8) return;
    if (Math.abs(deltaY) < Math.abs(deltaX) * 1.15) {
      resetPlayerTouch();
      return;
    }
    // Over the queue there is nothing further up. Down on the handle closes the player from every
    // page; down on the artwork over the queue takes the queue back to Layer 1.
    if (props.queueOpen && deltaY < 0) {
      resetPlayerTouch();
      return;
    }
    start.dragging = true;
    start.mode = deltaY > 0 && (start.onHandle || !props.queueOpen) ? "close" : "queue";
    if (start.mode === "close") {
      emit("closeDragStart");
    } else {
      start.progress = grabPager();
      start.travel = queueTravel();
      suppressCoverClick.value = true;
    }
  }

  if (start.mode === "close") {
    emit("closeDragMove", Math.max(0, deltaY));
    return;
  }

  // queue 模式：跟手推进 pager
  pagerProgress.set(clamp01(start.progress - deltaY / start.travel));
};

const handlePlayerTouchEnd = (event: TouchEvent) => {
  const start = playerTouch.value;
  // Another finger lifting is not the release.
  if (start && !touchById(event.changedTouches, start.id)) return;
  if (start?.dragging) {
    if (start.mode === "close") emit("closeDragEnd");
    if (start.mode === "queue") {
      settlePagerFromGesture();
      window.setTimeout(() => {
        suppressCoverClick.value = false;
      }, 180);
    }
  }
  resetPlayerTouch();
};

const handlePlayerTouchCancel = () => {
  if (playerTouch.value?.dragging) {
    if (playerTouch.value.mode === "close") emit("closeDragCancel");
    else settlePager(props.queueOpen);
  }
  resetPlayerTouch();
  suppressCoverClick.value = false;
};

const handleThumbClick = () => {
  if (suppressCoverClick.value) {
    suppressCoverClick.value = false;
    return;
  }
  emit("close");
};

const handleCoverClick = () => {
  if (suppressCoverClick.value) {
    suppressCoverClick.value = false;
    return;
  }
  // Over the queue the artwork is the way back to the cover.
  if (props.queueOpen) emit("closeQueue");
  else emit("switchLayer");
};

const resetQueueTouch = () => {
  queueTouch.value = null;
};

const handleQueueTouchStart = (event: TouchEvent) => {
  // `Element`, not `HTMLElement`: a touch on a button's icon targets the SVG path, and missing it
  // let a drag on the queue's reorder handle pull the whole page down with it.
  if (event.target instanceof Element && event.target.closest("button")) return;
  if (queueTouch.value && touchById(event.touches, queueTouch.value.id)) return;
  const touch = event.changedTouches?.[0];
  if (!touch) return;
  // The scrolling list only: the margin above it, under the header, pulls the queue away.
  const inList = event.target instanceof Element && event.target.closest(".player-queue-scroll");
  queueTouch.value = {
    id: touch.identifier,
    x: touch.clientX,
    y: touch.clientY,
    dragging: false,
    // Only the list scrolls; a pull from the header pages back from anywhere in it.
    scrollTop: inList ? queueScrollTop.value : 0,
    progress: 0,
    travel: 0,
  };
};

const handleQueueScroll = (event: Event) => {
  if (event.target instanceof HTMLElement) {
    queueScrollTop.value = event.target.scrollTop;
  }
};

const handleQueueTouchMove = (event: TouchEvent) => {
  const start = queueTouch.value;
  const touch = start && touchById(event.changedTouches, start.id);
  if (!start || !touch) return;

  const deltaX = touch.clientX - start.x;
  const deltaY = touch.clientY - start.y;
  if (!start.dragging) {
    if (Math.abs(deltaY) < 8) return;
    const vertical = Math.abs(deltaY) > Math.abs(deltaX) * 1.15;
    if (!vertical || start.scrollTop > 4 || deltaY <= 0) {
      resetQueueTouch();
      return;
    }
    start.dragging = true;
    start.progress = grabPager();
    start.travel = queueTravel();
  }

  // 拖拽期间接管手势，阻止列表同时滚动（touchmove 未加 .passive 才能 preventDefault）
  if (event.cancelable) event.preventDefault();
  pagerProgress.set(clamp01(start.progress - deltaY / start.travel));
};

const handleQueueTouchEnd = (event: TouchEvent) => {
  if (queueTouch.value && !touchById(event.changedTouches, queueTouch.value.id)) return;
  if (queueTouch.value?.dragging) settlePagerFromGesture();
  resetQueueTouch();
};

const handleQueueTouchCancel = () => {
  if (queueTouch.value?.dragging) settlePager(props.queueOpen);
  resetQueueTouch();
};

const scrollCurrentQueueSong = (smooth = false) => queueListRef.value?.scrollToCurrent(smooth);

watch(
  () => props.queueOpen,
  (open) => {
    // Closed with the player, the queue leaves with it, not before it; BigPlayer lowers it after.
    if (!open && !music.showBigPlayer) return;
    // 由父级状态（按钮/thumb/整体关闭）驱动的开合走同一 pager 动画；
    // 手势 settle 后 prop 翻转再次触发时，spring 从当前值与速度无缝续接。
    settlePager(open);
    if (open) nextTick(() => scrollCurrentQueueSong());
  },
);

watch(
  () => music.persistData.playSongIndex,
  () => {
    if (props.queueOpen) nextTick(() => scrollCurrentQueueSong(true));
  },
);

useMotionInterruption(() => {
  controlsPointerId = null;
  scheduleLyricControlsHide();
  stopPagerAnimation();
  resetPlayerTouch();
  resetQueueTouch();
  suppressCoverClick.value = false;
  pagerProgress.set(props.queueOpen ? 1 : 0);
});

const removeBeforeNavigation = navigation.onBeforeNavigation(() => {
  handlePlayerTouchCancel();
  handleQueueTouchCancel();
});
const removeCancelledNavigation = navigation.onNavigationCancelled(() => {
  settlePager(props.queueOpen);
});

onMounted(() => {
  writeQueueProgressCss(pagerProgress.get());
  // 只调整遮罩，不缩放歌词视口，避免显隐控件打断正在进行的歌词滚动。
  controlsResizeObserver = new ResizeObserver(([entry]) => {
    lyricControlsHeight.value = entry.contentRect.height;
  });
  if (playbackControlsRef.value) controlsResizeObserver.observe(playbackControlsRef.value);
  window.addEventListener("pointerup", releaseLyricControls, true);
  window.addEventListener("pointercancel", releaseLyricControls, true);
  sideBySideQuery.addEventListener("change", syncSideBySide);
});

onBeforeUnmount(() => {
  clearLyricControlsTimer();
  controlsResizeObserver?.disconnect();
  window.removeEventListener("pointerup", releaseLyricControls, true);
  window.removeEventListener("pointercancel", releaseLyricControls, true);
  sideBySideQuery.removeEventListener("change", syncSideBySide);
  removeBeforeNavigation();
  removeCancelledNavigation();
  stopPagerAnimation();
  stopQueueProgress();
});

defineExpose({
  phonyBigCoverRef,
  phonySmallCoverRef,
  nameWrapperRef,
  nameTextRef,
  bigSongInfoRef,
  smallSongInfoRef,
});
</script>

<style lang="scss" scoped>
// The app draws edge to edge over the system bar, so the bottom bar must be lifted clear of the
// screen edge, never closer than Apple Music sits: Android's gesture inset (~16-24px) is far
// smaller than the iPhone's 34pt home-indicator area, and "inset + a little" crowded the edge.
// A browser keeps its own toolbar below the page, so the web build needs no lift.
// The whole selector inside `:global()`: Vue drops anything after a `:global(...)` part, which
// would set this on <html>, where `.mobile-pages`' own default overrides it. `html` outranks
// the scoped `.mobile-pages[data-v]` default whatever the source order.
:global(html.tauri-app .mobile-pages) {
  --mobile-controls-bottom-padding: max(
    calc(var(--app-safe-area-bottom, 0px) + 1rem),
    calc(44 * var(--mobile-px))
  );
}

.mobile-pages {
  --mobile-title-opacity: 1;
  --mobile-artists-opacity: 0.7;
  --mobile-time-opacity: 0.5;
  --mobile-controls-bottom-padding: calc(var(--app-safe-area-bottom, 0px) + 0.75rem);
  // Apple Music's side margin: artwork, controls, header and lyric text all start 32pt in.
  --mobile-gutter: 32px;
  // One pixel of the controls: 1px on a phone, less in a window too small for them (an Android
  // floating window), so they shrink with the artwork instead of taking its room. Measured
  // against the smallest screen the layout is drawn for, 360x640; landscape sets its own.
  --mobile-px: clamp(0.7px, min(100vh / 640, 100vw / 360), 1px);
  // Layer 2's header artwork: Apple's ~70pt at 393pt, scaled with the width; the height cap keeps
  // a short landscape phone's lyrics from losing their room to it. Here, not on .mobile-full-ui:
  // the queue sits under the same header.
  --mobile-small-cover: clamp(48px, min(18vw, 9vh), 76px);

  &.tinted {
    --mobile-title-opacity: 0.85;
    --mobile-artists-opacity: 0.6;
    --mobile-time-opacity: 0.6;
  }
  grid-row: 1 / -1;
  grid-column: 1 / 2;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.mobile-player-page,
.mobile-queue-layout,
.mobile-player-content {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;
}

.mobile-player-page {
  transform-origin: center 22%;
}

// The song name and the artists line, shared with the mini bar like the artwork: the one visible
// copy of each, placed by transform only (x, y, scale from the top-left corner), so it moves
// without layout. The colour is a motion value while it travels and the page's own afterwards. The
// sizes mirror the real text of the active layer; see `titleMetrics` / `artistsMetrics`.
.mobile-title-frame,
.mobile-artists-frame {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 6;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
  transform-origin: 0 0;
  will-change: transform;

  mix-blend-mode: plus-lighter;
}

.mobile-title-frame {
  color: color-mix(
    in srgb,
    var(--main-cover-mix-color, rgb(239, 239, 239)) calc(var(--mobile-title-opacity) * 100%),
    transparent
  );

  .title-name {
    height: var(--text-height);
    font-size: var(--text-size);
    font-weight: 600;
    line-height: var(--text-height);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title-marquee {
    width: 100%;
    min-width: 0;
    height: 1.25em;
    line-height: 1.25;
    color: inherit;

    :deep(.overflow-marquee__group) {
      align-items: center;
      height: 1.25em;
      line-height: 1.25;
      min-width: max-content;
      white-space: nowrap;
    }
  }

  .title-marquee-content {
    display: inline-block;
    white-space: nowrap;
  }
}

// Mirror the real line's opacity in the fallback colour; motion carries it while travelling.
.mobile-artists-frame {
  color: color-mix(
    in srgb,
    var(--main-cover-mix-color, rgb(239, 239, 239)) calc(var(--mobile-artists-opacity) * 100%),
    transparent
  );

  .artists-line {
    height: var(--text-height);
    font-size: var(--text-size);
    line-height: var(--text-height);
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

.mobile-song-info .artists.is-shared {
  visibility: hidden;
}

// .mobile-player-content / .mobile-full-ui 不得挂 transform、will-change 或其他
// stacking context：它们位于 .mobile-lyric-layout 的 plus-lighter 到
// .mobile-player-shell (isolation: isolate) 之间。

.mobile-full-ui {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-rows: [thumb] calc(var(--app-safe-area-top, 0px) + 30px) [main-view] 1fr;
  grid-template-columns: 1fr;
  min-width: 0;
  min-height: 0;
}

// The queue: under the header Layer 1 shrinks into, above the controls, on the big player's
// background. Not a stacking context, and nothing on it or its panel fades or transforms: the rows
// blend their own boxes (PlayerQueueList), and any of those would shut their plus-lighter in. They
// fade by `--queue-fade`, which they carry themselves; the panel rises by `top`.
.mobile-queue-layout {
  // In after the header has taken the artwork, as Layer 2's lyrics come in after it.
  --queue-fade: max(0, 2 * var(--queue-progress) - 1);
  display: grid;
  grid-template-rows: [thumb] calc(var(--app-safe-area-top, 0px) + 30px) [main-view] 1fr;
  grid-template-columns: 1fr;
  pointer-events: none;
  overflow: hidden;
}

// Rows inset their content 8px inside their highlight, so covers and titles land on the gutter.
// The top padding sits under the header (a pull there takes the queue away), the bottom one
// under the controls.
.mobile-queue-panel {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  top: calc((1 - var(--queue-fade)) * 24px);
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  padding: calc(12px + var(--mobile-small-cover) + 12px) calc(var(--mobile-gutter) - 8px)
    calc(var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding) + 12px);
  color: var(--main-cover-mix-color, rgb(239, 239, 239));

  .queue-empty {
    mix-blend-mode: plus-lighter;
    opacity: calc(0.56 * var(--queue-fade));
  }
}

.mobile-pages.queue-open .mobile-queue-panel {
  pointer-events: auto;
}

// ── AMLL .thumb ──
.mobile-thumb {
  grid-row: thumb;
  // Explicit, or auto-placement moves it to a new column beside the backdrop, which spans its row.
  grid-column: 1 / 2;
  justify-self: center;
  align-self: end;
  z-index: 80;
  cursor: pointer;
  width: 60px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;

  .handle-bar {
    width: 36px;
    height: 5px;
    background: rgba(255, 255, 255, 0.3);
    border-radius: 3px;
    transition: background var(--duration-200) var(--ease-out);
  }

  &:active .handle-bar {
    background: rgba(255, 255, 255, 0.5);
  }
}

// Not inherited: set where it is read (`readsQueueProgress`), or inherited explicitly from there.
@property --queue-progress {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

// Registered so the lyric mask's bottom edge can transition: it used to jump the instant the
// controls were asked for, while the controls themselves took half a second to fade, so the last
// lines vanished (or reappeared on top of the fading controls) before anything else moved. Not
// inherited: it transitions on `.mobile-lyric-layout`, and only its two readers take it from there
// (`.mobile-lyric`, `.no-lyrics`), not every lyric line under them on every frame.
@property --mobile-lyric-bottom-inset {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}

// ── AMLL .lyricLayout — Layer 2: 紧凑封面/信息 + 歌词 ──
.mobile-lyric-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-rows: 12px [controls] var(--mobile-small-cover) [lyric-view] minmax(0, 1fr);
  // Same gutters as the controls below (.mobile-cover-layout), so the header lines up with them.
  grid-template-columns:
    var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
    var(--mobile-gutter);
  mix-blend-mode: plus-lighter;
  // Makes way for the queue, gone before the list comes in. On the blending element itself, which
  // keeps its blend; on an ancestor it would not.
  opacity: calc(1 - 2 * var(--queue-progress));
  pointer-events: none;
  // Same duration and curve as the controls (`.mobile-big-controls`), so the lyrics make room as
  // they arrive and give the space back as they leave.
  transition: --mobile-lyric-bottom-inset var(--duration-500) var(--ease-out);

  &.active {
    pointer-events: auto;
  }

  &.controls-visible {
    --mobile-lyric-bottom-inset: calc(
      var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding)
    );
  }
}

// Layer 2's header, and the queue's: the same grid as the lyric layer's first two rows, plus its
// 12px foot clearance so touches across the metadata band cannot reach the masked lyrics below.
// Its own plus-lighter group, out of the lyric layer, which fades for the queue while it stays.
.mobile-lyric-header {
  grid-row: main-view;
  grid-column: 1 / 2;
  align-self: start;
  position: relative;
  z-index: 4;
  display: grid;
  grid-template-rows: 12px [controls] var(--mobile-small-cover) 12px;
  grid-template-columns:
    var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
    var(--mobile-gutter);
  mix-blend-mode: plus-lighter;
  pointer-events: none;
}

// Frosts what scrolls under the header, fading out below it so the lyrics sharpen as they leave.
// Between the lyric layer (2) and the header (4); the artwork is far above (MobileCoverFrame).
// From the page's top edge, under the handle (z-index 80): starting below the handle, its hard
// top edge showed as a seam where the sharp background met the blurred one.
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
  mask-image: linear-gradient(180deg, #000 calc(100% - 36px), transparent);
  // With the lyrics: in after them, gone (and its per-frame blur with it) once Layer 1 is back.
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--duration-500) var(--ease-out),
    visibility 0s linear var(--duration-500);

  &.active {
    opacity: 1;
    visibility: visible;
    transition: opacity var(--duration-500) var(--ease-out) var(--duration-500);
  }
}

// ── AMLL .noLyricLayout — Layer 1: 大封面 + controls ──
.mobile-cover-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 1;
  // The actual artwork is a sibling; this group contains only slots and controls.
  mix-blend-mode: plus-lighter;
  overflow-y: hidden;
  display: grid;
  // 独立留出封面与 metadata 的间距，矮视口缩小封面而不挤掉留白。
  grid-template-rows: 1em [cover-view] minmax(0, 1fr) 20px [controls-view] auto;
  grid-template-columns: var(--mobile-gutter) [main-view] 1fr var(--mobile-gutter);
  pointer-events: none;

  &.lyric-layer {
    z-index: 3;

    // Fades out before it is hidden; coming back to layer 1 it is visible at once and fades in.
    .mobile-song-info-row {
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition:
        opacity var(--duration-200) var(--ease-out),
        visibility 0s linear var(--duration-200);
    }
  }
}

// ── AMLL .phonySmallCover ──
.mobile-cover-slot {
  position: relative;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.mobile-phony-small-cover {
  grid-row: controls;
  grid-column: cover-side;
  justify-self: start;
  align-self: center;
  aspect-ratio: 1 / 1;
  width: var(--mobile-small-cover);
  height: var(--mobile-small-cover);
  z-index: 5;
}

// ── AMLL .smallControls — 紧凑歌曲信息 ──
.mobile-small-controls {
  grid-row: controls;
  grid-column: info-side;
  align-self: center;
  transition: opacity var(--duration-200) var(--ease-out) 0.25s;
  padding-left: 12px;
  min-width: 0;
  overflow: visible;
  height: fit-content;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;

  .mobile-small-controls-inner {
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    will-change: transform, opacity;
  }

  .mobile-song-info {
    flex: 1;
    min-width: 0;
    overflow: hidden;

    .name-wrapper {
      overflow: hidden;
      width: 100%;

      .name {
        display: flex;
        position: relative;
        font-weight: 600;
        font-size: 1.05rem;
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        opacity: var(--mobile-title-opacity);
        mix-blend-mode: plus-lighter;
        margin-bottom: 2px;
        white-space: nowrap;
        overflow: hidden;

        .name-inner {
          flex-shrink: 0;
        }

        &.is-marquee {
          .name-measure {
            position: absolute;
            visibility: hidden;
            pointer-events: none;
          }
        }

        .mobile-name-marquee {
          width: 100%;
          min-width: 0;
          height: 1.25em;
          line-height: 1.25;
          color: inherit;

          :deep(.overflow-marquee__group) {
            align-items: center;
            height: 1.25em;
            line-height: 1.25;
            min-width: max-content;
            white-space: nowrap;
          }
        }

        .mobile-name-marquee-content {
          display: inline-block;
          white-space: nowrap;
        }
      }
    }

    .artists {
      font-size: 0.875rem;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mobile-artists-opacity);
      mix-blend-mode: plus-lighter;
    }
  }

  // Star and more, or shuffle and repeat in the queue: one cell, so the title's width never moves.
  .mobile-header-tools {
    display: grid;
    margin-left: 12px;
    flex-shrink: 0;

    > * {
      grid-area: 1 / 1;
      justify-self: end;
      align-self: center;
    }
  }

  // The width of star and more (24 + 12 + 24), so the swap keeps the title's width.
  .mobile-header-modes {
    --queue-mode-size: 30px;
    --queue-mode-gap: 0px;
    --queue-progress: inherit;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: calc(2 * var(--queue-progress) - 1);
  }

  .mobile-header-actions {
    display: flex;
    align-items: center;
    gap: 12px;

    .n-icon {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;
      opacity: 0.8;
      cursor: pointer;

      &:active {
        opacity: 0.5;
      }
    }
  }

  // Only when the modes exist: personal FM keeps star and more in the queue.
  .mobile-header-modes + .mobile-header-actions {
    --queue-progress: inherit;
    opacity: calc(1 - 2 * var(--queue-progress));
  }
}

// ── AMLL .lyric — 歌词区域 ──
// 上探进 header 行（小封面/标题下方），歌词行从其下穿过时靠 mask 渐隐 + AMLL
// 逐行距离模糊构成 Apple 式过渡；否则会在 lyric-view 行顶被硬切出可见边界。
// （RollingLyrics 的 .lyric-am 桌面 mask 在移动端被显式关闭，移动端遮罩由这里负责）
.mobile-lyric {
  --mobile-lyric-bottom-inset: inherit;
  grid-row: controls / -1;
  grid-column: 1 / -1;
  transition: opacity var(--duration-500) var(--ease-out) var(--duration-500);
  opacity: 1;
  min-height: 0;
  position: relative;
  z-index: 1;
  -webkit-mask: linear-gradient(
    180deg,
    transparent 0,
    transparent calc(var(--mobile-small-cover) * 0.7),
    rgba(0, 0, 0, 0.55) calc(var(--mobile-small-cover) + 24px),
    #000 calc(var(--mobile-small-cover) + 60px),
    #000 calc(100% - var(--mobile-lyric-bottom-inset, 0px) - 48px),
    transparent calc(100% - var(--mobile-lyric-bottom-inset, 0px))
  );
  mask: linear-gradient(
    180deg,
    transparent 0,
    transparent calc(var(--mobile-small-cover) * 0.7),
    rgba(0, 0, 0, 0.55) calc(var(--mobile-small-cover) + 24px),
    #000 calc(var(--mobile-small-cover) + 60px),
    #000 calc(100% - var(--mobile-lyric-bottom-inset, 0px) - 48px),
    transparent calc(100% - var(--mobile-lyric-bottom-inset, 0px))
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
  // Same arrival as the controls (BigPlayer's `.mobile-big-controls`): rise 12px while fading in.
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
  pointer-events: auto;

  &.is-on {
    opacity: 1;
  }

  &:active {
    transform: scale(0.92);
  }
}

.no-lyrics {
  grid-row: lyric-view;
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  // The controls come and go over this row's foot, above this layer (`.lyric-layer`, z-index 3) and
  // adding to it: centred in what they leave, moving with the lyrics' mask edge as they fade.
  --mobile-lyric-bottom-inset: inherit;
  padding-bottom: var(--mobile-lyric-bottom-inset);
  transition: opacity var(--duration-500) var(--ease-out) var(--duration-500);
  opacity: 1;

  .mobile-ui-empty {
    will-change: transform, opacity;
  }

  .n-spin-body {
    opacity: 0.5;
  }
}

// ── AMLL .phonyBigCover ──
.mobile-phony-big-cover {
  grid-row: cover-view;
  grid-column: 2 / 3;
  justify-self: center;
  align-self: center;
  aspect-ratio: 1 / 1;
  width: 100%;
  max-height: 100%;
  z-index: 3;
}

// ── AMLL .bigControls — 完整 controls ──
.mobile-big-controls {
  grid-row: controls-view;
  grid-column: 2 / 3;
  transition:
    opacity var(--duration-500) var(--ease-out),
    transform var(--duration-500) var(--ease-out);
  opacity: 0;
  min-width: 0;
  z-index: 2;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  text-shadow: 0 0 0.3em color-mix(in srgb, currentColor 15%, transparent);
  // --app-safe-area-bottom is env(safe-area-inset-bottom) on Tauri mobile,
  // 0px everywhere else — so this is a no-op on desktop / browser.
  padding-bottom: var(--mobile-controls-bottom-padding);
  // The progress and volume sliders shrink with the rest of the controls.
  --bouncing-slider-height: calc(20 * var(--mobile-px));
  --bouncing-slider-icon-size: calc(22 * var(--mobile-px));
  --bouncing-slider-icon-gap: calc(10 * var(--mobile-px));

  .mobile-big-controls-inner {
    display: block;
    min-width: 0;
    will-change: transform, opacity;
  }

  // 歌曲信息（展开）
  .mobile-song-info-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: calc(20 * var(--mobile-px));
    transition: opacity var(--duration-200) var(--ease-out);

    // Gone in the first half of the queue's rise, while its texts travel up into the header. On
    // the children: the row's own opacity is Layer 2's, and it transitions.
    > * {
      --queue-progress: inherit;
      opacity: calc(1 - 2 * var(--queue-progress));
    }

    .mobile-song-info {
      flex: 1;
      min-width: 0;
      overflow: hidden;

      .name-wrapper {
        overflow: hidden;
        width: 100%;

        .name {
          display: flex;
          position: relative;
          font-weight: 600;
          font-size: calc(19.2 * var(--mobile-px));
          color: var(--main-cover-mix-color, rgb(239, 239, 239));
          opacity: var(--mobile-title-opacity);
          mix-blend-mode: plus-lighter;
          margin-bottom: 4px;
          white-space: nowrap;
          overflow: hidden;

          .name-inner {
            flex-shrink: 0;
          }

          &.is-marquee {
            .name-measure {
              position: absolute;
              visibility: hidden;
              pointer-events: none;
            }
          }

          .mobile-name-marquee {
            width: 100%;
            min-width: 0;
            height: 1.25em;
            line-height: 1.25;
            color: inherit;

            :deep(.overflow-marquee__group) {
              align-items: center;
              height: 1.25em;
              line-height: 1.25;
              min-width: max-content;
              white-space: nowrap;
            }
          }

          .mobile-name-marquee-content {
            display: inline-block;
            white-space: nowrap;
          }
        }
      }

      .artists {
        font-size: calc(14.4 * var(--mobile-px));
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        opacity: var(--mobile-artists-opacity);
        mix-blend-mode: plus-lighter;
      }
    }

    .mobile-header-actions {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-left: 12px;
      flex-shrink: 0;

      .n-icon {
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        mix-blend-mode: plus-lighter;
        opacity: 0.8;
        cursor: pointer;

        &:active {
          opacity: 0.5;
        }
      }
    }
  }

  // The three gaps grow with the screen like Apple Music's: on a 402x874pt iPhone the bar,
  // transport, volume and bottom bar sit 90/90/53pt apart. The px floors keep short screens as
  // they were; landscape sets its own.
  .mobile-progress {
    width: 100%;
    margin-bottom: max(calc(16 * var(--mobile-px)), 2.45vh);

    :deep(.bouncing-slider) {
      mix-blend-mode: plus-lighter;
    }

    // Three columns so the quality badge stays centred whatever width the two times have.
    .time-display {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 8px;
      margin-top: 8px;
      font-size: max(1.2vh, 0.7rem);
      font-variant-numeric: tabular-nums;
      opacity: var(--mobile-time-opacity);
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;

      > :last-child {
        grid-column: 3;
        justify-self: end;
      }
    }
  }
}

.mobile-controls-motion {
  display: block;
  will-change: transform, opacity;
}

// Same five columns as the transport row (MobileControls): lyrics, output and queue sit under
// its first, middle and last buttons. Adjacent columns crowded the three together.
.mobile-bottom-bar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  justify-items: center;
  margin-top: max(calc(12 * var(--mobile-px)), 2.2vh);

  > :first-child {
    grid-column: 1;
  }

  > :last-child {
    grid-column: 5;
  }

  :deep(.output-device-button) {
    grid-column: 3;
  }

  // The output button renders inside n-popselect, out of reach of the scoped attribute.
  button,
  :deep(.output-device-button) {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(44 * var(--mobile-px));
    height: calc(44 * var(--mobile-px));
    padding: 0;
    border: none;
    background: transparent;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.6;
    cursor: pointer;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    &[aria-pressed="true"] {
      opacity: 1;
    }

    &:disabled {
      opacity: 0.25;
      cursor: default;
    }

    &:active:not(:disabled) {
      transform: scale(0.92);
    }
  }

  // Flat, not nested in the list above: a `:deep()` nested inside `:deep()` compiles to an
  // invalid selector, which would drop the whole rule.
  button :deep(svg),
  :deep(.output-device-button svg) {
    width: calc(34 * var(--mobile-px));
    height: calc(34 * var(--mobile-px));
  }
}

.mobile-queue-list {
  min-height: 0;
  overflow-x: clip;
  overscroll-behavior: contain;
  padding: 4px 0 12px;
  // No `contain: paint`: it makes the list an isolated group, and the rows' plus-lighter would
  // blend with its transparent box instead of the background. Shows only with cover colour on.
}

.queue-empty {
  height: 40vh;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 0.95rem;
}

// ═══ 状态切换 ═══
// These are controlled by the parent's .layer2-active class on .bplayer
// The parent sets opacity/pointer-events via its own scoped CSS
// But since these elements are NOW in this child component,
// we need to handle the default state here.
// The parent will use :deep() or we handle via props if needed.

// Default state (Layer 1 visible):
.mobile-small-controls {
  opacity: 0;
  transition: opacity var(--duration-500) var(--ease-out);
  pointer-events: none;
}

.mobile-cover-layout {
  pointer-events: auto;
}

.mobile-lyric,
.no-lyrics {
  opacity: 0;
  transition: opacity var(--duration-500) var(--ease-out);
  pointer-events: none;
}

.mobile-big-controls {
  opacity: 1;
}

// ═══ Landscape ═══
// A phone on its side or a short window: the controls column is taller than the screen, so the
// artwork and the controls sit side by side, and Layer 2's header and lyrics take the artwork's
// column. The script's `sideBySideQuery` is the same query; keep them in step.
// Columns: gutter | left | 32px | right | gutter, the halves equal, so the left one ends at
// 50% − 16px whatever the gutter.
@media (orientation: landscape) {
  .mobile-pages {
    --mobile-px: clamp(0.7px, 100vh / 360, 1px);
  }

  .mobile-cover-layout {
    grid-template-rows: 8px [cover-view controls-view] minmax(0, 1fr);
    grid-template-columns:
      var(--mobile-gutter) minmax(0, 1fr) 32px minmax(0, 1fr)
      var(--mobile-gutter);
  }

  // The whole cell: the artwork is the largest square it holds, centred (useMobileCoverFrame).
  .mobile-phony-big-cover {
    grid-column: 2 / 3;
    align-self: stretch;
    width: 100%;
    max-height: none;
    aspect-ratio: auto;
    margin-bottom: var(--mobile-controls-bottom-padding);
  }

  .mobile-big-controls {
    grid-column: 4 / 5;
    align-self: end;

    // Tighter gaps: at 360px tall with the app's 44px bottom lift the portrait ones overflow.
    .mobile-song-info-row {
      margin-bottom: 10px;
    }

    .mobile-progress {
      margin-bottom: 8px;
    }
  }

  .mobile-bottom-bar {
    margin-top: 0;
  }

  .mobile-lyric-layout {
    grid-template-columns:
      var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
      calc(50% + 16px);
  }

  // Constrained to the lyric column so pointer interception in Layer 2 never covers the controls.
  .mobile-lyric-header {
    width: calc(50% - 16px);
    grid-template-columns:
      var(--mobile-gutter) [cover-side] var(--mobile-small-cover)
      [info-side] minmax(0, 1fr);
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

  // Under the header, in the artwork's column: the rows' 8px inset ends the text where the header
  // ends. The controls are in the other column.
  .mobile-queue-panel {
    width: calc(50% - 8px);
    padding-right: 0;
    padding-bottom: calc(var(--mobile-controls-bottom-padding) + 12px);
  }

  // Beside the lyrics, the controls take none of their height.
  .mobile-lyric-layout.controls-visible {
    --mobile-lyric-bottom-inset: var(--mobile-controls-bottom-padding);
  }

  // The controls are in the other column: the toggle sits just above the screen's foot instead.
  .mobile-lyric-layout :deep(.mobile-transl-toggle) {
    margin-bottom: calc(var(--mobile-controls-bottom-padding) + 12px);
  }
}
</style>
