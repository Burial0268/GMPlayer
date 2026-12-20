<template>
  <n-config-provider :theme="setting.getSiteTheme === 'dark' ? darkTheme : null" abstract>
    <div
      ref="containerRef"
      :class="[
        'mini-player-shell',
        { expanded, tinted, 'layer2-active': expanded && activeLayer === 2 },
      ]"
      :style="shellStyle"
      @mousedown="handleWindowDrag"
      @contextmenu.prevent
    >
      <!-- Full-bleed player background, matching BigPlayer (no z-index so plus-lighter blends through) -->
      <div :class="['mini-background-visual', { 'is-webgl': isWebglBackground }]">
        <BigPlayerBackground
          :songPicGradient="songPicGradient"
          :backgroundImageShow="backgroundMode"
          :hasPlayData="Boolean(state.songId || state.coverUrl)"
          :isPlaying="state.isPlaying"
          :actualPlaying="state.isPlaying"
          :fps="setting.fps"
          :blurAmount="setting.blurAmount"
          :contrastAmount="setting.contrastAmount"
          :renderScale="setting.renderScale"
          :coverImageUrl="coverUrl"
          :albumImageUrl="setting.albumImageUrl"
          :flowSpeed="setting.flowSpeed"
          :staticMode="backgroundStatic"
        />
      </div>

      <!-- Compact bar (350 x 80) -->
      <div v-if="!expanded" class="mini-compact" data-tauri-drag-region>
        <div
          v-button
          :aria-label="t('miniPlayer.expand')"
          :class="['compact-cover', { 'is-shrunk': !state.isPlaying || state.isLoading }]"
          @click.stop="toggleExpand"
        >
          <img :src="compactCoverUrl" alt="" />
        </div>

        <div class="compact-info" data-tauri-drag-region>
          <div class="compact-title">
            <OverflowMarquee :key="state.title" :speed="32">
              {{ state.title || "GMPlayer" }}
            </OverflowMarquee>
          </div>
          <div class="compact-subtitle">
            <Transition name="fade" mode="out-in">
              <div v-if="compactSubtitle" :key="compactSubtitle" class="subtitle-line">
                <OverflowMarquee :speed="28" :pause="0.8">{{ compactSubtitle }}</OverflowMarquee>
              </div>
            </Transition>
          </div>
        </div>

        <div class="compact-right">
          <div class="compact-win-actions">
            <button
              type="button"
              class="win-btn"
              :title="t('miniPlayer.expand')"
              :aria-label="t('miniPlayer.expand')"
              @click.stop="toggleExpand"
            >
              <n-icon size="14" :component="KeyboardArrowDownRound" />
            </button>
            <button
              type="button"
              class="win-btn"
              :title="t('miniPlayer.openMain')"
              :aria-label="t('miniPlayer.openMain')"
              @click.stop="openMain"
            >
              <n-icon size="13" :component="OpenInNewRound" />
            </button>
            <button
              type="button"
              class="win-btn close"
              :title="t('miniPlayer.close')"
              :aria-label="t('miniPlayer.close')"
              @click.stop="closeWindow"
            >
              <n-icon size="13" :component="CloseRound" />
            </button>
          </div>

          <div class="compact-transport">
            <button
              type="button"
              class="transport-btn"
              :aria-label="$t('player.controls.previous')"
              @click.stop="bridge.prevTrack()"
            >
              <n-icon size="22" :component="IconRewind" />
            </button>
            <button
              type="button"
              class="transport-btn play"
              :aria-label="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
              @click.stop="bridge.playPause()"
            >
              <Transition name="fade" mode="out-in">
                <n-spin v-if="state.isLoading" key="loading" :size="18" stroke="currentColor" />
                <n-icon
                  v-else
                  :key="state.isPlaying ? 'pause' : 'play'"
                  size="26"
                  :component="state.isPlaying ? IconPause : IconPlay"
                />
              </Transition>
            </button>
            <button
              type="button"
              class="transport-btn"
              :aria-label="$t('player.controls.next')"
              @click.stop="bridge.nextTrack()"
            >
              <n-icon size="22" :component="IconForward" />
            </button>
          </div>
        </div>

        <MiniProgress
          variant="hairline"
          :read-current-time="readCurrentTime"
          :duration="state.duration"
          :is-playing="state.isPlaying"
        />
      </div>

      <!-- Expanded mode (350 x 560) — Mobile BigPlayer two-layer architecture -->
      <div
        v-else
        ref="expandedStageRef"
        class="mini-expanded"
        :style="{ '--mini-lyric-controls-height': `${lyricControlsHeight}px` }"
        @pointermove.passive="handleStagePointerMove"
      >
        <!-- Top chrome: collapse + Mobile-style grabber bar + window actions -->
        <div class="mini-top-chrome" data-tauri-drag-region>
          <div class="chrome-left">
            <button
              type="button"
              class="chrome-btn"
              :title="t('miniPlayer.collapse')"
              :aria-label="t('miniPlayer.collapse')"
              @click.stop="toggleExpand"
            >
              <n-icon size="18" :component="KeyboardArrowUpRound" />
            </button>
          </div>

          <button
            type="button"
            class="mini-thumb"
            :aria-label="t('miniPlayer.collapse')"
            @click.stop="toggleExpand"
          >
            <span class="handle-bar" />
          </button>

          <div class="chrome-right">
            <button
              type="button"
              class="chrome-btn"
              :title="t('miniPlayer.openMain')"
              :aria-label="t('miniPlayer.openMain')"
              @click.stop="openMain"
            >
              <n-icon size="15" :component="OpenInNewRound" />
            </button>
            <button
              type="button"
              class="chrome-btn close"
              :title="t('miniPlayer.close')"
              :aria-label="t('miniPlayer.close')"
              @click.stop="closeWindow"
            >
              <n-icon size="16" :component="CloseRound" />
            </button>
          </div>
        </div>

        <!-- Layer 2: Compact header + full-bleed masked AMLL lyrics -->
        <div
          :class="[
            'mini-lyric-layout',
            { active: activeLayer === 2, 'controls-visible': lyricControlsVisible },
          ]"
          :inert="activeLayer !== 2"
          :aria-hidden="activeLayer !== 2"
        >
          <div ref="phonySmallCoverRef" class="mini-phony-small-cover mini-cover-slot" />

          <div class="mini-small-controls">
            <div class="mini-song-info">
              <div class="name">
                <OverflowMarquee :key="state.title" :speed="32">
                  {{ state.title || $t("other.noSong") }}
                </OverflowMarquee>
              </div>
              <div v-if="artistText" class="artists">
                <OverflowMarquee :key="artistText" :speed="28">{{ artistText }}</OverflowMarquee>
              </div>
            </div>
            <div class="mini-header-actions">
              <button
                type="button"
                class="header-action-btn"
                :aria-label="$t(state.isLiked ? 'player.controls.unlike' : 'player.controls.like')"
                @click.stop="bridge.toggleLike()"
              >
                <n-icon size="22" :component="state.isLiked ? StarRound : StarBorderRound" />
              </button>
            </div>
          </div>

          <div v-if="hasLyrics" class="mini-lyric">
            <MiniLyricPlayer
              :lines="amllLines"
              :is-playing="state.isPlaying"
              :active="expanded && activeLayer === 2"
              :get-current-time="bridge.getCurrentTime"
              :settings="bridge.settings"
              @seek="handleSeek"
              @interact="revealLyricControls"
            />
          </div>
          <div
            v-else
            class="mini-no-lyrics"
            @wheel.passive="revealLyricControls"
            @click="revealLyricControls"
          >
            <span>{{ emptyNoticeText }}</span>
          </div>
        </div>

        <!-- Layer 1: Big cover slot + shared playback controls (auto-hides on Layer 2) -->
        <div :class="['mini-cover-layout', { 'lyric-layer': activeLayer === 2 }]">
          <div ref="phonyBigCoverRef" class="mini-phony-big-cover mini-cover-slot" />

          <div
            :class="['mini-big-controls', { 'lyric-controls-visible': lyricControlsVisible }]"
            :inert="activeLayer === 2 && !lyricControlsVisible"
            :aria-hidden="activeLayer === 2 && !lyricControlsVisible"
          >
            <!-- Expanded song info row (hidden in Layer 2 where the compact header owns it) -->
            <div
              class="mini-song-info-row"
              :inert="activeLayer === 2"
              :aria-hidden="activeLayer === 2"
            >
              <div class="mini-song-info">
                <div class="name">
                  <OverflowMarquee :key="state.title" :speed="34">
                    {{ state.title || $t("other.noSong") }}
                  </OverflowMarquee>
                </div>
                <div v-if="artistText" class="artists">
                  <OverflowMarquee :key="artistText" :speed="28">{{ artistText }}</OverflowMarquee>
                </div>
              </div>
              <div class="mini-header-actions">
                <button
                  type="button"
                  class="header-action-btn"
                  :aria-label="
                    $t(state.isLiked ? 'player.controls.unlike' : 'player.controls.like')
                  "
                  @click.stop="bridge.toggleLike()"
                >
                  <n-icon size="24" :component="state.isLiked ? StarRound : StarBorderRound" />
                </button>
              </div>
            </div>

            <!-- Shared playback controls: visible on Layer 1, auto-hiding overlay on Layer 2 -->
            <div
              ref="playbackControlsRef"
              class="mini-controls-motion"
              @mouseenter="handleControlsMouseEnter"
              @mouseleave="handleControlsMouseLeave"
              @pointerdown.capture="holdLyricControls"
              @click.capture="scheduleLyricControlsHide"
              @focusin="handleControlsFocusIn"
              @focusout="scheduleLyricControlsHide"
            >
              <MiniProgress
                :read-current-time="readCurrentTime"
                :duration="state.duration"
                :is-playing="state.isPlaying"
                @seek="handleSeek"
              />
              <MiniControls
                :is-playing="state.isPlaying"
                :is-loading="state.isLoading"
                :volume="state.volume"
                :play-mode="state.playMode"
                :active-layer="activeLayer"
                @play-pause="bridge.playPause()"
                @prev="bridge.prevTrack()"
                @next="bridge.nextTrack()"
                @update:volume="handleVolumeChange"
                @toggle-mute="toggleMute"
                @cycle-play-mode="bridge.cyclePlayMode()"
                @switch-layer="switchLayer"
              />
            </div>
          </div>
        </div>

        <!-- Single visible cover frame springing between Layer 1 big slot & Layer 2 small slot -->
        <MiniCoverFrame
          :visible="coverReady"
          :motion-style="coverFrameStyle"
          :cover-url="coverUrl"
          :shrunk="coverShrunk"
          :dimmed="coverShrunk && state.isLoading"
          :aria-label="$t('player.controls.lyrics')"
          @click="switchLayer"
        />
      </div>
    </div>
  </n-config-provider>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { darkTheme } from "naive-ui";
