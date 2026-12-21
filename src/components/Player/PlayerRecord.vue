<template>
  <div class="record">
    <div class="record-stage">
      <img
        :class="music.getPlayState ? 'pointer play' : 'pointer'"
        src="/images/ico/pointer.png"
        alt="pointer"
      />
      <div
        class="pic"
        :style="{
          animationPlayState: music.getPlayState ? 'running' : 'paused',
        }"
      >
        <Motion
          :key="sharedLayoutIds.cover"
          as-child
          :layout-id="sharedLayoutIds.cover"
          :transition="sharedContentTransition"
        >
          <img
            class="album"
            :src="coverUrl(music.getPlaySongData?.album?.picUrl, 500)"
            alt="cover"
          />
        </Motion>
        <!-- AutoMix: the next song's label fades in over this one with the mix. -->
        <img
          v-if="mixIncoming"
          class="album automix-cover automix-in"
          :src="coverUrl(mixIncoming.album?.picUrl, 500)"
          alt=""
        />
      </div>
    </div>
    <div :class="['controls', { tinted: setting.immersivePlayer }]">
      <div class="song-info">
        <div class="text">
          <Motion
            :key="sharedLayoutIds.title"
            as-child
            :layout-id="sharedLayoutIds.title"
            :transition="sharedContentTransition"
          >
            <span class="name">
              <!-- The link is inside the Motion's element, not on it, like the artist links: focus
                   and a click handler on the layout-id element itself broke the close slide. -->
              <span v-button class="name-link" @click="openSongDetail">
                <Transition name="automix-meta" mode="out-in">
                  <OverflowMarquee :key="music.getPlaySongData?.id" :speed="36">
                    {{ music.getPlaySongData ? music.getPlaySongData.name : $t("other.noSong") }}
                  </OverflowMarquee>
                </Transition>
              </span>
            </span>
          </Motion>
          <Motion
            v-if="music.getPlaySongData"
            :key="sharedLayoutIds.artists"
            as-child
            :layout-id="sharedLayoutIds.artists"
            :transition="sharedContentTransition"
          >
            <span class="artists">
              <Transition name="automix-meta" mode="out-in">
                <OverflowMarquee :key="music.getPlaySongData?.id">
                  <span v-for="(ar, index) in music.getPlaySongData.artist" :key="ar.id">
                    <span v-button class="artist-name" @click="openArtist(ar)">{{ ar.name }}</span>
                    <span v-if="index < music.getPlaySongData.artist.length - 1"
                      >&nbsp;/&nbsp;</span
                    >
                  </span>
                </OverflowMarquee>
              </Transition>
            </span>
          </Motion>
        </div>
        <div class="action-row">
          <n-icon
            v-button
            :aria-label="
              $t(
                music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id)
                  ? 'player.controls.unlike'
                  : 'player.controls.like',
              )
            "
            class="like-button"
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
          <ActionMenu
            :sheet="touchOnly || undefined"
            v-if="music.getPlaySongData && moreOptions.length"
            :options="moreOptions"
            trigger="click"
            placement="bottom-end"
            @select="handleMoreSelect"
          >
            <n-icon
              v-button
              class="more-button"
              size="24"
              :aria-label="$t('player.controls.more')"
              :component="MoreHorizRound"
            />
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
        <n-icon
          v-button
          :aria-label="$t('player.controls.playMode')"
          :style="music.getPersonalFmMode ? 'opacity: 0.2;pointer-events: none;' : null"
          class="button-icon"
          :class="{ active: music.getPlaySongMode !== 'normal' }"
          :component="playModeIcon"
          @click="cyclePlayMode"
        />
        <n-icon
          v-button
          :aria-label="$t('player.controls.previous')"
          v-if="!music.getPersonalFmMode"
          class="button-icon skip-icon"
          :component="IconRewind"
          @click.stop="music.setPlaySongIndex('prev')"
        />
        <n-icon
          v-button
          :aria-label="$t('player.controls.dislike')"
          v-else
          class="button-icon dislike"
          :style="!user.userLogin ? 'opacity: 0.2;pointer-events: none;' : null"
          :component="ThumbDownRound"
          @click="music.setFmDislike(music.getPersonalFmData.id)"
        />
        <!-- Same as the mini player: a spinner while a track loads; pause stays clickable while
             it only rebuffers. -->
        <div
          v-button
          :aria-label="$t(music.getPlayState ? 'player.controls.pause' : 'player.controls.play')"
          class="button-icon"
          :class="{ loading: loadBlocksPlay }"
          @click.stop="!loadBlocksPlay && music.setPlayState(!music.getPlayState)"
        >
          <Transition name="fade" mode="out-in">
            <n-spin v-if="music.getLoadingState" :size="26" stroke="currentColor" />
            <n-icon v-else :component="music.getPlayState ? IconPause : IconPlay" />
          </Transition>
        </div>
        <n-icon
          v-button
          :aria-label="$t('player.controls.next')"
          class="button-icon skip-icon"
          :component="IconForward"
          @click.stop="music.setPlaySongIndex('next')"
        />
        <n-icon
          v-button
          :aria-label="$t('player.controls.comment')"
          class="button-icon"
          :component="MessageRound"
          @click.stop="$emit('openComments')"
        />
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
            <n-icon size="18" :component="VolumeOffRound" />
          </template>
          <template #after-icon>
            <n-icon size="18" :component="VolumeUpRound" />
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
  ThumbDownRound,
  StarBorderRound,
  StarRound,
  VolumeOffRound,
  VolumeUpRound,
  MessageRound,
  MoreHorizRound,
  PictureInPictureAltRound,
  ClosedCaptionRound,
  SubtitlesRound,
} from "@vicons/material";
import { ShuffleOne, PlayOnce, PlayCycle } from "@icon-park/vue-next";
import { computed, h, ref } from "vue";
import IconForward from "./icons/IconForward.vue";
import IconRewind from "./icons/IconRewind.vue";
import IconPlay from "./icons/IconPlay.vue";
import IconPause from "./icons/IconPause.vue";
import { musicStore, settingStore, userStore } from "@/store";
import {
  useAutoMixBarPhase,
  useAutoMixElapsed,
  useAutoMixTransition,
} from "@/composables/useAutoMixTransition";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { getRemainingTime } from "@/utils/timeTools";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { storeToRefs } from "pinia";
import { seekActiveSound } from "@/utils/AudioContext";
import BouncingSlider from "./BouncingSlider.vue";
import QualityBadge from "./QualityBadge.vue";
import { NIcon } from "naive-ui";
import { useI18n } from "vue-i18n";
import { usePlayingSongMenu } from "@/composables/usePlayingSongMenu";
import { emit as emitTauriEvent, isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import { Motion } from "motion-v";
import { getDesktopPlayerSharedLayoutIds } from "./desktopSharedLayout";

defineEmits<{
  openComments: [];
}>();
const music = musicStore();
const autoMixBarPhase = useAutoMixBarPhase();
const autoMixTransitioning = useAutoMixTransition(autoMixBarPhase);
const elapsedLabel = useAutoMixElapsed(autoMixTransitioning);
const { incoming: mixIncoming } = useAutoMixVisual();
const user = userStore();
const setting = settingStore();
const { persistData } = storeToRefs(music);
const { t } = useI18n();
const isTauriEnv = ref(isTauri());
const sharedLayoutIds = computed(() => getDesktopPlayerSharedLayoutIds(music.getPlaySongData?.id));
const sharedContentTransition = {
  type: "spring",
  stiffness: 180,
  damping: 42,
  mass: 1.35,
  restDelta: 0.001,
  restSpeed: 0.01,
} as const;

// MiniPlayer / DesktopLyrics 切换
const toggleMiniPlayer = async () => {
  const state = await windowManager.getWindowState("mini-player");
  if (state?.exists) {
    windowManager.toggleWindow("mini-player");
  } else {
    windowManager.createWindow("mini-player");
  }
};

const toggleDesktopLyrics = async () => {
  const state = await windowManager.getWindowState("desktop-lyrics");
  if (state?.exists) {
    if (state.visible) {
      await emitTauriEvent("desktop-lyrics-unlock");
    } else {
      windowManager.showWindow("desktop-lyrics");
    }
  } else {
    windowManager.createWindow("desktop-lyrics");
  }
};

const openTaskbarLyrics = async () => {
  await windowManager.openTaskbarLyrics();
};

// 当前歌曲的「添加到歌单」「下载」排在「更多」最前，与移动端面板一致。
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

// 更多菜单
const renderIcon = (icon) => () => h(NIcon, { size: 18 }, { default: () => h(icon) });

const moreOptions = computed(() => {
  const options = [];
  if (isTauriEnv.value) {
    options.push(
      {
        label: t("setting.miniPlayer"),
        key: "miniPlayer",
        icon: renderIcon(PictureInPictureAltRound),
      },
      { label: t("setting.desktopLyrics"), key: "desktopLyrics", icon: renderIcon(SubtitlesRound) },
    );
    if (setting.taskbarLyrics && isWindowsTauri()) {
      options.push({
        label: t("setting.taskbarLyrics"),
        key: "taskbarLyrics",
        icon: renderIcon(ClosedCaptionRound),
      });
    }
  }
  return withSongOptions(options);
});

const handleMoreSelect = (key) => {
  if (selectSongOption(key)) return;
  if (key === "miniPlayer") toggleMiniPlayer();
  else if (key === "desktopLyrics") toggleDesktopLyrics();
  else if (key === "taskbarLyrics") openTaskbarLyrics();
};

const loadBlocksPlay = computed(() => music.getTransportBlocked);

// 剩余时间（负数格式）
const remainingTime = computed(() => getRemainingTime(music.getPlaySongTime));

// 播放模式图标
const playModeIcon = computed(() => {
  const mode = music.getPlaySongMode;
  if (mode === "random") return ShuffleOne;
  if (mode === "single") return PlayOnce;
  return PlayCycle;
});

// 循环切换播放模式
const cyclePlayMode = () => {
  const mode = music.getPlaySongMode;
  if (mode === "normal") {
    music.setPlaySongMode("random");
  } else if (mode === "random") {
    music.setPlaySongMode("single");
  } else {
    music.setPlaySongMode("normal");
  }
};

// 歌曲进度条更新
const handleProgressSeek = (val) => {
  if (music.getPlaySongTime?.duration) {
    seekActiveSound(val);
  }
};

// A finger opens the tray even above the mobile width (a touch tablet in landscape).
const touchOnly = isTouchOnly();
</script>

<style lang="scss" scoped>
.record {
  /* 连续的纵向间距与预算（与 PlayerCover 同步，去掉 768px 高度硬断点）；
     stage 高 1.12× + 底部光学居中偏置 0.06× = 1.18× */
  --cover-gap: clamp(1rem, 2.6vh, 2rem);
  --controls-gap: clamp(0.65rem, 1.5vh, 1.25rem);
  --cover-pad-y: clamp(2.5rem, 4.5vh, 3.25rem);
  --cover-v-budget: calc(
    10.5rem + 3 * var(--controls-gap) + var(--cover-gap) + 2 * var(--cover-pad-y) +
      var(--app-shell-edge-top) + var(--app-shell-edge-bottom)
  );
  // The floor binds only below ~440px tall (a phone on its side), where 9rem overflowed the column.
  --cover-size: max(
    4.5rem,
    min(48vh, var(--cover-col-budget, 32vw), calc((100vh - var(--cover-v-budget)) / 1.18))
  );
  position: relative;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--cover-gap);
  /* 顶部为绝对定位的关闭手柄保留出画余量（矮窗口不被居中布局顶出视口）；
     底部 padding 额外偏置 0.06×封面：唱臂预留区视觉上偏空，
     纯几何居中会显得整体偏下，此处做光学居中（预算中 1.18 = 1.12 + 0.06） */
  padding: var(--cover-pad-y) 0 calc(var(--cover-pad-y) + var(--cover-size) * 0.06);
  @media (hover: hover) {
    &:hover {
      .control {
        opacity: 1;
      }
    }
  }
  .record-stage {
    position: relative;
    width: min(var(--cover-size), 100%);
    /* 1.12 倍高：压缩唱臂预留区，唱臂与盘面重叠更贴近真实唱机，
       同时减少顶部视觉空腔 */
    aspect-ratio: 1 / 1.12;
    display: grid;
    place-items: end center;

    /* 盘面高光：固定光源，不随唱片旋转（旋转动画在 .pic 上） */
    &::after {
      content: "";
      position: absolute;
      bottom: 0;
      left: 50%;
      transform: translateX(-50%);
      width: min(var(--cover-size), 100%);
      aspect-ratio: 1 / 1;
      border-radius: 50%;
      background: conic-gradient(
        from 210deg,
        transparent 0deg,
        rgb(255 255 255 / 0.07) 42deg,
        transparent 95deg,
        transparent 185deg,
        rgb(255 255 255 / 0.04) 235deg,
        transparent 285deg
      );
      pointer-events: none;
      z-index: 1;
    }

    .pointer {
      position: absolute;
      width: calc(var(--cover-size) * 0.35);
      left: calc(50% - var(--cover-size) * 0.045);
      top: calc(var(--cover-size) * 0.02);
      transform: rotate(-20deg);
      transform-origin: calc(var(--cover-size) * 0.045) calc(var(--cover-size) * 0.045);
      z-index: 2;
      filter: drop-shadow(0 6px 10px rgb(0 0 0 / 0.3));
      transition: transform var(--duration-400) var(--ease-out);
      &.play {
        transform: rotate(0);
      }
    }
    .pic {
      position: relative;
      animation: rotate 18s linear infinite;
      border-radius: 50%;
      width: min(var(--cover-size), 100%);
      height: auto;
      aspect-ratio: 1 / 1;
      display: flex;
      justify-content: center;
      align-items: center;
      /* 黑胶盘面：细密沟槽 + 低对比中心过渡，替代原先的粗黑灰环 */
      background:
        radial-gradient(circle at center, rgb(255 255 255 / 0.05) 0%, transparent 60%),
        repeating-radial-gradient(
          circle at center,
          #0b0b0d 0,
          #0b0b0d 2.5px,
          #191a1d 3px,
          #0b0b0d 3.5px
        ),
        #0b0b0d;
      box-shadow:
        0 20px 46px rgb(0 0 0 / 0.38),
        inset 0 0 0 1px rgb(255 255 255 / 0.12),
        inset 0 0 calc(var(--cover-size) * 0.12) rgb(0 0 0 / 0.55);

      /* 中心轴点 */
      &::after {
        content: "";
        position: absolute;
        width: calc(var(--cover-size) * 0.02);
        height: calc(var(--cover-size) * 0.02);
        border-radius: 50%;
        background: #e6e6e6;
        box-shadow:
          0 0 0 2px rgb(0 0 0 / 0.65),
          0 1px 3px rgb(0 0 0 / 0.5);
        z-index: 2;
      }

      .album {
        border-radius: 50%;
        width: 62%;
        height: 62%;
        object-fit: cover;
        border: 1px solid rgb(255 255 255 / 0.16);
        /* 标签与盘面间的过渡圈 */
        box-shadow:
          0 0 0 calc(var(--cover-size) * 0.012) rgb(0 0 0 / 0.42),
          0 0 calc(var(--cover-size) * 0.05) rgb(0 0 0 / 0.3);
      }
      // Laid over the label: the same 62% box, centred on the disc.
      .automix-cover {
        position: absolute;
        inset: 0;
        margin: auto;
      }
    }
  }
  .controls {
    width: min(var(--cover-size), 100%);
    min-width: min(15rem, 100%);
    display: flex;
    flex-direction: column;
    gap: var(--controls-gap);
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    // 整块自己混到背景上（同右侧歌词的 .right）：入场、切换时它自己淡入位移，混合不断。
    mix-blend-mode: plus-lighter;

    :deep(.n-icon),
    :deep(svg),
    :deep(path) {
      mix-blend-mode: plus-lighter;
    }

    :deep(.bouncing-slider) {
      mix-blend-mode: plus-lighter;
    }

    .song-info {
      display: flex;
      justify-content: space-between;
      align-items: center;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      .text {
        display: flex;
        flex: 1 1 auto;
        min-width: 0;
        flex-direction: column;
        gap: 0.25rem;
        mix-blend-mode: plus-lighter;
        .name {
          font-size: clamp(1.15rem, calc(var(--cover-size) * 0.055), 1.5rem);
          font-weight: 600;
          min-width: 0;
        }
        .name-link {
          display: block;
          min-width: 0;
          cursor: pointer;
        }
        .artists {
          font-size: clamp(0.85rem, calc(var(--cover-size) * 0.04), 1rem);
          opacity: 1;
          .artist-name {
            cursor: pointer;
            @media (hover: hover) {
              &:hover {
                opacity: 1;
              }
            }
          }
        }
      }
      .action-row {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        mix-blend-mode: plus-lighter;
        .like-button {
          font-size: clamp(1.35rem, calc(var(--cover-size) * 0.055), 1.75rem);
          cursor: pointer;
          opacity: 1;
          transition: opacity var(--duration-200) var(--ease-out);
        }
        .more-button {
          font-size: clamp(1.35rem, calc(var(--cover-size) * 0.055), 1.75rem);
          cursor: pointer;
          opacity: 1;
          transition: opacity var(--duration-200) var(--ease-out);
          @media (hover: hover) {
            &:hover {
              opacity: 1;
            }
          }
        }
      }
    }
    .progress-bar {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      .slider-wrapper {
        width: 100%;
      }
      .time-info {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        .automix-tag-slot {
          flex: 0 1 auto;
          max-width: calc(100% - 88px);
          font-size: 0.75rem;
        }
        .time-text {
          font-size: 0.75rem;
          opacity: 1;
          min-width: 36px;
          mix-blend-mode: plus-lighter;
          &:last-child {
            text-align: right;
          }
        }
      }
    }

    // 封面取色时与右侧歌词行同一套观感：主色 plus-lighter 叠到背景上，再留一点透明让底色透上来。
    // 透明度同时是高光抑制——加色混合遇到亮封面会直接冲成纯白。
    &.tinted {
      .song-info .text {
        .name {
          opacity: 0.85;
        }
        .artists {
          opacity: 0.6;
        }
      }
      .time-info .time-text {
        opacity: 0.6;
      }
    }
    .buttons {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      align-items: center;
      justify-items: center;
      column-gap: clamp(0.25rem, calc(var(--cover-size) * 0.025), 0.75rem);

      > * {
        min-width: 0;
        justify-self: center;
      }

      .button-icon {
        width: clamp(2.25rem, calc(var(--cover-size) * 0.1), 3rem);
        height: clamp(2.25rem, calc(var(--cover-size) * 0.1), 3rem);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: clamp(1.65rem, calc(var(--cover-size) * 0.072), 1.95rem);
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        mix-blend-mode: plus-lighter;
        opacity: 1;
        cursor: pointer;
        transition:
          opacity var(--duration-200) var(--ease-out),
          transform var(--duration-150) var(--ease-out);
        @media (hover: hover) {
          &:hover {
            opacity: 1;
          }
        }
        &.loading {
          pointer-events: none;
        }
        &.active {
          opacity: 1;
          color: var(--main-cover-mix-color, rgb(239, 239, 239));
        }

        &.skip-icon {
          font-size: clamp(2.25rem, calc(var(--cover-size) * 0.105), 2.85rem);
        }
      }
    }
    .volume-control {
      display: flex;
      align-items: center;
      :deep(.n-icon) {
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        opacity: 1;
      }
    }
  }
}

// 旋转动画
@keyframes rotate {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}
</style>
