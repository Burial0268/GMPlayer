<!--
  Song name, progress, transport and volume: the same block under the cover, under the record and in
  the immersive dock. Each layout sets its sizes and dimming through the `--controls-*` variables;
  what the buttons do and how they answer is here once.
-->
<template>
  <div :class="['controls', { tinted: setting.immersivePlayer }]">
    <div class="song-info">
      <div class="text">
        <Motion
          :key="layoutIds?.title"
          as-child
          :layout-id="layoutIds?.title"
          :transition="sharedContentTransition"
        >
          <span class="name">
            <!-- The link is inside the Motion's element, not on it, like the artist links: focus
                 and a click handler on the layout-id element itself broke the close slide. -->
            <span v-button class="name-link" @click="openSongDetail">
              <Transition name="automix-meta" mode="out-in">
                <OverflowMarquee :key="song?.id" :speed="36">
                  {{ song ? song.name : $t("other.noSong") }}
                </OverflowMarquee>
              </Transition>
            </span>
          </span>
        </Motion>
        <Motion
          v-if="artists.length"
          :key="layoutIds?.artists"
          as-child
          :layout-id="layoutIds?.artists"
          :transition="sharedContentTransition"
        >
          <span class="artists">
            <Transition name="automix-meta" mode="out-in">
              <OverflowMarquee :key="song?.id">
                <span v-for="(artist, index) in artists" :key="artist.id">
                  <span v-button class="artist-name" @click="openArtist(artist)">{{
                    artist.name
                  }}</span>
                  <span v-if="index < artists.length - 1">&nbsp;/&nbsp;</span>
                </span>
              </OverflowMarquee>
            </Transition>
          </span>
        </Motion>
      </div>
      <div class="action-row">
        <button
          class="action-button"
          type="button"
          :aria-label="$t(liked ? 'player.controls.unlike' : 'player.controls.like')"
          :aria-pressed="liked"
          @click.stop="toggleLike"
        >
          <n-icon :component="liked ? StarRound : StarBorderRound" />
        </button>
        <!-- A finger opens the tray even above the mobile width (a touch tablet in landscape). -->
        <ActionMenu
          v-if="menuOptions.length"
          :sheet="touchOnly || undefined"
          :options="menuOptions"
          trigger="click"
          :placement="menuPlacement"
          @select="selectMenu"
        >
          <button class="action-button" type="button" :aria-label="$t('player.controls.more')">
            <n-icon :component="MoreHorizRound" />
          </button>
        </ActionMenu>
      </div>
    </div>

    <SongProgress />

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
        class="button-icon"
        type="button"
        :disabled="!user.userLogin"
        :aria-label="$t('player.controls.dislike')"
        @click.stop="music.setFmDislike(music.getPersonalFmData.id)"
      >
        <n-icon :component="ThumbDownRound" />
      </button>
      <!-- Not :disabled while a track loads: that dims to 0.2 and would hide the spinner. -->
      <button
        class="button-icon play-icon"
        type="button"
        :class="{ loading: playBlocked }"
        :aria-busy="music.getLoadingState"
        :aria-label="$t(music.getPlayState ? 'player.controls.pause' : 'player.controls.play')"
        @click.stop="togglePlay"
      >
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
        @click.stop="$emit('openComments')"
      >
        <n-icon :component="MessageRound" />
      </button>
    </div>

    <VolumeSlider class="volume-control" />

    <component :is="AddPlaylistSheet" v-if="AddPlaylistSheet" ref="addPlaylistSheetRef" />
    <component :is="DownloadSheet" v-if="DownloadSheet" ref="downloadSheetRef" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Motion } from "motion-v";
