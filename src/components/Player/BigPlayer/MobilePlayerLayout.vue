<template>
  <div
    ref="pagesRef"
    :class="['mobile-pages', `page-${activePage}`, { interactive, tinted }]"
    :style="{
      '--mobile-lyric-controls-height': `${lyricControlsHeight}px`,
    }"
  >
    <!-- Single stage grid shared by Layer 1 (cover) and the two Layer 2 peer pages (lyrics, queue).
         Must not carry z-index, transform, opacity or will-change: it sits on the plus-lighter
         blend chain to .mobile-player-shell (isolation: isolate). -->
    <div class="mobile-player-stage">
      <!-- Top handle bar: tap or pull down closes the player from every page. -->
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

      <!-- ═══ Layer 2 Peer A: Lyrics ═══ -->
      <div
        ref="lyricLayoutRef"
        data-navigation-layer="lyrics-player"
        :class="[
          'mobile-lyric-layout',
          { active: activePage === 'lyrics', 'controls-visible': lyricControlsVisible },
        ]"
        :inert="activePage !== 'lyrics'"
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
          <!-- Only while on screen: its SVG animation restyles the page every frame, hidden or not. -->
          <Motion
            v-if="lyricsPending && interactive"
            class="mobile-ui-empty"
            :style="contentUiMotionStyle"
          >
            <n-spin size="small" stroke="var(--main-cover-color)" />
          </Motion>
        </div>
        <!-- Apple Music's translate button: floats over the lyrics' foot, shown with the controls. -->
        <LyricLayersButton
          v-if="hasLyrics"
          class="mobile-transl-toggle"
          placement="top-start"
          :inert="activePage !== 'lyrics' || !lyricControlsVisible"
          @update:show="onControlMenuShow"
          @focusin="clearLyricControlsTimer"
          @focusout="scheduleLyricControlsHide"
        />
      </div>

      <!-- ═══ Layer 2 Peer B: Queue ═══
           No stacking context: PlayerQueueList rows carry their own plus-lighter blend and fade
           via inherited `--queue-fade`. -->
      <div
        ref="queueLayoutRef"
        class="mobile-queue-layout"
        data-navigation-layer="queue-player"
        :inert="activePage !== 'queue'"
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

      <!-- Lyrics pass under the compact header blurred, not sharp. Outside the lyric layer: inside
           its plus-lighter group the backdrop is the lyrics on nothing, and the blur would only
           lay a soft copy over the sharp lines. Out here it is the whole page, so it covers. -->
      <div
        ref="lyricBackdropRef"
        :class="['mobile-lyric-backdrop', { visible: lyricsRendered }]"
        aria-hidden="true"
      ></div>

      <!-- ═══ Shared Layer 2 Compact Header (Lyrics + Queue) ═══
           Its own plus-lighter group above both peer pages. Pulling down on the metadata band
           (or the compact cover above it) returns either peer page smoothly to Layer 1. -->
      <div
        class="mobile-compact-header"
        @touchstart.passive="handlePlayerTouchStart"
        @touchmove.passive="handlePlayerTouchMove"
        @touchend.passive="handlePlayerTouchEnd"
        @touchcancel="handlePlayerTouchCancel"
      >
        <div class="mobile-phony-small-cover mobile-cover-slot" ref="phonySmallCoverRef"></div>
        <div ref="smallControlsRef" class="mobile-small-controls">
          <Motion class="mobile-small-controls-inner" :style="smallControlsMotionStyle">
            <div ref="smallSongInfoRef" class="mobile-song-info">
              <Motion as-child :style="titleRealStyle">
                <div class="name-wrapper">
                  <div class="name" :class="{ 'is-marquee': isNameOverflow }">
                    <span class="name-inner name-measure">{{
                      songName || $t("other.noSong")
                    }}</span>
                    <OverflowMarquee v-if="isNameOverflow" class="mobile-name-marquee" :speed="36">
                      <span class="mobile-name-marquee-content">
                        {{ songName || $t("other.noSong") }}
                      </span>
                    </OverflowMarquee>
                  </div>
                </div>
              </Motion>
              <div
                :class="['artists', { 'text-hidden': artistsMetrics, 'is-shared': artistsMetrics }]"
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
            <div ref="headerToolsRef" class="mobile-header-tools">
              <QueueModeButtons
                v-if="!music.getPersonalFmMode"
                class="mobile-header-modes"
                :inert="activePage !== 'queue'"
              />
              <div
                class="mobile-header-actions"
                :inert="
                  activePage !== 'lyrics' && !(activePage === 'queue' && music.getPersonalFmMode)
                "
              >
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

      <!-- ═══ Layer 1 Base: Cover slot + Expanded song info + Shared playback controls ═══ -->
      <div class="mobile-cover-layout">
        <div class="mobile-phony-big-cover mobile-cover-slot" ref="phonyBigCoverRef"></div>
        <div class="mobile-big-controls">
          <div class="mobile-big-controls-inner" :style="contentShellStyle">
            <!-- Expanded song info (Layer 1 only) -->
            <div
              ref="songInfoRowRef"
              class="mobile-song-info-row"
              :inert="activePage !== 'cover'"
              :aria-hidden="activePage !== 'cover'"
            >
              <div ref="bigSongInfoRef" class="mobile-song-info">
                <Motion as-child :style="titleRealStyle">
                  <div class="name-wrapper" ref="nameWrapperRef">
                    <div class="name" ref="nameTextRef" :class="{ 'is-marquee': isNameOverflow }">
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
            <!-- Playback controls: always visible on Cover and Queue; auto-hide on portrait Lyrics. -->
            <div
              ref="playbackControlsRef"
              :class="[
                'mobile-controls-motion',
                {
                  'controls-hidden': controlsHidden,
                  'controls-following': controlsFollowing,
                },
              ]"
              :inert="controlsHidden"
              :aria-hidden="controlsHidden"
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
              <!-- Apple Music's bottom bar: lyrics and queue are peer toggles over the cover. -->
              <div class="mobile-bottom-bar">
                <button
                  type="button"
                  :aria-pressed="activePage === 'lyrics'"
                  :disabled="!hasLyrics && !lyricsPending"
                  :aria-label="$t('player.controls.lyrics')"
                  @click.stop="activePage === 'lyrics' ? $emit('closeLyrics') : $emit('openLyrics')"
                >
                  <component :is="activePage === 'lyrics' ? IconLyricsOn : IconLyricsOff" />
                </button>
                <OutputDeviceButton v-if="nativeOutput" @update:show="onControlMenuShow" />
                <button
                  type="button"
                  :aria-pressed="activePage === 'queue'"
                  :aria-label="$t('general.name.playlists')"
                  @click.stop="activePage === 'queue' ? $emit('closeQueue') : $emit('openQueue')"
                >
                  <component :is="activePage === 'queue' ? IconPlaylistOn : IconPlaylistOff" />
                </button>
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
        :layoutDependency="activePage"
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
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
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
type MobilePlayerPage = "cover" | "lyrics" | "queue";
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
  // Cover is Layer 1; lyrics and queue are peer pages sharing Layer 2's compact header.
  activePage: MobilePlayerPage;
  // 0 = Cover (Layer 1), 1 = Compact header (Layer 2: lyrics or queue).
  compactProgress: MotionValue<number>;
  // Within Layer 2: 0 = lyrics, 1 = queue.
  peerProgress: MotionValue<number>;
  // Mirrors BigPlayer's mobileOverlayVisible: gates all internal hit targets cleanly in this file.
  interactive: boolean;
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
  openLyrics: [];
  closeLyrics: [];
  openQueue: [];
  closeQueue: [];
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
// Direct DOM targets for per-frame non-inherited fade properties.
const lyricLayoutRef = ref<HTMLElement | null>(null);
const lyricBackdropRef = ref<HTMLElement | null>(null);
const queueLayoutRef = ref<HTMLElement | null>(null);
const smallControlsRef = ref<HTMLElement | null>(null);
const headerToolsRef = ref<HTMLElement | null>(null);
const songInfoRowRef = ref<HTMLElement | null>(null);
const queueListRef = ref<InstanceType<typeof PlayerQueueList> | null>(null);
const queueScrollTop = ref(0);
const suppressCoverClick = ref(false);
const playerTouch = ref<{
  id: number;
  x: number;
  y: number;
  dragging: boolean;
  // Where the touch started: the handle always closes the player; cover and header return Layer 2
  // peer pages (lyrics or queue) back to Cover.
  origin: "handle" | "cover" | "header";
  mode: "compact" | "close" | null;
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
const lyricControlsActive = computed(() => props.activePage === "lyrics" && music.showBigPlayer);
// Side by side (landscape) the controls sit beside the lyrics, not over them, so they stay up.
// The stylesheet's `@media (orientation: landscape)` block is the same query; keep them in step.
const sideBySideQuery = window.matchMedia("(orientation: landscape)");
const sideBySide = ref(sideBySideQuery.matches);
const syncSideBySide = () => {
  sideBySide.value = sideBySideQuery.matches;
};
const controlsHidden = computed(
  () => props.activePage === "lyrics" && !lyricControlsVisible.value && !sideBySide.value,
);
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

// ── Layer 1 ↔ Layer 2 (Lyrics | Queue) ───────────────────────────────────────
// Two orthogonal axes drive every page transition:
//   - `compactProgress` (0 = Cover, 1 = Compact header): BigPlayer moves artwork and texts between
//     Cover and Header slots on it; Cover info fades out over [0, 0.5] and the Header fades in over
//     [0.5, 1].
//   - `peerProgress` (0 = Lyrics, 1 = Queue): crossfades the two Layer 2 peer pages and header
//     tools while `compactProgress` stays pinned at 1.
const pagesRef = ref<HTMLElement | null>(null);
const compactProgress = props.compactProgress;
const peerProgress = props.peerProgress;
let compactAnimation: ReturnType<typeof animate> | null = null;
let peerAnimation: ReturnType<typeof animate> | null = null;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
// The finger's travel for a whole switch: about how far the artwork's foot moves up into the
// header on a phone.
const COMPACT_TRAVEL = 0.4;
const compactTravel = () =>
  (pagesRef.value?.clientHeight || window.innerHeight || 1) * COMPACT_TRAVEL;

// Reactive boundary flags (flip only on 0 / 1 crossings, never per frame).
const compactShown = ref(compactProgress.get() > 0);
const compactBelowOne = ref(compactProgress.get() < 1);
const lyricsRendered = ref(false);
const controlsFollowing = computed(() => controlsHidden.value && compactBelowOne.value);

// Write each derived fade straight to the exact DOM node that reads it (registered `inherits: false`
// except `--queue-fade`, which PlayerQueueList rows read), caching last-written numbers so idle
// peers incur zero style recalculations on any frame.
const lastCss = {
  coverFade: -1,
  compactFade: -1,
  lyricsFade: -1,
  queueFade: -1,
  modesFade: -1,
  actionsFade: -1,
  controlsReveal: -1,
};

const writePageProgressCss = (force = false) => {
  const c = clamp01(compactProgress.get());
  const p = clamp01(peerProgress.get());
  const coverFade = clamp01(1 - 2 * c);
  const compactFade = clamp01(2 * c - 1);
  const actionsFade = clamp01(1 - 2 * p);
  const modesFade = clamp01(2 * p - 1);
  const lyricsFade = compactFade * actionsFade;
  const queueFade = compactFade * modesFade;
  const controlsReveal = controlsHidden.value ? 1 - c : 0;

  if (force || coverFade !== lastCss.coverFade) {
    lastCss.coverFade = coverFade;
    songInfoRowRef.value?.style.setProperty("--cover-fade", String(coverFade));
  }
  if (force || compactFade !== lastCss.compactFade) {
    lastCss.compactFade = compactFade;
    smallControlsRef.value?.style.setProperty("--compact-fade", String(compactFade));
  }
  if (force || lyricsFade !== lastCss.lyricsFade) {
    lastCss.lyricsFade = lyricsFade;
    const val = String(lyricsFade);
    lyricLayoutRef.value?.style.setProperty("--lyrics-fade", val);
    lyricBackdropRef.value?.style.setProperty("--lyrics-fade", val);
  }
  if (force || queueFade !== lastCss.queueFade) {
    lastCss.queueFade = queueFade;
    queueLayoutRef.value?.style.setProperty("--queue-fade", String(queueFade));
  }
  if (force || modesFade !== lastCss.modesFade) {
    lastCss.modesFade = modesFade;
    headerToolsRef.value?.style.setProperty("--header-modes-fade", String(modesFade));
  }
  if (force || actionsFade !== lastCss.actionsFade) {
    lastCss.actionsFade = actionsFade;
    headerToolsRef.value?.style.setProperty("--header-actions-fade", String(actionsFade));
  }
  if (force || controlsReveal !== lastCss.controlsReveal) {
    lastCss.controlsReveal = controlsReveal;
    playbackControlsRef.value?.style.setProperty("--controls-reveal", String(controlsReveal));
  }

  const shown = c > 0;
  if (compactShown.value !== shown) compactShown.value = shown;
  const belowOne = c < 1;
  if (compactBelowOne.value !== belowOne) compactBelowOne.value = belowOne;
  const lyricsVis = lyricsFade > 0;
  if (lyricsRendered.value !== lyricsVis) lyricsRendered.value = lyricsVis;
};

const stopCompactCss = compactProgress.on("change", () => writePageProgressCss());
const stopPeerCss = peerProgress.on("change", () => writePageProgressCss());

const titleFrameStyle = computed(() => textFrameStyle(props.titleMotionStyle, props.titleMetrics));
const artistsFrameStyle = computed(() =>
  textFrameStyle(props.artistsMotionStyle, props.artistsMetrics),
);
const handleUiMotionStyle = computed<MotionStyleRecord>(() => ({
  ...props.contentShellStyle,
  ...props.handleMotionStyle,
}));
// Layer 1 only, where the artwork is the page; and not while it travels to or from the mini bar or
// into Layer 2's compact header, where a shrunk frame would land off its slot.
const coverShrunk = computed(
  () =>
    props.activePage === "cover" &&
    !props.textTravelling &&
    !compactShown.value &&
    (!music.getPlayState || music.getLoadingState),
);

const stopCompactAnimation = () => {
  compactAnimation?.stop();
  compactAnimation = null;
};

const stopPeerAnimation = () => {
  peerAnimation?.stop();
  peerAnimation = null;
};

const grabCompact = () => {
  const progress = clamp01(compactProgress.get());
  stopCompactAnimation();
  compactProgress.jump(progress);
  return progress;
};

const animateCompactTo = (target: number) => {
  stopCompactAnimation();
  if (
    prefersReducedMotion() ||
    (Math.abs(compactProgress.get() - target) < 1e-4 &&
      Math.abs(compactProgress.getVelocity()) < 1e-2)
  ) {
    compactProgress.set(target);
    return;
  }
  compactAnimation = animate(compactProgress, target, layerMotion.settle);
};

const animatePeerTo = (target: number) => {
  stopPeerAnimation();
  if (
    prefersReducedMotion() ||
    (Math.abs(peerProgress.get() - target) < 1e-4 && Math.abs(peerProgress.getVelocity()) < 1e-2)
  ) {
    peerProgress.set(target);
    return;
  }
  peerAnimation = animate(peerProgress, target, layerMotion.settle);
};

const settlePage = (page: MobilePlayerPage) => {
  if (page === "cover") {
    // Keep peerProgress unchanged so whichever Layer 2 page was active fades out cleanly without
    // crossfading toward the other peer while returning to Cover.
    stopPeerAnimation();
    animateCompactTo(0);
    return;
  }
  const targetPeer = page === "queue" ? 1 : 0;
  // When Layer 2 is not visible yet (compactProgress <= 0.5), snap peerProgress directly to the
  // incoming peer instead of crossfading through an invisible peer.
  if (compactProgress.get() <= 0.5 || prefersReducedMotion()) {
    stopPeerAnimation();
    peerProgress.jump(targetPeer);
  } else {
    animatePeerTo(targetPeer);
  }
  animateCompactTo(1);
};

const settleCompactFromGesture = () => {
  const velocity = compactProgress.getVelocity();
  const wasCompact = props.activePage !== "cover";
  const shouldBeCompact =
    Math.abs(velocity) > 0.6
      ? velocity > 0
      : // 位置阈值带方向偏置：从任一端出发都需拖过 35% 行程才切页
        compactProgress.get() > (wasCompact ? 0.65 : 0.35);

  animateCompactTo(shouldBeCompact ? 1 : 0);
  if (shouldBeCompact && props.activePage === "cover") {
    emit("openQueue");
  } else if (!shouldBeCompact && props.activePage === "queue") {
    emit("closeQueue");
  } else if (!shouldBeCompact && props.activePage === "lyrics") {
    emit("closeLyrics");
  }
};

const shouldIgnorePlayerSwipe = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      ".mobile-lyrics, .lyric-player-wrapper, .amll-lyric-player, .mobile-lyric-offset, .mobile-progress, .mobile-control-buttons, .mobile-volume, .mobile-header-actions, .mobile-header-modes, button, .n-button, [role='slider']",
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
  const origin: "handle" | "cover" | "header" =
    event.currentTarget instanceof Element
      ? event.currentTarget.matches(".mobile-thumb")
        ? "handle"
        : event.currentTarget.matches(".mobile-compact-header")
          ? "header"
          : "cover"
      : "cover";
  playerTouch.value = {
    id: touch.identifier,
    x: touch.clientX,
    y: touch.clientY,
    dragging: false,
    origin,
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
    const inLayer2 = props.activePage !== "cover";
    // Over Layer 2 (lyrics or queue) there is nothing further up: down on the handle closes the
    // whole player; down on the compact cover or metadata header pulls the active peer back to Cover.
    if (inLayer2 && deltaY < 0) {
      resetPlayerTouch();
      return;
    }
    if (start.origin === "header" && !inLayer2) {
      resetPlayerTouch();
      return;
    }
    start.dragging = true;
    start.mode = deltaY > 0 && (start.origin === "handle" || !inLayer2) ? "close" : "compact";
    if (start.mode === "close") {
      emit("closeDragStart");
    } else {
      // Pulling up from Cover opens the Queue peer page.
      if (!inLayer2) {
        stopPeerAnimation();
        peerProgress.jump(1);
      }
      start.progress = grabCompact();
      start.travel = compactTravel();
      if (start.origin !== "header") suppressCoverClick.value = true;
    }
  }

  if (start.mode === "close") {
    emit("closeDragMove", Math.max(0, deltaY));
    return;
  }

  // Layer 1 ↔ Layer 2 跟手推进 compactProgress
  compactProgress.set(clamp01(start.progress - deltaY / start.travel));
};

