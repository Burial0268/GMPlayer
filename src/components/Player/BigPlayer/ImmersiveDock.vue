<template>
  <div class="immersive-dock">
    <div :class="['controls', { tinted: setting.immersivePlayer }]">
      <div class="song-info">
        <div class="text">
          <span class="name">
            <span v-button class="name-link" @click="openSongDetail">
              <Transition name="automix-meta" mode="out-in">
                <OverflowMarquee :key="music.getPlaySongData?.id" :speed="36">
                  {{ music.getPlaySongData ? music.getPlaySongData.name : $t("other.noSong") }}
                </OverflowMarquee>
              </Transition>
            </span>
          </span>
          <span v-if="artistList.length" class="artists">
            <Transition name="automix-meta" mode="out-in">
              <OverflowMarquee :key="music.getPlaySongData?.id">
                <span v-for="(ar, index) in artistList" :key="ar.id">
                  <span v-button class="artist-name" @click="openArtist(ar)">{{ ar.name }}</span>
                  <span v-if="index < artistList.length - 1">&nbsp;/&nbsp;</span>
                </span>
              </OverflowMarquee>
            </Transition>
          </span>
        </div>
        <div class="action-row">
          <button
            class="action-button"
            type="button"
            :aria-label="isLiked ? $t('player.controls.unlike') : $t('player.controls.like')"
            :aria-pressed="isLiked"
            @click.stop="toggleLike"
          >
            <n-icon :component="isLiked ? StarRound : StarBorderRound" />
          </button>
          <ActionMenu
            :sheet="touchOnly || undefined"
            v-if="moreOptions.length"
            :options="moreOptions"
            trigger="click"
            placement="top-end"
            @select="handleMoreSelect"
          >
            <button class="action-button" type="button" :aria-label="$t('player.controls.more')">
              <n-icon :component="MoreHorizRound" />
            </button>
          </ActionMenu>
        </div>
      </div>

      <div class="progress-bar">
        <div class="slider-wrapper">
          <BouncingSlider
            :value="music.getPlaySongTime.currentTime || 0"
            :min="0"
            :max="music.getPlaySongTime.duration || 1"
            :is-playing="music.getPlayState"
            :buffered="music.bufferedTime"
            :transition-phase="autoMixBarPhase"
            @update:value="handleProgressSeek"
          />
        </div>
        <div class="time-info">
          <span class="time-text">{{ elapsedLabel }}</span>
          <QualityBadge :transitioning="autoMixTransitioning" />
          <span class="time-text">{{ remainingTime }}</span>
        </div>
      </div>

      <div class="buttons">
        <button
          class="button-icon mode-icon"
          type="button"
          :class="{ active: music.getPlaySongMode !== 'normal' }"
          :disabled="music.getPersonalFmMode"
          :aria-label="$t('player.controls.playMode')"
          @click.stop="music.setPlaySongMode()"
        >
          <n-icon :component="playModeIcon" />
        </button>
        <button
          v-if="!music.getPersonalFmMode"
          class="button-icon skip-icon"
          type="button"
          :aria-label="$t('player.controls.previous')"
          @click.stop="music.setPlaySongIndex('prev')"
        >
          <n-icon :component="IconRewind" />
        </button>
        <button
          v-else
          class="button-icon dislike"
          type="button"
          :disabled="!user.userLogin"
          :aria-label="$t('player.controls.dislike')"
          @click.stop="music.setFmDislike(music.getPersonalFmData.id)"
        >
          <n-icon :component="ThumbDownRound" />
        </button>
        <button
          class="button-icon play-icon"
          type="button"
          :class="{ loading: loadBlocksPlay }"
          :aria-busy="music.getLoadingState"
          :aria-label="
            music.getPlayState ? $t('player.controls.pause') : $t('player.controls.play')
          "
          @click.stop="!loadBlocksPlay && music.setPlayState(!music.getPlayState)"
        >
          <!-- Not :disabled — that dims to 0.2 and would hide the spinner. -->
          <Transition name="fade" mode="out-in">
            <n-spin v-if="music.getLoadingState" :size="28" stroke="currentColor" />
            <n-icon v-else :component="music.getPlayState ? IconPause : IconPlay" />
          </Transition>
        </button>
        <button
          class="button-icon skip-icon"
          type="button"
          :aria-label="$t('player.controls.next')"
          @click.stop="music.setPlaySongIndex('next')"
        >
          <n-icon :component="IconForward" />
        </button>
        <button
          class="button-icon mode-icon"
          type="button"
          :aria-label="$t('player.controls.comment')"
          @click.stop="emit('openComments')"
        >
          <n-icon :component="MessageRound" />
        </button>
      </div>

      <div class="volume-control">
        <BouncingSlider
          :value="persistData.playVolume"
          :min="0"
          :max="1"
          :change-on-drag="true"
          @update:value="(val) => (persistData.playVolume = val)"
        >
          <template #before-icon>
            <n-icon :component="VolumeOffRound" />
          </template>
          <template #after-icon>
            <n-icon :component="VolumeUpRound" />
          </template>
        </BouncingSlider>
      </div>
    </div>
    <component :is="AddPlaylistSheet" v-if="AddPlaylistSheet" ref="addPlaylistSheetRef" />
    <component :is="DownloadSheet" v-if="DownloadSheet" ref="downloadSheetRef" />
  </div>