import {
  MessageRound,
  MoreHorizRound,
  StarBorderRound,
  StarRound,
  ThumbDownRound,
} from "@vicons/material";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { usePlaybackActions } from "@/composables/usePlaybackActions";
import { usePlayingSongMenu } from "@/composables/usePlayingSongMenu";
import { musicStore, settingStore, userStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import IconForward from "../../icons/IconForward.vue";
import IconPause from "../../icons/IconPause.vue";
import IconPlay from "../../icons/IconPlay.vue";
import IconRewind from "../../icons/IconRewind.vue";
import SongProgress from "../SongProgress.vue";
import VolumeSlider from "../VolumeSlider.vue";
import { sharedContentTransition } from "./sharedStage";

withDefaults(
  defineProps<{
    /** The name and the artists travel to the comment panel and back under these. */
    layoutIds?: { title: string; artists: string };
    menuPlacement?: "bottom-end" | "top-end";
  }>(),
  { layoutIds: undefined, menuPlacement: "bottom-end" },
);
defineEmits<{ openComments: [] }>();

const music = musicStore();
const setting = settingStore();
const user = userStore();
const touchOnly = isTouchOnly();

const song = computed(() => music.getPlaySongData);
const artists = computed(() => song.value?.artist ?? []);
const { liked, toggleLike, playModeIcon, playBlocked, togglePlay } = usePlaybackActions();
const {
  AddPlaylistSheet,
  addPlaylistSheetRef,
  DownloadSheet,
  downloadSheetRef,
  options: menuOptions,
  select: selectMenu,
  openSongDetail,
  openArtist,
} = usePlayingSongMenu();
</script>

<style lang="scss" scoped>
.controls {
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
}

.song-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--controls-info-gap, 0);
  min-width: 0;
}

.text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--controls-text-gap, 0.25rem);
  min-width: 0;
  mix-blend-mode: plus-lighter;
}

.name {
  min-width: 0;
  font-size: var(--controls-name);
  font-weight: 600;
  line-height: var(--controls-name-line, inherit);
}

.name-link {
  display: block;
  min-width: 0;
  cursor: pointer;
}

.artists {
  font-size: var(--controls-artists);
  opacity: var(--controls-artists-opacity, 1);
}

.artist-name {
  cursor: pointer;

  @media (hover: hover) {
    &:hover {
      text-decoration: underline;
    }
  }
}

.action-row {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  mix-blend-mode: plus-lighter;
}

.action-button,
.button-icon {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition:
    opacity var(--duration-200) var(--ease-out),
    transform var(--duration-200) var(--ease-out);

  &:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
    border-radius: var(--radius-sm);
  }

  @media (hover: hover) {
    &:hover {
      opacity: 1;
      transform: scale(1.1);
    }
  }

  &:active {
    transform: scale(0.92);
    transition-duration: var(--duration-100);
  }
}

.action-button {
  font-size: var(--controls-action, 24px);
  opacity: var(--controls-action-opacity, 1);
}

// 五等分网格，与移动端一致：中心对称、按钮宽高不互相挤压。
.buttons {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  justify-items: center;
  column-gap: var(--controls-column-gap);
}

.button-icon {
  width: var(--controls-button);
  height: var(--controls-button);
  font-size: var(--controls-icon);
  mix-blend-mode: plus-lighter;
  opacity: var(--controls-icon-opacity, 1);

  &.mode-icon {
    font-size: var(--controls-mode-icon, var(--controls-icon));
    opacity: var(--controls-mode-opacity, 1);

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
    font-size: var(--controls-play-icon, var(--controls-icon));
  }

  &.skip-icon {
    font-size: var(--controls-skip-icon);
  }

  &:disabled {
    opacity: 0.2;
    pointer-events: none;
  }

  &.loading {
    pointer-events: none;
  }
}

// 封面取色时与右侧歌词行同一套观感：主色 plus-lighter 叠到背景上，再留一点透明让底色透上来。
// 透明度同时是高光抑制——加色混合遇到亮封面会直接冲成纯白。
.tinted {
  --progress-time-opacity: 0.6;

  .name {
    opacity: 0.85;
  }

  .artists {
    opacity: 0.6;
  }
}
</style>