import { useI18n } from "vue-i18n";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CloseRound,
  KeyboardArrowDownRound,
  KeyboardArrowUpRound,
  OpenInNewRound,
  StarBorderRound,
  StarRound,
} from "@vicons/material";
import useSettingDataStore from "@/store/settingData";
import useSiteDataStore from "@/store/siteData";
import { isTauri } from "@/utils/tauri/core/runtime";
import { usePlayerBridge } from "@/utils/tauri/player/bridge";
import { windowManager } from "@/utils/tauri/window/manager";
import { vButton } from "@/utils/ui/buttonRole";
import { getLyricEmptyNoticeKey, hasRealLyrics, type AMLLLine } from "@/utils/LyricsProcessor";
import BigPlayerBackground from "@/components/Player/BigPlayer/BigPlayerBackground.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import IconPlay from "@/components/Player/icons/IconPlay.vue";
import IconPause from "@/components/Player/icons/IconPause.vue";
import IconForward from "@/components/Player/icons/IconForward.vue";
import IconRewind from "@/components/Player/icons/IconRewind.vue";
import MiniCoverFrame from "./MiniCoverFrame.vue";
import MiniProgress from "./MiniProgress.vue";
import MiniControls from "./MiniControls.vue";
import MiniLyricPlayer from "./MiniLyricPlayer.vue";
import { useMiniCoverFrame } from "./useMiniCoverFrame";