</template>

<script setup lang="ts">
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { vButton } from "@/utils/ui/buttonRole";
import {
  ClosedCaptionRound,
  MessageRound,
  MoreHorizRound,
  PictureInPictureAltRound,
  StarBorderRound,
  StarRound,
  SubtitlesRound,
  ThumbDownRound,
  VolumeOffRound,
  VolumeUpRound,
} from "@vicons/material";
import { PlayCycle, PlayOnce, ShuffleOne } from "@icon-park/vue-next";
import { computed, h, ref, type Component } from "vue";
import { NIcon } from "naive-ui";
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { usePlayingSongMenu } from "@/composables/usePlayingSongMenu";
import { getRemainingTime } from "@/utils/timeTools";
import { musicStore, settingStore, userStore } from "@/store";
import {
  useAutoMixBarPhase,
  useAutoMixElapsed,
  useAutoMixTransition,
} from "@/composables/useAutoMixTransition";
import { emit as emitTauriEvent, isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import BouncingSlider from "../BouncingSlider.vue";
import QualityBadge from "../QualityBadge.vue";
import IconForward from "../icons/IconForward.vue";
import IconPause from "../icons/IconPause.vue";
import IconPlay from "../icons/IconPlay.vue";
import IconRewind from "../icons/IconRewind.vue";

defineProps<{
  handleProgressSeek: (val: number) => void;
}>();

const emit = defineEmits<{
  openComments: [];
}>();

const music = musicStore();
const autoMixBarPhase = useAutoMixBarPhase();
const autoMixTransitioning = useAutoMixTransition(autoMixBarPhase);
const elapsedLabel = useAutoMixElapsed(autoMixTransitioning);
const user = userStore();
const setting = settingStore();
const { persistData } = storeToRefs(music);
const { t } = useI18n();

const isTauriEnv = ref(isTauri());

const artistList = computed(() => music.getPlaySongData?.artist ?? []);
const isLiked = computed(
  () => !!music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id),
);

const loadBlocksPlay = computed(
  () => music.getLoadingState && music.getLoadingStage !== "rebuffering",
);

// 剩余时间（负数格式，与封面模式一致）
const remainingTime = computed(() => getRemainingTime(music.getPlaySongTime));

const playModeIcon = computed(() => {
  const mode = music.getPlaySongMode;
  if (mode === "random") return ShuffleOne;
  if (mode === "single") return PlayOnce;
  return PlayCycle;
});

const toggleLike = () => {
  const song = music.getPlaySongData;
  if (!song) return;
  music.changeLikeList(song.id, !music.getSongIsLike(song.id));
};

// 当前歌曲的「添加到歌单」「下载」排在「更多」最前，与封面/移动端面板一致。
const {
  AddPlaylistSheet,
  addPlaylistSheetRef,
  DownloadSheet,
  downloadSheetRef,
  withSongOptions,
  selectSongOption,
  openSongDetail,
  openArtist,
} = usePlayingSongMenu();

// 更多菜单：与封面模式同一组从属窗口开关
const renderIcon = (icon: Component) => () => h(NIcon, { size: 18 }, { default: () => h(icon) });

const moreOptions = computed(() => {
  if (!isTauriEnv.value) return withSongOptions([]);
  const options = [
    {
      label: t("setting.miniPlayer"),
      key: "miniPlayer",
      icon: renderIcon(PictureInPictureAltRound),
    },
    { label: t("setting.desktopLyrics"), key: "desktopLyrics", icon: renderIcon(SubtitlesRound) },
  ];
  if (setting.taskbarLyrics && isWindowsTauri()) {
    options.push({
      label: t("setting.taskbarLyrics"),
      key: "taskbarLyrics",
      icon: renderIcon(ClosedCaptionRound),
    });
  }
  return withSongOptions(options);
});

const toggleMiniPlayer = async () => {
  const state = await windowManager.getWindowState("mini-player");
  if (state?.exists) windowManager.toggleWindow("mini-player");
  else windowManager.createWindow("mini-player");
};

const toggleDesktopLyrics = async () => {
  const state = await windowManager.getWindowState("desktop-lyrics");
  if (!state?.exists) {
    windowManager.createWindow("desktop-lyrics");
    return;
  }
  if (state.visible) await emitTauriEvent("desktop-lyrics-unlock");
  else windowManager.showWindow("desktop-lyrics");
};

const handleMoreSelect = (key: string) => {
  if (selectSongOption(key)) return;
  if (key === "miniPlayer") toggleMiniPlayer();
  else if (key === "desktopLyrics") toggleDesktopLyrics();
  else if (key === "taskbarLyrics") windowManager.openTaskbarLyrics();
};

// A finger opens the tray even above the mobile width (a touch tablet in landscape).
const touchOnly = isTouchOnly();
</script>

