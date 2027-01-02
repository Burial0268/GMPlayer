<template>
  <n-card
    :id="'song' + index"
    :data-navigation-identity="rowIdentity(song)"
    :data-row-index="index"
    :class="[
      'songs',
      index % 2 ? 'song-row-even' : 'song-row-odd',
      {
        play: playing,
        'song-row-first': index === 0,
        'song-row-last': last,
        'song-row-single': index === 0 && last,
      },
    ]"
    :content-style="ROW_CONTENT_STYLE"
    hoverable
    @dblclick="emit('dblclick')"
    @click="emit('click')"
    @contextmenu="emit('contextmenu', $event)"
  >
    <n-avatar
      v-if="song.album?.picUrl || !song.num"
      lazy
      class="pic"
      :src="coverUrl(song.album?.picUrl, 60)"
      fallback-src="/images/pic/default.png"
    />
    <div class="num" v-else>
      <n-text :depth="2">{{ song.num }}</n-text>
    </div>
    <div class="name">
      <div class="title">
        <n-text
          v-button
          role="link"
          class="text-hidden"
          depth="2"
          @click.stop="openSong(song, $event)"
        >
          {{ song.name }}
        </n-text>
        <n-tag
          v-if="song.fee == 1 || song.fee == 4"
          class="vip"
          round
          :bordered="false"
          size="small"
        >
          {{ song.fee == 1 ? "VIP" : "EP" }}
        </n-tag>
        <n-tag v-if="song.pc" class="cloud" round type="info" size="small" :bordered="false">
          {{ $t("general.name.cloud") }}
        </n-tag>
        <n-tag
          v-if="song.mv"
          class="mv"
          round
          type="warning"
          size="small"
          :bordered="false"
          @click.stop="openVideo(song, $event)"
        >
          MV
        </n-tag>
      </div>
      <div class="meta">
        <AllArtists v-if="song.artist" class="text-hidden" :artistsData="song.artist" />
        <n-text class="alia text-hidden" depth="3" v-if="song.alia?.[0]">
          {{ song.alia[0] }}
        </n-text>
      </div>
    </div>
    <div class="album" v-if="!hideAlbum && song.album">
      <n-text v-button role="link" @click.stop="openAlbum(song, $event)">
        {{ song.album.name }}
      </n-text>
    </div>
    <div class="action">
      <n-icon
        v-button
        :aria-label="$t(liked ? 'player.controls.unlike' : 'player.controls.like')"
        class="like"
        size="20"
        @click.stop="music.changeLikeList(song, !liked)"
      >
        <Like :theme="liked ? 'filled' : 'outline'" />
      </n-icon>
      <n-icon
        v-button
        :aria-label="$t('menu.download')"
        class="download"
        size="20"
        @click.stop="emit('download')"
      >
        <DownloadFour theme="filled" />
      </n-icon>
      <n-icon
        v-button
        :aria-label="$t('player.controls.more')"
        class="more"
        size="20"
        :component="More"
        @click.stop="emit('more')"
      />
    </div>
    <n-text class="time">{{ song.time }}</n-text>
  </n-card>
</template>

<script setup lang="ts">
/**
 * One row of a song list. A component of its own, so that a new window of rows, a chunk that came
 * in or a track change renders only the rows it touches.
 */
import { DownloadFour, Like, More } from "@icon-park/vue-next";
import type { SongData } from "@/store/musicTypes";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { vButton } from "@/utils/ui/buttonRole";
import AllArtists from "../AllArtists.vue";
import { ROW_CONTENT_STYLE } from "./rowContentStyle";
import { rowIdentity, useSongLinks } from "./useSongLinks";

const { song } = defineProps<{
  song: SongData;
  /** Its place in the whole list, not in the rows rendered. */
  index: number;
  last: boolean;
  playing: boolean;
  hideAlbum: boolean;
}>();
const emit = defineEmits<{
  click: [];
  dblclick: [];
  contextmenu: [event: MouseEvent];
  /** The ⋯ button of the phone layout. */
  more: [];
  download: [];
}>();