const COMPACT_SIZE = { width: 350, height: 80 } as const;
const EXPANDED_SIZE = { width: 350, height: 560 } as const;
const EXPANDED_HEIGHT_THRESHOLD = 200;
const SIZE_DRIFT_TOLERANCE_PX = 4;
const LYRIC_CONTROLS_IDLE_MS = 3000;
const BOTTOM_REVEAL_ZONE_PX = 96;

function isExpandedViewport(): boolean {
  return typeof window !== "undefined" && window.innerHeight >= EXPANDED_HEIGHT_THRESHOLD;
}

const { t } = useI18n();
const setting = useSettingDataStore();
const site = useSiteDataStore();
const bridge = usePlayerBridge();
const { state } = bridge;

// `tauri_plugin_window_state` restores the previous geometry across close/reopen,
// so derive the initial mode from the actual viewport height instead of assuming compact.
const expanded = ref(isExpandedViewport());
const activeLayer = ref<1 | 2>(1);
const previousVolume = ref(0.7);
const pageVisible = ref(
  typeof document === "undefined" ? true : document.visibilityState === "visible",
);

// Passed to leaf MiniProgress so index.vue never tracks the 10Hz clock ref.
const readCurrentTime = () => bridge.currentTime.value;

// Keep html[data-theme] synced with the app theme so teleported glass overlays
// (GlassSheet / ActionMenu used by OutputDeviceButton) inherit the same tokens as main.
watch(
  () => setting.getSiteTheme,
  (siteTheme) => {
    document.documentElement.dataset.theme = siteTheme;
    document.documentElement.style.colorScheme = siteTheme;
  },
  { immediate: true },
);

