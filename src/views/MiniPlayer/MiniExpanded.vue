<!-- The small player, 350 x 560: two layers, the big cover and the lyrics, as on the phone. -->
<template>
  <div
    ref="stage"
    :class="['mini-expanded', { 'layer2-active': overLyrics }]"
    :style="{ '--mini-lyric-controls-height': `${controlsHeight}px` }"
    @pointermove.passive="onStageMove"
  >
    <div class="mini-top-chrome" data-tauri-drag-region>
      <div class="chrome-left">
        <button
          type="button"
          class="chrome-btn"
          :title="$t('miniPlayer.collapse')"
          :aria-label="$t('miniPlayer.collapse')"
          @click.stop="$emit('collapse')"
        >
          <n-icon size="18" :component="KeyboardArrowUpRound" />
        </button>
      </div>

      <button
        type="button"
        class="mini-thumb"
        :aria-label="$t('miniPlayer.collapse')"
        @click.stop="$emit('collapse')"
      >
        <span class="handle-bar" />
      </button>

      <div class="chrome-right">
        <button
          type="button"
          class="chrome-btn"
          :title="$t('miniPlayer.openMain')"
          :aria-label="$t('miniPlayer.openMain')"
          @click.stop="$emit('openMain')"
        >
          <n-icon size="15" :component="OpenInNewRound" />
        </button>
        <button
          type="button"
          class="chrome-btn close"
          :title="$t('miniPlayer.close')"
          :aria-label="$t('miniPlayer.close')"
          @click.stop="$emit('close')"
        >
          <n-icon size="16" :component="CloseRound" />
        </button>
      </div>
    </div>

    <!-- Layer 2: a small cover and the song over the lyrics -->
    <div
      :class="['mini-lyric-layout', { active: overLyrics, 'controls-visible': controlsShown }]"
      :inert="!overLyrics"
      :aria-hidden="!overLyrics"
    >
      <div ref="smallSlot" class="mini-phony-small-cover mini-cover-slot" />

      <div class="mini-small-controls">
        <MiniSongInfo v-bind="song" @like="bridge.toggleLike()" />
      </div>

      <div v-if="lines.length" class="mini-lyric">
        <MiniLyricPlayer
          :lines="lines"
          :is-playing="state.isPlaying"
          :active="overLyrics"
          :get-current-time="bridge.getCurrentTime"
          :settings="bridge.settings"
          @seek="bridge.seek"
          @interact="reveal"
        />
      </div>
      <div v-else class="mini-no-lyrics" @wheel.passive="reveal" @click="reveal">
        <span>{{ emptyNotice && $t(emptyNotice) }}</span>
      </div>
    </div>

    <!-- Layer 1: the big cover and the controls, which come and go over layer 2 -->
    <div :class="['mini-cover-layout', { 'lyric-layer': overLyrics }]">
      <div ref="bigSlot" class="mini-phony-big-cover mini-cover-slot" />

      <div
        :class="['mini-big-controls', { 'lyric-controls-visible': controlsShown }]"
        :inert="controlsHidden"
        :aria-hidden="controlsHidden"
      >
        <!-- Out of sight over the lyrics, where the small one stands in for it -->
        <div class="mini-song-info-row" :inert="overLyrics" :aria-hidden="overLyrics">
          <MiniSongInfo v-bind="song" large @like="bridge.toggleLike()" />
        </div>

        <div ref="controls" class="mini-controls-motion" v-bind="holders">
          <MiniProgress
            :read-current-time="() => bridge.currentTime.value"
            :duration="state.duration"
            :is-playing="state.isPlaying"
            @seek="bridge.seek"
          />
          <MiniControls
            :is-playing="state.isPlaying"
            :is-loading="state.isLoading"
            :volume="state.volume"
            :play-mode="state.playMode"
            :active-layer="layer"
            @play-pause="bridge.playPause()"
            @prev="bridge.prevTrack()"
            @next="bridge.nextTrack()"
            @update:volume="setVolume"
            @toggle-mute="toggleMute"
            @cycle-play-mode="bridge.cyclePlayMode()"
            @switch-layer="switchLayer"
          />
        </div>
      </div>
    </div>

    <!-- The one cover there is, springing between the two slots -->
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
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { CloseRound, KeyboardArrowUpRound, OpenInNewRound } from "@vicons/material";
import { getLyricEmptyNoticeKey, hasRealLyrics } from "@/utils/LyricsProcessor";
import type { PlayerBridge } from "@/utils/tauri/player/bridge";
import MiniControls from "./MiniControls.vue";
import MiniCoverFrame from "./MiniCoverFrame.vue";
import MiniLyricPlayer from "./MiniLyricPlayer.vue";
import MiniProgress from "./MiniProgress.vue";
import MiniSongInfo from "./MiniSongInfo.vue";
import { useMiniControlsReveal } from "./useMiniControlsReveal";
import { useMiniCoverFrame } from "./useMiniCoverFrame";

const props = defineProps<{ bridge: PlayerBridge; artists: string; coverUrl: string }>();
defineEmits<{ collapse: []; openMain: []; close: [] }>();

const { bridge } = props;
const { state, lyricData } = bridge;

const layer = ref<1 | 2>(1);
const overLyrics = computed(() => layer.value === 2);
const switchLayer = () => {
  layer.value = overLyrics.value ? 1 : 2;
};

const song = computed(() => ({
  title: state.title,
  artists: props.artists,
  liked: state.isLiked,
}));
const lines = computed(() =>
  hasRealLyrics(lyricData.value) ? (lyricData.value?.amllLines ?? []) : [],
);
const emptyNotice = computed(() => getLyricEmptyNoticeKey(lyricData.value));

const { coverReady, coverFrameStyle } = useMiniCoverFrame(layer, {
  stage: useTemplateRef<HTMLElement>("stage"),
  big: useTemplateRef<HTMLElement>("bigSlot"),
  small: useTemplateRef<HTMLElement>("smallSlot"),
});
const coverShrunk = computed(() => !overLyrics.value && (!state.isPlaying || state.isLoading));

const {
  height: controlsHeight,
  shown: controlsShown,
  hidden: controlsHidden,
  reveal,
  onStageMove,
  holders,
} = useMiniControlsReveal(overLyrics);

let volumeBeforeMute = 0.7;
const setVolume = (volume: number) => {
  if (volume > 0) volumeBeforeMute = volume;
  bridge.setVolume(volume);
};
const toggleMute = () => {
  if (state.volume > 0) volumeBeforeMute = state.volume;
  bridge.setVolume(state.volume > 0 ? 0 : volumeBeforeMute);
};
</script>

<style lang="scss" scoped>
@property --mini-lyric-bottom-inset {
  syntax: "<length>";
  inherits: true;
  initial-value: 0px;
}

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
  }
}

.mini-expanded.layer2-active {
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