const music = musicStore();
const { openSong, openAlbum, openVideo } = useSongLinks();
const liked = computed(() => Boolean(music.getSongIsLike(song)));
</script>

<style lang="scss" scoped>
@use "song-row";

.datalists .songs {
  @include song-row.layout;

  transition:
    background-color var(--duration-200) var(--ease-out),
    border-color var(--duration-200) var(--ease-out),
    box-shadow var(--duration-200) var(--ease-out);
  cursor: pointer;
  @media (hover: hover) {
    &:hover {
      border-color: var(--main-color);
      box-shadow:
        0 1px 2px -2px var(--main-boxshadow-color),
        0 3px 6px 0 var(--main-boxshadow-color),
        0 5px 12px 4px var(--main-boxshadow-hover-color);
      .action {
        .like,
        .download {
          opacity: 1;
          transform: scale(1);
        }
      }
    }
  }
  &.play {
    background-color: var(--main-second-color);
    border-color: var(--main-color);
    a,
    span,
    .n-icon {
      color: var(--main-color);
    }
    .artists {
      :deep(.artist) {
        .name,
        .line {
          color: var(--main-color);
        }
      }
    }
  }
  .pic,
  .num {
    font-size: 16px;
    font-weight: 700;
  }
  .name {
    .title {
      font-size: 16px;
      min-width: 0;
      display: flex;
      align-items: center;
      flex-direction: row;
      .n-text {
        -webkit-line-clamp: 2;
        line-clamp: 2;
        // `.text-hidden` breaks words anywhere, for one line; over two that splits Latin words
        // ("Remaster" / "ed"). Break between words, and inside one only if it does not fit.
        word-break: normal;
        overflow-wrap: anywhere;
        // The tone already sets the title off from the artist and album; 600 is too heavy.
        font-weight: 500;
        transition: color var(--duration-150) var(--ease-out);
        @media (hover: hover) {
          &:hover {
            color: var(--main-color);
          }
        }
      }
      .n-tag {
        flex-shrink: 0;
        transform: translateY(-1px);
        margin-left: 8px;
        height: 18px;
      }
      .vip {
        color: var(--main-color);
        background-color: var(--main-second-color);
      }
      .mv {
        cursor: pointer;
      }
    }
    .meta {
      display: flex;
      font-size: 13px;
      flex-direction: column;
      color: var(--text-secondary);
      // In light mode AllArtists draws the names in the title's own tone.
      :deep(.artists .name) {
        color: var(--text-secondary);
      }
      .artists {
        margin-top: 2px;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        word-break: normal;
        overflow-wrap: anywhere;
      }
      .alia {
        margin-top: 2px;
        font-size: 12px;
        opacity: 0.8;
      }
    }
  }
  .album .n-text {
    color: var(--text-secondary);
    transition: color var(--duration-150) var(--ease-out);
    @media (hover: hover) {
      &:hover {
        color: var(--main-color);
      }
    }
  }
  .action {
    display: flex;
    align-items: center;
    justify-content: space-evenly;
    @media (max-width: 768px) {
      width: 44px;
      .like,
      .download {
        display: none;
      }
      .more {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        cursor: pointer;
      }
    }
    @media (min-width: 769px) {
      .more {
        display: none;
      }
    }
    .like,
    .download {
      cursor: pointer;
      opacity: 0;
      transform: scale(0.8);
      color: var(--main-color);
      transition:
        opacity var(--duration-150) var(--ease-out),
        transform var(--duration-150) var(--ease-out);
      // Touch has no row hover to reveal them, and an invisible button still takes the tap.
      @media (hover: none) {
        opacity: 1;
        transform: none;
      }
      @media (hover: hover) {
        &:hover {
          transform: scale(1.1);
        }
      }
      &:active {
        transform: scale(1);
      }
    }
  }
}
</style>