// ── Background & tinting (mirrors BigPlayer/index.vue) ───────────────────

const backgroundMode = computed(() => setting.backgroundImageShow || "eplor");
const isWebglBackground = computed(
  () => backgroundMode.value === "eplor" || backgroundMode.value === "blur",
);
const tinted = computed(() => Boolean(setting.immersivePlayer));
const accentRgb = computed(() => state.accentColor || site.songPicColor || "239, 239, 239");
const songPicGradient = computed(
  () => site.songPicGradient || `linear-gradient(-45deg, rgb(${accentRgb.value}), #111)`,
);
const coverUrl = computed(() => state.coverUrlLarge || state.coverUrl || "/images/pic/default.png");
const compactCoverUrl = computed(
  () => state.coverUrl || state.coverUrlLarge || "/images/pic/default.png",
);
// Pause WebGL only when hidden (same as BigPlayer): pausing on `!state.isPlaying` prevents
// `setAlbum()` and compact↔expanded resizes from drawing a frame, leaving the canvas blank.
const backgroundStatic = computed(() => !pageVisible.value);

const shellStyle = computed(() => ({
  "--cover-bg": songPicGradient.value,
  "--main-cover-color": `rgb(${tinted.value ? accentRgb.value : "255,255,255"})`,
  "--main-cover-mix-color": tinted.value
    ? `color-mix(in srgb, rgb(${accentRgb.value}) 72%, rgb(239, 239, 239) 28%)`
    : "rgb(239, 239, 239)",
}));

// ── Metadata & lyrics ────────────────────────────────────────────────────

const artistText = computed(() => {
  const artists = state.artistList?.length
    ? state.artistList.map((a) => a.name).join(" / ")
    : state.artist || "";
  // The main window's "过渡" tag: an AutoMix is playing into this song.
  return state.mixing && artists ? `${t("player.autoMixTransition")} · ${artists}` : artists;
});

const amllLines = shallowRef<AMLLLine[]>([]);
const hasLyrics = computed(
  () => hasRealLyrics(bridge.lyricData.value) && amllLines.value.length > 0,
);
const emptyNoticeText = computed(() => {
  const key = getLyricEmptyNoticeKey(bridge.lyricData.value);
  return key ? t(key) : "";
});

watch(
  () => bridge.lyricData.value,
  (data) => {
    amllLines.value = hasRealLyrics(data) && data?.amllLines?.length ? data.amllLines : [];
  },
  { immediate: true },
);

const currentLyricLine = computed(() => {
  if (expanded.value || !state.isPlaying || !hasRealLyrics(bridge.lyricData.value)) return "";
  const lrc = bridge.lyricData.value?.lrc;
  if (!lrc?.length) return "";
  const idx = bridge.lyricIndex.value;
  if (idx < 0 || idx >= lrc.length) return "";
  return lrc[idx]?.content || "";
});

const compactSubtitle = computed(() => currentLyricLine.value || artistText.value);

// ── Cover frame (Mobile BigPlayer single-artwork pattern) ────────────────

const containerRef = ref<HTMLElement | null>(null);
const expandedStageRef = ref<HTMLElement | null>(null);
const phonyBigCoverRef = ref<HTMLElement | null>(null);
const phonySmallCoverRef = ref<HTMLElement | null>(null);

const { coverReady, coverFrameStyle, animateCoverFrame, setupResizeObserver, resetCoverFrame } =
  useMiniCoverFrame(expandedStageRef, phonyBigCoverRef, phonySmallCoverRef, activeLayer);

const coverShrunk = computed(
  () => activeLayer.value === 1 && (!state.isPlaying || state.isLoading),
);

watch(activeLayer, () => {
  if (!expanded.value) return;
  nextTick(() => {
    requestAnimationFrame(animateCoverFrame);
  });
});

// ── Layer 2 auto-hiding controls (mirrors MobilePlayerLayout) ────────────

const playbackControlsRef = ref<HTMLElement | null>(null);
const lyricControlsHeight = ref(0);
const lyricControlsVisible = ref(false);
const lyricControlsActive = computed(() => expanded.value && activeLayer.value === 2);

let lyricControlsTimer: ReturnType<typeof setTimeout> | null = null;
let controlsPointerId: number | null = null;
let controlsHovered = false;
let controlsResizeObserver: ResizeObserver | null = null;

function clearLyricControlsTimer(): void {
  if (lyricControlsTimer !== null) {
    clearTimeout(lyricControlsTimer);
    lyricControlsTimer = null;
  }
}

