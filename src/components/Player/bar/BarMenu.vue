<template>
  <div :class="['menu', { fm: music.getPersonalFmMode }]">
    <HintTooltip v-if="song" :label="liked ? $t('menu.cancelCollection') : $t('menu.collection')">
      <div class="like">
        <n-icon
          v-button
          :aria-label="$t(liked ? 'player.controls.unlike' : 'player.controls.like')"
          class="like-icon"
          size="24"
          :component="liked ? FavoriteRound : FavoriteBorderRound"
          @click.stop="music.changeLikeList(song.id, !liked)"
        />
      </div>
    </HintTooltip>
    <!-- Always the dropdown: a click on the icon cycles the mode, so no tray here. -->
    <ActionMenu
      trigger="hover"
      :sheet="false"
      :disabled="isTouchOnly()"
      :options="modeOptions"
      :show-arrow="true"
      @select="(mode: PlayMode) => music.setPlaySongMode(mode)"
    >
      <div class="pattern">
        <n-icon
          v-button
          :aria-label="$t('player.controls.playMode')"
          :component="MODE_ICONS[persistData.playSongMode] ?? PlayOnce"
          @click.stop="music.setPlaySongMode()"
        />
      </div>
    </ActionMenu>
    <HintTooltip :label="$t('player.controls.lyrics')">
      <div :class="['lyrics', { open: lyricsOpen }]">
        <n-icon
          v-button
          :aria-pressed="lyricsOpen"
          :aria-label="$t('player.controls.lyrics')"
          size="38"
          :component="lyricsOpen ? IconLyricsOn : IconLyricsOff"
          @click.stop="navigation.toggleLyricPreview()"
        />
      </div>
    </HintTooltip>
    <HintTooltip :label="$t('general.name.playlists')">
      <div
        ref="queueButtonRef"
        :class="['playlist', { open: music.showPlayList }]"
        role="button"
        tabindex="0"
        :aria-pressed="music.showPlayList"
        :aria-label="$t('general.name.playlists')"
        @pointerdown.stop="armQueueToggle"
        @pointercancel="disarmQueueToggle"
        @click.stop="toggleQueue"
        @keydown.enter.prevent="toggleQueue"
        @keydown.space.prevent="toggleQueue"
      >
        <n-icon size="30" :component="PlaylistPlayRound" />
      </div>
    </HintTooltip>
    <ActionMenu trigger="click" :options="moreOptions" :show-arrow="true">
      <div class="more" @click.stop>
        <ListenTogetherBadge :offset="[-8, 8]">
          <n-icon
            v-button
            :aria-label="$t('player.controls.more')"
            size="24"
            :component="MoreHorizRound"
          />
        </ListenTogetherBadge>
      </div>
    </ActionMenu>
    <ListenTogetherStatus @click="openTogether" />
    <div class="volume">
      <HintTooltip
        placement="top-start"
        :label="persistData.playVolume > 0 ? $t('general.name.mute') : $t('general.name.unmute')"
      >
        <n-icon
          v-button
          :aria-label="$t('player.controls.volume')"
          size="28"
          :component="volumeIcon"
          @click.stop="toggleMute"
        />
      </HintTooltip>
      <n-slider
        class="volmePg"
        v-model:value="persistData.playVolume"
        :tooltip="false"
        :min="0"
        :max="1"
        :step="0.01"
        @click.stop
      />
    </div>
  </div>
  <component :is="AddPlaylistComponent" v-if="AddPlaylistComponent" ref="addPlaylistRef" />
  <ListenTogetherModal v-if="togetherMounted" v-model:show="showTogether" />
</template>

