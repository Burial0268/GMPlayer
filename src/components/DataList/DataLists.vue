<template>
  <Transition mode="out-in">
    <div class="datalists" id="datalists" ref="listRef" v-if="listData[0]">
      <!-- No "#" over the first column: it holds covers, and a number only where there is none. -->
      <div class="song-list-head" aria-hidden="true">
        <div class="head-lead" />
        <div class="head-name">{{ $t("general.name.colTitle") }}</div>
        <div class="head-album" v-if="!hideAlbum">{{ $t("general.name.album") }}</div>
        <div class="head-action" />
        <div class="head-time">{{ $t("general.name.colDuration") }}</div>
      </div>
      <div ref="rowsRef" class="song-plain-list">
        <div
          v-if="spacers"
          class="page-window-spacer"
          :style="{ height: `${spacers.top}px` }"
          aria-hidden="true"
        />
        <SongRow
          v-for="{ song, index } in visibleRows"
          :key="`${song?.id ?? 'song'}-${index}`"
          :song="song"
          :index="index"
          :last="index === listData.length - 1"
          :playing="isLit(song)"
          :hide-album="hideAlbum"
          @dblclick="setting.listClickMode === 'dblclick' && playSong(song)"
          @click="onRowClick(song)"
          @contextmenu="menuRef?.open($event, song)"
          @more="menuRef?.open(null, song)"
          @download="menuRef?.download(song)"
        />
        <div
          v-if="spacers"
          class="page-window-spacer"
          :style="{ height: `${spacers.bottom}px` }"
          aria-hidden="true"
        />
      </div>
      <SongMenu
        ref="menuRef"
        :list="listRoot"
        :capabilities="capabilities"
        @play="playSong"
        @remove="emit('remove-track', $event)"
        @cloud-deleted="dropRow"
      />
      <LocatePill :show="outOfView" :locating="locating" @locate="locate" />
    </div>
    <n-empty v-else-if="loading === false" class="empty" :description="emptyText || undefined" />
    <SongListSkeleton v-else :hide-album="hideAlbum" />
  </Transition>
</template>

<script setup lang="ts">
import type { SongData } from "@/store/musicTypes";
import { musicStore, settingStore } from "@/store";
import LocatePill from "./songs/LocatePill.vue";
import SongListSkeleton from "./songs/SongListSkeleton.vue";
import SongMenu from "./songs/SongMenu.vue";
import SongRow from "./songs/SongRow.vue";
import { usePageWindow } from "./songs/usePageWindow";
import { usePlayingRow, type SongLocator } from "./songs/usePlayingRow";
import { useSongPlay, type QueueSource } from "./songs/useSongPlay";

const props = withDefaults(
  defineProps<{
    /** The rows, or as many of them as are loaded. */
    listData?: SongData[];
    /**
     * What playing a row queues, when that is more than `listData`: a search or a page shows only
     * some of the list. A function is asked when a row is played; if it fails, `listData` is queued.
     */
    queueData?: QueueSource;
    /** Finds the playing song in a list of which only the first part is loaded. */
    locate?: SongLocator | null;
    hideAlbum?: boolean;
    /** `false` once loaded, for the empty state; `null` shows the skeleton while there are no rows. */
    loading?: boolean | null;
    /** For the empty state; naive's own text without it. */
    emptyText?: string;
    /** Rows there will be once all are loaded, so that the page keeps one height. */
    totalRows?: number;
    /**
     * What the list allows (`utils/library/playlistSource`). A queue can hold local and Netease
     * songs, so the menu checks the row as well.
     */
    capabilities?: Record<string, any> | null;
  }>(),
  {
    listData: () => [],
    queueData: null,
    locate: null,
    hideAlbum: false,
    loading: null,
    emptyText: "",
    totalRows: 0,
    capabilities: null,
  },
);

const emit = defineEmits<{
  /** The end of `listData` comes near. The page itself has to ignore it while a chunk loads. */
  "reach-end": [];
  "remove-track": [song: SongData];
}>();

const music = musicStore();
const setting = settingStore();
const listRef = ref<HTMLElement | null>(null);
const menuRef = ref<InstanceType<typeof SongMenu> | null>(null);
const rows = () => props.listData;
const listRoot = () => listRef.value;

const pageWindow = usePageWindow({
  rows,
  total: () => Math.max(props.totalRows || 0, props.listData.length),
  onReachEnd: () => emit("reach-end"),
});
const { rootRef: rowsRef, visibleRows, spacers } = pageWindow;
const { outOfView, locating, locate } = usePlayingRow({
  listRef,
  rows,
  locator: () => props.locate,
  pageWindow,
});
const { pendingSong, playSong } = useSongPlay(rows, () => props.queueData);

/** The id of the song that plays, or was tapped to. */
const litId = computed(() => (pendingSong.value ?? music.getPlaySongData)?.id ?? null);
const isLit = (song: SongData) => litId.value !== null && String(song?.id) === String(litId.value);

const onRowClick = (song: SongData) => {
  if (window.innerWidth <= 768 || setting.listClickMode === "click") void playSong(song);
};

const dropRow = ({ id }: SongData) => {
  const index = props.listData.findIndex((song) => song.id === id);
  if (index >= 0) props.listData.splice(index, 1);
};
</script>

<style lang="scss" scoped>
.v-enter-active,
.v-leave-active {
  transition: opacity var(--duration-200) var(--ease-in-out);
}

.v-enter-from,
.v-leave-to {
  opacity: 0;
}
// No scroll anchoring: the page window corrects the offset itself, and two corrections shake.
.datalists,
.song-plain-list,
.page-window-spacer {
  overflow-anchor: none;
}
.page-window-spacer {
  flex: none;
}
// The columns' names. Their widths are the rows' own (`--song-*`). No line under it: the first row
// has rounded corners, which a line would stick out over.
.song-list-head {
  display: flex;
  align-items: center;
  padding: 0 var(--song-row-padding-x, 16px) 10px;
  color: var(--text-tertiary);
  font-size: 12px;
  opacity: 0.75;
  user-select: none;

  .head-lead {
    width: var(--song-lead-size, 50px);
    min-width: var(--song-lead-size, 50px);
    margin-right: var(--song-lead-gap, 16px);
    text-align: center;
  }

  .head-name {
    flex: var(--song-name-flex, 1);
    min-width: 0;
    padding-right: 20px;
  }

  .head-album {
    flex: var(--song-album-flex, 1);
    min-width: 0;
    padding-right: 20px;
  }

  .head-action {
    width: var(--song-action-width, 80px);
  }

  .head-time {
    width: var(--song-time-width, 40px);
  }

  // Only the title column would be left.
  @media (max-width: 768px) {
    display: none;
  }
}
.empty {
  margin: 40px 0;
}
</style>