function scheduleLyricControlsHide(): void {
  clearLyricControlsTimer();
  if (
    !lyricControlsActive.value ||
    !lyricControlsVisible.value ||
    controlsPointerId !== null ||
    controlsHovered
  ) {
    return;
  }
  lyricControlsTimer = setTimeout(() => {
    lyricControlsTimer = null;
    // Hold only for keyboard focus (`:focus-visible`), not mouse-click focus on `<button>`s,
    // which otherwise lingers after the pointer leaves and locks the overlay open.
    if (playbackControlsRef.value?.querySelector(":focus-visible")) return;
    lyricControlsVisible.value = false;
  }, LYRIC_CONTROLS_IDLE_MS);
}

function handleControlsFocusIn(event: FocusEvent): void {
  if (event.target instanceof Element && event.target.matches(":focus-visible")) {
    clearLyricControlsTimer();
  }
}

function revealLyricControls(): void {
  if (!lyricControlsActive.value) return;
  lyricControlsVisible.value = true;
  scheduleLyricControlsHide();
}

function handleControlsMouseEnter(): void {
  controlsHovered = true;
  clearLyricControlsTimer();
}

function handleControlsMouseLeave(): void {
  controlsHovered = false;
  scheduleLyricControlsHide();
}

function holdLyricControls(event: PointerEvent): void {
  if (!lyricControlsActive.value || !lyricControlsVisible.value) return;
  controlsPointerId = event.pointerId;
  clearLyricControlsTimer();
}

function releaseLyricControls(event: PointerEvent): void {
  if (event.pointerId !== controlsPointerId) return;
  controlsPointerId = null;
  scheduleLyricControlsHide();
}

function handleStagePointerMove(event: PointerEvent): void {
  if (!lyricControlsActive.value) return;
  const stage = expandedStageRef.value;
  if (!stage) return;
  const rect = stage.getBoundingClientRect();
  if (event.clientY >= rect.bottom - BOTTOM_REVEAL_ZONE_PX) {
    revealLyricControls();
  }
}

function observePlaybackControls(): void {
  controlsResizeObserver?.disconnect();
  controlsResizeObserver = null;
  if (!playbackControlsRef.value) return;
  controlsResizeObserver = new ResizeObserver(([entry]) => {
    lyricControlsHeight.value = entry.contentRect.height;
  });
  controlsResizeObserver.observe(playbackControlsRef.value);
}

watch(
  lyricControlsActive,
  (active) => {
    clearLyricControlsTimer();
    controlsPointerId = null;
    controlsHovered = false;
    lyricControlsVisible.value = false;
    if (active) revealLyricControls();
  },
  { immediate: true },
);

// ── Playback actions ─────────────────────────────────────────────────────

function handleSeek(val: number): void {
  bridge.seek(val);
}

function handleVolumeChange(val: number): void {
  if (val > 0) previousVolume.value = val;
  bridge.setVolume(val);
}

function toggleMute(): void {
  if (state.volume > 0) {
    previousVolume.value = state.volume;
    bridge.setVolume(0);
  } else {
    bridge.setVolume(previousVolume.value || 0.7);
  }
}

function switchLayer(): void {
  activeLayer.value = activeLayer.value === 1 ? 2 : 1;
}

// ── Window actions & dragging ────────────────────────────────────────────

const DRAG_BLOCK_SELECTOR = [
  "button",
  "a",
  "input",
  "[role='button']",
  "[role='slider']",
  ".bouncing-slider",
  ".mini-cover-frame",
  ".compact-cover",
  ".mini-lyric-player",
  ".mini-no-lyrics",
  ".mini-controls-motion",
  ".mini-header-actions",
].join(",");

function handleWindowDrag(event: MouseEvent): void {
  if (event.button !== 0 || event.detail > 1 || !isTauri()) return;
  const target = event.target;
  // Elements carrying `data-tauri-drag-region` are handled by Tauri's own drag listener.
  if (
    !(target instanceof Element) ||
    target.closest(DRAG_BLOCK_SELECTOR) ||
    target.closest("[data-tauri-drag-region]")
  )
    return;
  event.preventDefault();
  void getCurrentWindow()
    .startDragging()
    .catch(() => {});
}

let isToggling = false;
let pendingToggleTarget: boolean | null = null;
let pendingToggleTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingToggle(): void {
  pendingToggleTarget = null;
  if (pendingToggleTimer !== null) {
    clearTimeout(pendingToggleTimer);
    pendingToggleTimer = null;
  }
}

function attachExpandedObservers(): void {
  void nextTick(() => {
    if (!expanded.value) return;
    setupResizeObserver();
    observePlaybackControls();
    requestAnimationFrame(() => {
      if (!expanded.value) return;
      setupResizeObserver();
    });
  });
}