<script setup lang="ts">
/** The bar's right third, and what its buttons open. */
import { PlayCycle, PlayOnce, ShuffleOne } from "@icon-park/vue-next";
import {
  FavoriteBorderRound,
  FavoriteRound,
  MoreHorizRound,
  PeopleRound,
  PlaylistAddRound,
  PlaylistPlayRound,
  VolumeDownRound,
  VolumeMuteRound,
  VolumeOffRound,
  VolumeUpRound,
} from "@vicons/material";
import { NIcon } from "naive-ui";
import { storeToRefs } from "pinia";
import { defineAsyncComponent, type Component } from "vue";
import { useI18n } from "vue-i18n";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import IconLyricsOff from "../icons/IconLyricsOff.vue";
import IconLyricsOn from "../icons/IconLyricsOn.vue";
import ListenTogetherBadge from "./ListenTogetherBadge.vue";
import ListenTogetherStatus from "./ListenTogetherStatus.vue";
import { useLazyModal } from "@/composables/useLazyModal";
import { musicStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { vButton } from "@/utils/ui/buttonRole";
import { isTouchOnly } from "@/utils/ui/touchOnly";

const { t } = useI18n();
const navigation = useLayerNavigation();
const music = musicStore();
const { persistData } = storeToRefs(music);

const song = computed(() => music.getPlaySongData);
const liked = computed(() => Boolean(song.value && music.getSongIsLike(song.value.id)));

const {
  component: AddPlaylistComponent,
  instance: addPlaylistRef,
  open: withAddPlaylist,
} = useLazyModal<{ openAddToPlaylist: (id: number) => void }>(
  () => import("@/components/DataModal/AddPlaylist.vue"),
);

const addToPlaylist = () => {
  const { id } = song.value;
  void withAddPlaylist((modal) => modal.openAddToPlaylist(id));
};

// ── Play mode ──
type PlayMode = "normal" | "random" | "single";
const MODE_ICONS: Record<PlayMode, Component> = {
  normal: PlayCycle,
  random: ShuffleOne,
  single: PlayOnce,
};
const modeOption = (key: PlayMode) => ({
  key,
  label: t(`general.name.${key}`),
  icon: () =>
    h(NIcon, { style: { transform: "translateX(1px)" } }, { default: () => h(MODE_ICONS[key]) }),
});
const modeOptions = [modeOption("random"), modeOption("single"), modeOption("normal")];

// ── Lyrics beside the page ──
const lyricsOpen = navigation.lyricPreviewVisible;

// ── Queue ──
const queueButtonRef = ref<HTMLElement | null>(null);
// What the press asked for: the popover closes itself on the same press, before the click.
let queueWanted: boolean | null = null;
let queueWantedTimer = 0;
const disarmQueueToggle = () => {
  queueWanted = null;
  window.clearTimeout(queueWantedTimer);
};
const armQueueToggle = () => {
  disarmQueueToggle();
  queueWanted = !music.showPlayList;
  queueWantedTimer = window.setTimeout(disarmQueueToggle, 800);
};
const toggleQueue = () => {
  const show = queueWanted ?? !music.showPlayList;
  disarmQueueToggle();
  if (show) navigation.openQueue();
  else navigation.closeQueue();
};

// ── Listen together ──
const ListenTogetherModal = defineAsyncComponent(
  () => import("@/components/ListenTogether/ListenTogetherModal.vue"),
);
const showTogether = ref(false);
/** Loaded by its first opening, and kept from then on so that it can animate its closing. */
const togetherMounted = ref(false);
const openTogether = () => {
  togetherMounted.value = true;
  showTogether.value = true;
};

// ── More ──
const moreOptions = computed(() => [
  {
    key: "add",
    label: t("menu.add"),
    icon: () => h(NIcon, null, { default: () => h(PlaylistAddRound) }),
    disabled: !song.value,
    props: { onClick: addToPlaylist },
  },
  {
    key: "together",
    label: t("setting.listenTogether"),
    icon: () => h(NIcon, null, { default: () => h(PeopleRound) }),
    props: { onClick: openTogether },
  },
]);

// ── Volume ──
const volumeIcon = computed(() => {
  const volume = persistData.value.playVolume;
  if (volume === 0) return VolumeOffRound;
  if (volume < 0.4) return VolumeMuteRound;
  return volume < 0.7 ? VolumeDownRound : VolumeUpRound;
});
const toggleMute = () => {
  const data = persistData.value;
  if (data.playVolume > 0) {
    data.playVolumeMute = data.playVolume;
    data.playVolume = 0;
  } else {
    data.playVolume = data.playVolumeMute;
  }
};

defineExpose({ queueButton: queueButtonRef });
</script>

<style lang="scss" scoped>
.menu {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  color: var(--player-accent-color);
  z-index: 3;
  box-sizing: border-box;
  padding-right: var(--player-control-edge-inset, 14px);

  // The phone shell has no room beside its page.
  @media (max-width: 768px) {
    .lyrics {
      display: none !important;
    }
  }

  @media (max-width: 640px) {
    gap: 0;

    .volume,
    .like,
    .pattern,
    .more {
      display: none !important;
    }
  }

  // With a column beside the page, or a small window, the song's name needs the room.
  @container player-bar (max-width: 700px) {
    gap: 0;
  }

  &.fm {
    .pattern,
    .playlist {
      display: none;
    }
  }

  .n-icon {
    padding: 4px;
    border-radius: var(--radius-md);
    cursor: pointer;
    transition: all var(--duration-300) var(--ease-out);

    @media (min-width: 640px) {
      @media (hover: hover) {
        &:hover {
          background-color: var(--player-accent-color);
          color: var(--n-color-embedded);
        }
      }
    }

    &:active {
      transform: scale(0.95);
    }
  }

  .like {
    display: flex;
    align-items: center;
    justify-content: center;

    .n-icon {
      padding: 7px;
      margin-top: 1px;
    }
  }

  .pattern .n-icon {
    font-size: 22px;
    padding: 8px;
  }

  .more .n-icon {
    padding: 7px;
  }

  // The glyph's own box is the button's: open, it is the filled tile the others get.
  .lyrics {
    display: flex;

    .n-icon {
      padding: 0;
    }

    &.open .n-icon {
      color: var(--player-accent-color);
      background-color: transparent;
    }

    :deep(:is(svg, path)) {
      mix-blend-mode: normal;
    }
  }

  .playlist {
    display: flex;
    align-items: center;
    justify-content: center;

    &:focus-visible {
      outline: none;
      border-radius: var(--radius-md);
      box-shadow: var(--focus-ring);
    }

    &.open {
      .n-icon {
        background-color: var(--player-accent-color);
        color: var(--n-color-embedded);
      }
    }
  }

  .volume {
    display: flex;
    align-items: center;
    flex-direction: row;
    width: 100px;

    .n-icon {
      margin-right: 6px;
    }

    .volmePg {
      --n-fill-color: var(--player-accent-color);
      --n-fill-color-hover: var(--player-accent-color);
      --n-handle-color: var(--player-accent-color);
      --n-handle-size: 12px;
      --n-rail-height: 3px;
    }
  }
}
</style>