<style lang="scss" scoped>
// 沉浸模式的浮动控制区：直接沿用封面模式（PlayerCover）的 .controls 结构与混色体系，
// 根节点不带 blend / filter / opacity / mask，保持 plus-lighter 到背景的混合链不断。
.immersive-dock {
  position: relative;
  width: 100%;
  box-sizing: border-box;
}

.controls {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: clamp(0.85rem, 1.8vh, 1.35rem);
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;

  :deep(.n-icon),
  :deep(svg),
  :deep(path),
  :deep(.bouncing-slider) {
    mix-blend-mode: plus-lighter;
  }

  .song-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));

    .text {
      display: flex;
      flex: 1 1 auto;
      min-width: 0;
      mix-blend-mode: plus-lighter;
      flex-direction: column;
      gap: 0.2rem;

      .name {
        font-size: clamp(1.15rem, 1.55vw, 1.55rem);
        font-weight: 600;
        line-height: 1.25;
        min-width: 0;
      }

      .name-link {
        display: block;
        min-width: 0;
        cursor: pointer;
      }

      .artists {
        font-size: clamp(0.88rem, 1.1vw, 1.05rem);
        opacity: 0.72;

        .artist-name {
          cursor: pointer;

          @media (hover: hover) {
            &:hover {
              opacity: 1;
              text-decoration: underline;
            }
          }
        }
      }
    }

    .action-row {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      mix-blend-mode: plus-lighter;
      gap: 0.5rem;

      .action-button {
        appearance: none;
        border: none;
        padding: 0;
        background: transparent;
        color: inherit;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: clamp(1.45rem, 1.8vw, 1.8rem);
        cursor: pointer;
        opacity: 0.85;
        transition:
          opacity var(--duration-200) var(--ease-out),
          transform var(--duration-150) var(--ease-out);

        &:focus-visible {
          outline: none;
          box-shadow: var(--focus-ring);
          border-radius: var(--radius-sm);
        }

        @media (hover: hover) {
          &:hover {
            opacity: 1;
            transform: scale(1.06);
          }
        }

        &:active {
          transform: scale(0.92);
        }
      }
    }
  }

  .progress-bar {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;

    .slider-wrapper {
      width: 100%;
    }

    // Three columns so QualityBadge stays centred whatever the elapsed/remaining widths.
    .time-info {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 8px;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));

      .time-text {
        font-size: 0.75rem;
        opacity: 0.65;
        font-variant-numeric: tabular-nums;
        mix-blend-mode: plus-lighter;

        &:last-child {
          grid-column: 3;
          justify-self: end;
        }
      }

      .automix-tag-slot {
        font-size: 0.75rem;
      }
    }
  }

  // 与封面模式 / 移动端一致的五等分网格：中心对称、按钮宽高不互相挤压。
  .buttons {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    align-items: center;
    justify-items: center;
    column-gap: clamp(0.25rem, 1vw, 0.75rem);
    width: 100%;

    > * {
      min-width: 0;
      justify-self: center;
    }

    .button-icon {
      appearance: none;
      border: none;
      padding: 0;
      background: transparent;
      width: clamp(2.5rem, 3.3vw, 3.4rem);
      height: clamp(2.5rem, 3.3vw, 3.4rem);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: clamp(1.65rem, 2.2vw, 2.25rem);
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;
      opacity: 0.92;
      cursor: pointer;
      transition:
        opacity var(--duration-200) var(--ease-out),
        transform var(--duration-150) var(--ease-out);

      &:focus-visible {
        outline: none;
        box-shadow: var(--focus-ring);
        border-radius: var(--radius-sm);
      }

      &:disabled {
        opacity: 0.2;
        pointer-events: none;
      }

      @media (hover: hover) {
        &:hover {
          opacity: 1;
          transform: scale(1.1);
        }
      }

      &:active {
        transform: scale(0.92);
      }

      &.loading {
        pointer-events: none;
      }

      &.mode-icon {
        font-size: clamp(1.3rem, 1.7vw, 1.75rem);
        opacity: 0.65;

        &.active {
          opacity: 1;
        }

        @media (hover: hover) {
          &:hover {
            opacity: 1;
          }
        }
      }

      &.play-icon {
        font-size: clamp(1.85rem, 2.4vw, 2.5rem);
      }

      &.skip-icon {
        font-size: clamp(2.4rem, 3.1vw, 3.2rem);
      }
    }
  }

  .volume-control {
    display: flex;
    align-items: center;
    width: 100%;
    --bouncing-slider-icon-size: 18px;

    :deep(.n-icon) {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: 0.65;
    }
  }

  // 与封面模式保持一致：封面取色时压低次要文本的透明度以防加色混合冲白。
  &.tinted {
    .song-info .text {
      .name {
        opacity: 0.85;
      }

      .artists {
        opacity: 0.6;
      }
    }

    .progress-bar .time-info .time-text {
      opacity: 0.6;
    }
  }
}

@media screen and (max-height: 560px) {
  .controls {
    gap: 0.5rem;

    .buttons .button-icon {
      width: 2.2rem;
      height: 2.2rem;

      &.play-icon {
        font-size: 1.65rem;
      }

      &.skip-icon {
        font-size: 2.2rem;
      }
    }
  }
}
</style>