function detachExpandedObservers(): void {
  resetCoverFrame();
  controlsResizeObserver?.disconnect();
  controlsResizeObserver = null;
  clearLyricControlsTimer();
}

function syncModeWithViewport(normalizeSize = false): void {
  const shouldExpand = isExpandedViewport();
  if (shouldExpand !== expanded.value) {
    if (shouldExpand) {
      expanded.value = true;
      attachExpandedObservers();
    } else {
      detachExpandedObservers();
      activeLayer.value = 1;
      expanded.value = false;
    }
  } else if (shouldExpand) {
    attachExpandedObservers();
  }

  if (!normalizeSize || !isTauri()) return;
  const target = shouldExpand ? EXPANDED_SIZE : COMPACT_SIZE;
  if (
    Math.abs(window.innerWidth - target.width) > SIZE_DRIFT_TOLERANCE_PX ||
    Math.abs(window.innerHeight - target.height) > SIZE_DRIFT_TOLERANCE_PX
  ) {
    void windowManager.resizeWindow("mini-player", target.width, target.height).catch(() => {});
  }
}

function handleWindowResize(): void {
  const shouldExpand = isExpandedViewport();
  if (pendingToggleTarget !== null) {
    if (shouldExpand === pendingToggleTarget) {
      clearPendingToggle();
      if (expanded.value) attachExpandedObservers();
    }
    return;
  }
  if (isToggling) return;
  if (shouldExpand !== expanded.value) {
    syncModeWithViewport();
  }
}

async function toggleExpand(): Promise<void> {
  if (isToggling) return;
  isToggling = true;
  const nextExpanded = !expanded.value;
  clearPendingToggle();
  pendingToggleTarget = nextExpanded;
  pendingToggleTimer = setTimeout(clearPendingToggle, 500);
  try {
    if (nextExpanded) {
      await windowManager.resizeWindow("mini-player", EXPANDED_SIZE.width, EXPANDED_SIZE.height);
      expanded.value = true;
      attachExpandedObservers();
    } else {
      detachExpandedObservers();
      activeLayer.value = 1;
      expanded.value = false;
      await windowManager.resizeWindow("mini-player", COMPACT_SIZE.width, COMPACT_SIZE.height);
    }
  } catch (err) {
    clearPendingToggle();
    console.warn("[MiniPlayer] Could not resize window:", err);
  } finally {
    isToggling = false;
  }
}

function closeWindow(): void {
  detachExpandedObservers();
  windowManager.closeWindow("mini-player");
}

function openMain(): void {
  windowManager.showWindow("main");
  windowManager.focusWindow("main");
}

// ── Lifecycle ────────────────────────────────────────────────────────────

function handleVisibilityChange(): void {
  pageVisible.value = document.visibilityState === "visible";
}

onMounted(() => {
  syncModeWithViewport(true);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("resize", handleWindowResize);
  window.addEventListener("pointerup", releaseLyricControls, true);
  window.addEventListener("pointercancel", releaseLyricControls, true);
});

onBeforeUnmount(() => {
  clearPendingToggle();
  detachExpandedObservers();
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.removeEventListener("resize", handleWindowResize);
  window.removeEventListener("pointerup", releaseLyricControls, true);
  window.removeEventListener("pointercancel", releaseLyricControls, true);
});
</script>

<style lang="scss" scoped>
@property --mini-lyric-bottom-inset {
  syntax: "<length>";
  inherits: true;
  initial-value: 0px;
}