const handlePlayerTouchEnd = (event: TouchEvent) => {
  const start = playerTouch.value;
  // Another finger lifting is not the release.
  if (start && !touchById(event.changedTouches, start.id)) return;
  if (start?.dragging) {
    if (start.mode === "close") emit("closeDragEnd");
    if (start.mode === "compact") {
      settleCompactFromGesture();
      if (start.origin !== "header") {
        window.setTimeout(() => {
          suppressCoverClick.value = false;
        }, 180);
      }
    }
  }
  resetPlayerTouch();
};

const handlePlayerTouchCancel = () => {
  if (playerTouch.value?.dragging) {
    if (playerTouch.value.mode === "close") emit("closeDragCancel");
    else settlePage(props.activePage);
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
  // Over either Layer 2 peer page, tapping the compact artwork returns to Cover.
  if (props.activePage === "queue") emit("closeQueue");
  else if (props.activePage === "lyrics") emit("closeLyrics");
  else emit("openLyrics");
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
  const inList = event.target instanceof Element && event.target.closest(".player-queue-scroll");
  queueTouch.value = {
    id: touch.identifier,
    x: touch.clientX,
    y: touch.clientY,
    dragging: false,
    // Only the list scrolls; pulling down from the top of the list or an empty queue returns to Cover.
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
    start.progress = grabCompact();
    start.travel = compactTravel();
  }

  // 拖拽期间接管手势，阻止列表同时滚动（touchmove 未加 .passive 才能 preventDefault）
  if (event.cancelable) event.preventDefault();
  compactProgress.set(clamp01(start.progress - deltaY / start.travel));
};

const handleQueueTouchEnd = (event: TouchEvent) => {
  if (queueTouch.value && !touchById(event.changedTouches, queueTouch.value.id)) return;
  if (queueTouch.value?.dragging) settleCompactFromGesture();
  resetQueueTouch();
};

const handleQueueTouchCancel = () => {
  if (queueTouch.value?.dragging) settlePage(props.activePage);
  resetQueueTouch();
};

const scrollCurrentQueueSong = (smooth = false) => queueListRef.value?.scrollToCurrent(smooth);

watch(
  () => props.activePage,
  (page) => {
    // Closed with the player, the active Layer 2 page leaves with it; BigPlayer resets it after.
    if (!music.showBigPlayer) return;
    // 由父级状态（按钮/返回键/手势）驱动的切页走同一套弹簧动画；
    // 手势 settle 后 prop 翻转再次触发时，spring 从当前值与速度无缝续接。
    settlePage(page);
    if (page === "queue") nextTick(() => scrollCurrentQueueSong());
  },
);

watch(
  () => music.persistData.playSongIndex,
  () => {
    if (props.activePage === "queue") nextTick(() => scrollCurrentQueueSong(true));
  },
);

useBackPreview(() => {
  const presentation = navigation.current.value?.presentation;
  if (presentation !== "lyrics-player" && presentation !== "queue-player") return;
  if (props.activePage === "cover" || sideBySide.value) return;
  const from = grabCompact();
  return {
    move: (value) => compactProgress.set(clamp01(from - value * BACK_PREVIEW_DEPTH)),
    cancel: () => settlePage(props.activePage),
  };
});

useMotionInterruption(() => {
  controlsPointerId = null;
  scheduleLyricControlsHide();
  stopCompactAnimation();
  stopPeerAnimation();
  resetPlayerTouch();
  resetQueueTouch();
  suppressCoverClick.value = false;
  compactProgress.set(props.activePage === "cover" ? 0 : 1);
  if (props.activePage !== "cover") peerProgress.set(props.activePage === "queue" ? 1 : 0);
  writePageProgressCss(true);
});

const removeBeforeNavigation = navigation.onBeforeNavigation(() => {
  handlePlayerTouchCancel();
  handleQueueTouchCancel();
});
const removeCancelledNavigation = navigation.onNavigationCancelled(() => {
  settlePage(props.activePage);
});

onMounted(() => {
  writePageProgressCss(true);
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
  stopCompactAnimation();
  stopPeerAnimation();
  stopCompactCss();
  stopPeerCss();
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

  :deep(.mobile-cover-frame) {
    pointer-events: none;
    touch-action: none;
  }

  &.interactive {
    .mobile-thumb,
    :deep(.mobile-cover-frame) {
      pointer-events: auto;
    }

    &.page-cover .mobile-song-info-row {
      pointer-events: auto;
    }

    .mobile-controls-motion:not(.controls-hidden) {
      pointer-events: auto;
    }

    &.page-lyrics,
    &.page-queue {
      .mobile-compact-header {
        pointer-events: auto;
      }
    }

    &.page-lyrics {
      .mobile-lyric-layout {
        pointer-events: auto;
      }

      .mobile-lyric-layout.controls-visible :deep(.mobile-transl-toggle) {
        pointer-events: auto;
      }
    }

    &.page-queue .mobile-queue-panel {
      pointer-events: auto;
    }
  }
}

// Single stage grid shared by Layer 1 and both Layer 2 peer pages.
// Must not carry transform, will-change, opacity or z-index: it sits on the plus-lighter
// blend chain to .mobile-player-shell (isolation: isolate).
.mobile-player-stage {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-rows: [thumb] calc(var(--app-safe-area-top, 0px) + 30px) [main-view] 1fr;
  grid-template-columns: 1fr;
  min-width: 0;
  min-height: 0;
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

// ── Layer 2 Peer B: Queue ──
// Under the compact header, above the controls, on the big player's background. Not a stacking
// context, and nothing on it or its panel fades or transforms: the rows blend their own boxes
// (PlayerQueueList), and any of those would shut their plus-lighter in. They fade by inherited
// `--queue-fade`; the panel rises by `top`.
.mobile-queue-layout {
  --queue-fade: 0;
  grid-row: main-view;
  grid-column: 1 / 2;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: 1fr;
  pointer-events: none;
  overflow: hidden;
}

// Rows inset their content 8px inside their highlight, so covers and titles land on the gutter.
// The top padding sits under the compact header, the bottom one under the controls.
.mobile-queue-panel {
  grid-row: 1;
  grid-column: 1;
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

// ── AMLL .thumb ──
.mobile-thumb {
  grid-row: thumb;
  // Explicit, or auto-placement moves it to a new column beside the backdrop, which spans its row.
  grid-column: 1 / 2;
  justify-self: center;
  align-self: end;
  z-index: 80;
  cursor: pointer;
  pointer-events: none;
  touch-action: none;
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

// Non-inherited per-frame fade properties: written directly on the exact DOM element that reads
// each property (and explicitly inherited by direct children where needed) so animating a page
// switch never restyles unrelated subtrees.
@property --cover-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

@property --compact-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

@property --lyrics-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

@property --header-modes-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

@property --header-actions-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

@property --controls-reveal {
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

// ── Layer 2 Peer A: Lyrics ──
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
  // On the blending element itself, which keeps its plus-lighter blend intact during transitions.
  opacity: var(--lyrics-fade);
  pointer-events: none;
  // Same duration and curve as the controls (`.mobile-controls-motion`), so the lyrics make room
  // as they arrive and give the space back as they leave.
  transition: --mobile-lyric-bottom-inset var(--duration-500) var(--ease-out);

  &.controls-visible {
    --mobile-lyric-bottom-inset: calc(
      var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding)
    );
  }
}

// ── Shared Layer 2 Compact Header (Lyrics + Queue) ──
// The same grid as the lyric layer's first two rows, plus its 12px foot clearance so touches across
// the metadata band cannot reach the masked lyrics below. Its own plus-lighter group above both
// peer pages; pulling down anywhere on it returns the active Layer 2 peer page to Cover.
.mobile-compact-header {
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
  touch-action: none;
}

// Frosts what scrolls under the compact header in Lyrics, fading out below it so the lyrics sharpen
// as they leave. Between the lyric layer (2) and the header (4); artwork is far above (z-index 60).
// Visibility turns off as soon as `--lyrics-fade` hits 0 so Cover and Queue pay zero blur cost.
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
  opacity: var(--lyrics-fade);
  visibility: hidden;

  &.visible {
    visibility: visible;
  }
}

// ── Layer 1 Base: Cover slot + Expanded song info + Shared playback controls ──
// Always at z-index 3 so playback controls paint above both peer pages (lyrics: 2, queue: auto)
// without flipping z-index mid-gesture. Pointer events live strictly on its active children.
.mobile-cover-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 3;
  // The actual artwork is a sibling; this group contains only slots and controls.
  mix-blend-mode: plus-lighter;
  overflow-y: hidden;
  display: grid;
  // 独立留出封面与 metadata 的间距，矮视口缩小封面而不挤掉留白。
  grid-template-rows: 1em [cover-view] minmax(0, 1fr) 20px [controls-view] auto;
  grid-template-columns: var(--mobile-gutter) [main-view] 1fr var(--mobile-gutter);
  pointer-events: none;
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

// ── Compact Header Info & Tools ──
.mobile-small-controls {
  grid-row: controls;
  grid-column: info-side;
  align-self: center;
  opacity: var(--compact-fade);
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
    --header-modes-fade: inherit;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: var(--header-modes-fade);

    &[inert] {
      pointer-events: none;
    }
  }

  .mobile-header-actions {
    display: flex;
    align-items: center;
    gap: 12px;

    &[inert] {
      pointer-events: none;
    }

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
    --header-actions-fade: inherit;
    opacity: var(--header-actions-fade);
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
  // The controls come and go over this row's foot, above this layer (`.mobile-cover-layout`,
  // z-index 3) and adding to it: centred in what they leave, moving with the lyrics' mask edge.
  --mobile-lyric-bottom-inset: inherit;
  padding-bottom: var(--mobile-lyric-bottom-inset);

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
    pointer-events: none;

    // Gone in the first half of the compact rise, while its texts travel up into the header.
    > * {
      --cover-fade: inherit;
      opacity: var(--cover-fade);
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
  pointer-events: none;
  transition:
    opacity var(--duration-500) var(--ease-out),
    transform var(--duration-500) var(--ease-out);

  // Hidden controls sit a little low and rise into place, so they read as arriving.
  &.controls-hidden {
    opacity: 0;
    transform: translate3d(0, 12px, 0);
    pointer-events: none;

    @media (prefers-reduced-motion: reduce) {
      transform: none;
    }
  }

  // Pulling Lyrics back down toward Cover while controls are idle-hidden reveals them in step.
  &.controls-following {
    transition: none;
    opacity: var(--controls-reveal);
    transform: translate3d(0, calc((1 - var(--controls-reveal)) * 12px), 0);

    @media (prefers-reduced-motion: reduce) {
      transform: none;
    }
  }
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

// ═══ Landscape ═══
// A phone on its side or a short window: the controls column is taller than the screen, so the
// artwork and the controls sit side by side, and Layer 2's header and peer pages take the artwork's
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

  // Constrained to the left column so pointer interception in Layer 2 never covers the controls.
  .mobile-compact-header {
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
