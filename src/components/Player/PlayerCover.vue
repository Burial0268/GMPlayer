<template>
  <div ref="coverContainerRef" class="player-cover-container">
    <div class="cover-stage">
      <!-- An AutoMix hand-off is already blended by the overlay; fading the base again would
           flash the outgoing cover under it. -->
      <Transition :name="mixIncoming ? 'automix-cut' : 'fade'" mode="out-in">
        <div
          :key="`cover_pic--${music.getPlaySongData?.album?.pic ?? defaultCover}`"
          :class="[
            'pic',
            !music.getPlayState ? 'pause' : '',
            music.getLoadingState ? 'loading' : '',
          ]"
        >
          <Motion
            :key="sharedLayoutIds.cover"
            as-child
            :layout-id="sharedLayoutIds.cover"
            :transition="sharedContentTransition"
          >
            <!-- `decoding="async"` because a local cover is stored at whatever
                 resolution the file embedded — often 1500-3000px, with no
                 server-side `?param=` resize to lean on — and a synchronous
                 decode of that lands on the main thread at every track change. -->
            <img
              class="album"
              decoding="async"
              :src="coverUrl(music.getPlaySongData?.album?.picUrl, 1024)"
              alt="cover"
            />
          </Motion>
          <img
            v-if="mixIncoming"
            class="album automix-cover automix-in"
            decoding="async"
            :src="coverUrl(mixIncoming.album?.picUrl, 1024)"
            alt=""
          />
        </div>
      </Transition>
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
          <!-- "过渡" replaces the whole quality badge in one centred slot, so it is centred
               whatever the quality badge's width (global `.automix-tag-slot`). -->
          <div v-if="qualityText || autoMixTransitioning" class="automix-tag-slot">
            <Transition name="automix-tag-swap">
              <div v-if="autoMixTransitioning" key="automix" class="quality-badge automix-tag">
                <span class="automix-tag-text">{{ $t("player.autoMixTransition") }}</span>
              </div>
              <div v-else key="quality" class="quality-badge">
                <n-icon v-if="qualityLossless" :component="IconLossless" />
                <span class="quality-label">{{ qualityText }}</span>
              </div>
            </Transition>
          </div>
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
  MoreHorizRound,
  ThumbDownRound,
  StarBorderRound,
  StarRound,
  VolumeOffRound,
  VolumeUpRound,
  MessageRound,
  PictureInPictureAltRound,
  ClosedCaptionRound,
  SubtitlesRound,
} from "@vicons/material";
import { computed, h, onMounted, ref } from "vue";
import IconForward from "./icons/IconForward.vue";
import IconRewind from "./icons/IconRewind.vue";
import IconPlay from "./icons/IconPlay.vue";
import IconLossless from "./icons/IconLossless.vue";
import IconPause from "./icons/IconPause.vue";
import { ShuffleOne, PlayOnce, PlayCycle } from "@icon-park/vue-next";
import { musicStore, userStore, settingStore } from "@/store";
import { storeToRefs } from "pinia";
import { seekActiveSound } from "@/utils/AudioContext";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { getRemainingTime } from "@/utils/timeTools";
import { useQualityText } from "@/composables/useQualityText";
import {
  useAutoMixBarPhase,
  useAutoMixElapsed,
  useAutoMixTransition,
} from "@/composables/useAutoMixTransition";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import BouncingSlider from "./BouncingSlider.vue";
import defaultCover from "/images/pic/default.png?url";
import { NIcon } from "naive-ui";
import { useI18n } from "vue-i18n";
import { usePlayingSongMenu } from "@/composables/usePlayingSongMenu";
import { emit as emitTauriEvent, isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import { Motion, animate } from "motion-v";
import { getDesktopPlayerSharedLayoutIds } from "./desktopSharedLayout";

defineEmits<{
  openComments: [];
}>();
const music = musicStore();
const user = userStore();
const setting = settingStore();
const { persistData } = storeToRefs(music);
const { t } = useI18n();
const isTauriEnv = ref(isTauri());
// Shared elements should hand off only between views of the same song. Remounting
// them under a song-scoped layout id prevents track changes from scaling old
// artwork/text into the new song's geometry.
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

const { text: qualityText, lossless: qualityLossless } = useQualityText();
const autoMixBarPhase = useAutoMixBarPhase();
const autoMixTransitioning = useAutoMixTransition(autoMixBarPhase);
const elapsedLabel = useAutoMixElapsed(autoMixTransitioning);
const { incoming: mixIncoming } = useAutoMixVisual();

const loadBlocksPlay = computed(
  () => music.getLoadingState && music.getLoadingStage !== "rebuffering",
);

// 剩余时间（负数格式）
const remainingTime = computed(() => getRemainingTime(music.getPlaySongTime));

// 播放模式图标
const playModeIcon = computed(() => {
  const mode = music.getPlaySongMode;
  if (mode === "random") return ShuffleOne;
  if (mode === "single") return PlayOnce;
  return PlayCycle;
});

// 循环切换播放模式: normal → random → single → normal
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

// GSAP 动画
// Scoped to this component's own buttons (a document-wide query would attach
// to other components' .button-icon nodes and outlive this instance), and
// removed on unmount so playerStyle toggles don't stack orphaned closures.
const coverContainerRef = ref<HTMLElement | null>(null);
const buttonAnimationCleanups: Array<() => void> = [];
let animatedButtons: HTMLElement[] = [];
const activeButtonAnims = new Map<HTMLElement, ReturnType<typeof animate>>();

// 每个交互的时长/缓动刻意不同（按下更快更硬）；快速进出时先停掉同一节点上的旧动画，
// 回到静息态 scale=1 后清除行内 transform，避免残留 transform 影响混合链。
const BUTTON_SCALE_TWEENS = {
  enter: { scale: 1.1, duration: 0.2, ease: "easeOut" as const },
  leave: { scale: 1, duration: 0.2, ease: "easeInOut" as const },
  down: { scale: 0.9, duration: 0.1, ease: "easeIn" as const },
  up: { scale: 1.1, duration: 0.2, ease: "easeOut" as const },
};

onMounted(() => {
  const root = coverContainerRef.value;
  if (!root) return;
  animatedButtons = Array.from(root.querySelectorAll<HTMLElement>(".button-icon"));
  animatedButtons.forEach((button) => {
    const tweenTo = (spec: {
      scale: number;
      duration: number;
      ease: "easeOut" | "easeInOut" | "easeIn";
    }) => {
      activeButtonAnims.get(button)?.stop();
      const control = animate(
        button,
        { scale: spec.scale },
        { duration: spec.duration, ease: spec.ease },
      );
      activeButtonAnims.set(button, control);
      void control.then(() => {
        if (activeButtonAnims.get(button) === control) {
          activeButtonAnims.delete(button);
          if (spec.scale === 1) button.style.removeProperty("transform");
        }
      });
    };
    const onMouseEnter = () => tweenTo(BUTTON_SCALE_TWEENS.enter);
    const onMouseLeave = () => tweenTo(BUTTON_SCALE_TWEENS.leave);
    const onMouseDown = () => tweenTo(BUTTON_SCALE_TWEENS.down);
    const onMouseUp = () => tweenTo(BUTTON_SCALE_TWEENS.up);

    button.addEventListener("mouseenter", onMouseEnter);
    button.addEventListener("mouseleave", onMouseLeave);
    button.addEventListener("mousedown", onMouseDown);
    button.addEventListener("mouseup", onMouseUp);
    buttonAnimationCleanups.push(() => {
      button.removeEventListener("mouseenter", onMouseEnter);
      button.removeEventListener("mouseleave", onMouseLeave);
      button.removeEventListener("mousedown", onMouseDown);
      button.removeEventListener("mouseup", onMouseUp);
    });
  });
});

onUnmounted(() => {
  buttonAnimationCleanups.forEach((cleanup) => cleanup());
  buttonAnimationCleanups.length = 0;
  for (const control of activeButtonAnims.values()) control.stop();
  activeButtonAnims.clear();
  for (const button of animatedButtons) {
    button.style.removeProperty("transform");
  }
  animatedButtons = [];
});

// A finger opens the tray even above the mobile width (a touch tablet in landscape).
const touchOnly = isTouchOnly();
</script>

<style lang="scss" scoped>
.player-cover-container {
  /* 高度预算：控件区约 15rem + 纵向 gap 2rem + 上下对称 padding 各 2.5rem */
  --cover-controls-budget: 19.5rem;
  --cover-size: max(10rem, min(50vh, 38vw, calc(100vh - var(--cover-controls-budget) - 5rem)));
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rem;
  /* 顶部为绝对定位的关闭手柄保留出画余量（矮窗口不被居中布局顶出视口）；
     底部等量 padding 保持视觉中心对称 */
  padding: 2.5rem 0;

  @media screen and (max-height: 768px) {
    --cover-size: max(9rem, min(45vh, 38vw, calc(100vh - var(--cover-controls-budget) - 4.5rem)));
    gap: 1.5rem;
    padding: 2.25rem 0;
  }

  .cover-stage {
    position: relative;
    /* 同时受容器实际宽度约束（.left 为 40% 宽减内边距，38vw 在窄局部会超宽） */
    width: min(var(--cover-size), 100%);
    aspect-ratio: 1 / 1;
  }

  .pic {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: var(--radius-panel);
    transition:
      transform var(--duration-500) var(--ease-out),
      filter var(--duration-500) var(--ease-out);
    &.pause {
      transform: scale(0.95);
    }
    &.loading {
      transform: scale(0.95);
      filter: grayscale(0.8);
    }
    .album {
      width: 100%;
      height: 100%;
      border-radius: var(--radius-panel);
    }
    .automix-cover {
      position: absolute;
      inset: 0;
      object-fit: cover;
    }
  }
  .controls {
    width: min(var(--cover-size), 100%);
    /* 封面被矮窗口压得很小时，控件区保底宽度，避免按钮/时间挤作一团 */
    min-width: min(18rem, 100%);
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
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
        mix-blend-mode: plus-lighter;
        flex-direction: column;
        gap: 0.25rem;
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
        mix-blend-mode: plus-lighter;
        gap: 0.5rem;
        .like-button {
          font-size: 1.75rem;
          cursor: pointer;
          opacity: 1;
          transition: opacity var(--duration-200) var(--ease-out);
        }

        .more-button {
          font-size: 1.75rem;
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
        .time-text {
          font-size: 0.75rem;
          opacity: 1;
          min-width: 36px;
          mix-blend-mode: plus-lighter;
          &:last-child {
            text-align: right;
          }
        }
        .automix-tag-slot {
          flex: 0 1 auto;
          max-width: calc(100% - 88px);
        }
        .quality-badge {
          display: flex;
          align-items: center;
          gap: 4px;
          min-width: 0;
          background-color: rgba(255, 255, 255, 0.1);
          color: var(--main-cover-mix-color, rgb(239, 239, 239));
          font-size: 0.75rem;
          padding: 2px 8px;
          border-radius: var(--radius-xs);
          white-space: nowrap;
          .wave-icon {
            width: 14px;
            height: 14px;
          }
          .quality-label {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
        }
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
  }
}
</style>