.mini-player-shell {
  --mini-title-opacity: 1;
  --mini-artists-opacity: 0.7;
  --mini-time-opacity: 0.5;

  &.tinted {
    --mini-title-opacity: 0.85;
    --mini-artists-opacity: 0.6;
    --mini-time-opacity: 0.6;
  }

  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
  color: var(--main-cover-color, #fff);
  font-family: var(--font-family-ui);
  user-select: none;
  box-sizing: border-box;
}

// Same rule as BigPlayer/index.vue: pure black behind WebGL canvas avoids grey banding,
// and no z-index here keeps the sibling content's plus-lighter chain intact.
.mini-background-visual {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;

  &.is-webgl {
    background: #000;
  }

  :deep(.big-player-background) {
    z-index: 0;
  }
}

// ── Compact Bar (350 x 80) ───────────────────────────────────────────────

.mini-compact {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 12px 12px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;

  .compact-cover {
    width: 52px;
    height: 52px;
    border-radius: 10px;
    overflow: hidden;
    flex-shrink: 0;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32);
    transition:
      scale var(--duration-400) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    &.is-shrunk {
      scale: 0.95;
    }

    &:active {
      transform: scale(0.94);
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
  }

  .compact-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    mix-blend-mode: plus-lighter;

    .compact-title {
      font-size: 0.875rem;
      font-weight: 600;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-title-opacity);
      mix-blend-mode: plus-lighter;
      overflow: hidden;
    }

    .compact-subtitle {
      min-height: 16px;
      font-size: 0.72rem;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-artists-opacity);
      mix-blend-mode: plus-lighter;
      overflow: hidden;

      .subtitle-line {
        width: 100%;
        min-width: 0;
      }
    }
  }

  .compact-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: space-between;
    height: 100%;
    flex-shrink: 0;
    mix-blend-mode: plus-lighter;
  }

  .compact-win-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-top: -4px;
    margin-right: -4px;

    .win-btn {
      appearance: none;
      border: none;
      background: transparent;
      width: 20px;
      height: 20px;
      padding: 0;
      border-radius: var(--radius-xs);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: 0.42;
      cursor: pointer;
      transition:
        opacity var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out);

      @media (hover: hover) {
        &:hover {
          opacity: 0.95;
          background-color: rgba(255, 255, 255, 0.12);
        }

        &.close:hover {
          background-color: rgba(232, 65, 66, 0.75);
          color: #fff;
        }
      }
    }
  }

  .compact-transport {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-bottom: -2px;

    .transport-btn {
      appearance: none;
      border: none;
      background: transparent;
      width: 30px;
      height: 30px;
      padding: 0;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: 0.88;
      cursor: pointer;
      transition:
        opacity var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out),
        transform var(--duration-150) var(--ease-out);

      &.play {
        width: 34px;
        height: 34px;
        opacity: 1;
      }

      @media (hover: hover) {
        &:hover {
          opacity: 1;
          background-color: rgba(255, 255, 255, 0.1);
        }
      }

      &:active {
        transform: scale(0.9);
      }
    }
  }
}

// ── Expanded Mode (Mobile BigPlayer Layout Philosophy) ───────────────────

.mini-expanded {
  position: relative;
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-rows: [chrome] 34px [main-view] 1fr;
  grid-template-columns: 1fr;
  min-width: 0;
  min-height: 0;
}

.mini-top-chrome {
  grid-row: chrome;
  grid-column: 1 / 2;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  padding: 6px 10px 0;
  mix-blend-mode: plus-lighter;
  z-index: 80;

  .chrome-left {
    display: flex;
    align-items: center;
    justify-content: flex-start;
  }

  .chrome-right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 2px;
  }

  .mini-thumb {
    appearance: none;
    border: none;
    background: transparent;
    width: 56px;
    height: 20px;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;

    .handle-bar {
      width: 36px;
      height: 4px;
      border-radius: 2px;
      background: color-mix(
        in srgb,
        var(--main-cover-mix-color, rgb(239, 239, 239)) 32%,
        transparent
      );
      transition: background-color var(--duration-200) var(--ease-out);
    }

    @media (hover: hover) {
      &:hover .handle-bar {
        background: color-mix(
          in srgb,
          var(--main-cover-mix-color, rgb(239, 239, 239)) 58%,
          transparent
        );
      }
    }
  }

  .chrome-btn {
    appearance: none;
    border: none;
    background: transparent;
    width: 24px;
    height: 24px;
    padding: 0;
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: 0.45;
    cursor: pointer;
    transition:
      opacity var(--duration-150) var(--ease-out),
      background-color var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        opacity: 0.95;
        background-color: rgba(255, 255, 255, 0.12);
      }

      &.close:hover {
        background-color: rgba(232, 65, 66, 0.78);
        color: #fff;
      }
    }
  }
}

.mini-cover-slot {
  position: relative;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

// ── Layer 2: Compact header + full-bleed lyrics ──────────────────────────

.mini-lyric-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-rows: 6px [controls] 52px [lyric-view] minmax(0, 1fr);
  grid-template-columns: 18px [cover-side] 52px [info-side] minmax(0, 1fr) 18px;
  mix-blend-mode: plus-lighter;
  pointer-events: none;
  transition: --mini-lyric-bottom-inset var(--duration-500) var(--ease-out);

  &.active {
    pointer-events: auto;
  }

  &.controls-visible {
    --mini-lyric-bottom-inset: calc(var(--mini-lyric-controls-height, 0px) + 14px);
  }
}

.mini-phony-small-cover {
  grid-row: controls;
  grid-column: cover-side;
  justify-self: start;
  align-self: center;
  width: 52px;
  height: 52px;
  aspect-ratio: 1 / 1;
}

.mini-small-controls {
  grid-row: controls;
  grid-column: info-side;
  align-self: center;
  padding-left: 12px;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  z-index: 3;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--duration-400) var(--ease-out);

  .mini-song-info {
    flex: 1;
    min-width: 0;
    overflow: hidden;

    .name {
      font-weight: 600;
      font-size: 0.92rem;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-title-opacity);
      mix-blend-mode: plus-lighter;
      margin-bottom: 2px;
    }

    .artists {
      font-size: 0.74rem;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-artists-opacity);
      mix-blend-mode: plus-lighter;
    }
  }
}

.mini-lyric {
  grid-row: controls / -1;
  grid-column: 1 / -1;
  min-height: 0;
  position: relative;
  z-index: 1;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--duration-400) var(--ease-out);
  -webkit-mask: linear-gradient(
    180deg,
    transparent 0,
    transparent 52px,
    rgba(0, 0, 0, 0.55) 74px,
    #000 104px,
    #000 calc(100% - var(--mini-lyric-bottom-inset, 0px) - 40px),
    transparent calc(100% - var(--mini-lyric-bottom-inset, 0px))
  );
  mask: linear-gradient(
    180deg,
    transparent 0,
    transparent 52px,
    rgba(0, 0, 0, 0.55) 74px,
    #000 104px,
    #000 calc(100% - var(--mini-lyric-bottom-inset, 0px) - 40px),
    transparent calc(100% - var(--mini-lyric-bottom-inset, 0px))
  );
}

.mini-no-lyrics {
  grid-row: lyric-view;
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--duration-400) var(--ease-out);

  span {
    font-size: 0.95rem;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: 0.5;
  }
}

// ── Layer 1: Big cover + shared controls ─────────────────────────────────

.mini-cover-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 1;
  mix-blend-mode: plus-lighter;
  overflow: hidden;
  display: grid;
  grid-template-rows: 8px [cover-view] minmax(0, 1fr) 16px [controls-view] auto;
  grid-template-columns: 20px [main-view] 1fr 20px;
  pointer-events: auto;

  &.lyric-layer {
    z-index: 3;
    pointer-events: none;

    .mini-song-info-row {
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition:
        opacity var(--duration-200) var(--ease-out),
        visibility 0s linear var(--duration-200);
    }
  }
}

.mini-phony-big-cover {
  grid-row: cover-view;
  grid-column: main-view;
  justify-self: center;
  align-self: center;
  aspect-ratio: 1 / 1;
  width: 100%;
  max-height: 100%;
}

.mini-big-controls {
  grid-row: controls-view;
  grid-column: main-view;
  min-width: 0;
  z-index: 2;
  padding-bottom: 12px;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  text-shadow: 0 0 0.3em color-mix(in srgb, currentColor 15%, transparent);
  opacity: 1;
  transition:
    opacity var(--duration-500) var(--ease-out),
    transform var(--duration-500) var(--ease-out);

  .mini-song-info-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 14px;
    transition: opacity var(--duration-200) var(--ease-out);

    .mini-song-info {
      flex: 1;
      min-width: 0;
      overflow: hidden;

      .name {
        font-weight: 600;
        font-size: 1.08rem;
        line-height: 1.3;
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        opacity: var(--mini-title-opacity);
        mix-blend-mode: plus-lighter;
        margin-bottom: 3px;
      }

      .artists {
        font-size: 0.82rem;
        line-height: 1.3;
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        opacity: var(--mini-artists-opacity);
        mix-blend-mode: plus-lighter;
      }
    }
  }
}

.mini-header-actions {
  display: flex;
  align-items: center;
  margin-left: 12px;
  flex-shrink: 0;

  .header-action-btn {
    appearance: none;
    border: none;
    background: transparent;
    padding: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.8;
    cursor: pointer;
    transition:
      opacity var(--duration-150) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        opacity: 1;
      }
    }

    &:active {
      opacity: 0.5;
      transform: scale(0.9);
    }
  }
}

.mini-controls-motion {
  display: block;
}

// ── Layer 2 active state transitions (identical to BigPlayer/index.vue) ──

.mini-player-shell.layer2-active {
  .mini-small-controls {
    opacity: 1;
    pointer-events: auto;
    transition: opacity var(--duration-200) var(--ease-out) 0.22s;
  }

  .mini-lyric,
  .mini-no-lyrics {
    opacity: 1;
    pointer-events: auto;
    transition: opacity var(--duration-500) var(--ease-out) 0.28s;
  }

  .mini-big-controls {
    opacity: 0;
    transform: translate3d(0, 12px, 0);
    pointer-events: none;

    &.lyric-controls-visible {
      opacity: 1;
      transform: none;

      .mini-controls-motion {
        pointer-events: auto;
      }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .mini-big-controls {
      transform: none;
    }
  }
}
</style>
