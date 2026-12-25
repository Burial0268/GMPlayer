<template>
  <DetailPage :kind="typeLabel" :title="meta.name || $t('local.unknown')" :cover="coverUrl">
    <template #creator>{{ meta.description || $t("sidebar.localMusic") }}</template>
    <template #stats>
      <DetailStat :icon="MusicList">
        {{ $t("local.trackCount", { count: meta.trackCount }) }}
      </DetailStat>
      <DetailStat v-if="meta.totalDurationMs > 0" :icon="Time">{{ totalDuration }}</DetailStat>
    </template>
    <template #actions>
      <n-button strong secondary round type="primary" :disabled="!songs.length" @click="playAll">
        <template #icon>
          <n-icon :component="PlayOne" />
        </template>
        {{ $t("general.name.playAll") }}
      </n-button>
      <n-button v-if="canExport" strong secondary round @click="exportPlaylist">
        <template #icon>
          <n-icon :component="Download" />
        </template>
        {{ $t("local.exportM3u") }}
      </n-button>
    </template>
    <div v-content-intro class="tracks">
      <ListFilter v-model="searchKeyword" :busy="isSearching && loading" />
      <DataLists
        :listData="displayData"
        :queue-data="songs"
        :loading="loading"
        :capabilities="capabilities"
        :empty-text="isSearching ? $t('general.name.noSearchResult') : $t('local.noMatches')"
        :locate="locateAdapter"
        show-header
        page-window
        :virtual-item-size="54"
        :virtual-threshold="40"
        :total-rows="displayTotalRows"
        @reach-end="loadMore"
        @remove-track="removeTrack"
      />
    </div>
  </DetailPage>
</template>

<script setup lang="ts">
import { convertFileSrc } from "@tauri-apps/api/core";
import { Download, MusicList, PlayOne, Time } from "@icon-park/vue-next";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import { musicStore, useLocalLibraryStore } from "@/store";
import { fuzzyFilterSongs } from "@/utils/ui/fuzzySearch";
import { DEFAULT_COVER } from "@/utils/ncm/coverUrl";
import DataLists from "@/components/DataList/DataLists.vue";
import ListFilter from "@/components/DataList/ListFilter.vue";
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { localPlaylistExportM3u, localPlaylistRemoveTracks } from "@/utils/library/localLibrary";
import { capabilitiesFor, queryForRef, refFromQuery } from "@/utils/library/playlistSource";
import { isMobile } from "@/utils/tauri/platform/mobile";
import type { SongData } from "@/store/musicTypes";

/**
 * The detail view for every local collection.
 *
 * A separate view rather than a generalised `PlayListView.vue` on purpose. That
 * file is ~1600 lines, and a large share of it is compensation for Netease being
 * read-after-write inconsistent: a pending delta laid over the server's answer,
 * `MAX_RECONCILE_ATTEMPTS`, whole-entry replacement because rows are `markRaw`'d.
 * A local write is synchronous and authoritative, so none of that applies and
 * adopting it would introduce problems that do not exist here. What the two
 * genuinely share is `DataLists.vue`, and that is the expensive part.
 */
const PAGE_SIZE = 200;

const { t } = useI18n();
const route = useRoute();
const music = musicStore();
const local = useLocalLibraryStore();
const { vContentIntro } = useContentIntro();

const songs = ref<SongData[]>([]);
const loading = ref(false);
const meta = ref({ name: "", description: "", trackCount: 0, totalDurationMs: 0 });

// ── 列表内筛选 ──────────────────────────────────────────────
//
// 与歌单页/专辑页同一个交互：只在已加载的行里过滤，并在有关键词时把剩下的页也补齐。
// 本地库补页不花网络，只花一次 IPC，所以这里不需要歌单页那套防抖 + 让位的机制。
const searchKeyword = ref("");
const normalizedKeyword = computed(() => searchKeyword.value.trim());
const isSearching = computed(() => !!normalizedKeyword.value);

const displayData = computed(() =>
  isSearching.value ? fuzzyFilterSongs(songs.value, normalizedKeyword.value) : songs.value,
);

/** 搜索时总高按**过滤结果**算，否则按总行数——否则搜索态下会留一大截空白。 */
const displayTotalRows = computed(() =>
  isSearching.value ? displayData.value.length : meta.value.trackCount,
);

const playlistRef = computed(() => refFromQuery(route.query as Record<string, unknown>));
const capabilities = computed(() => capabilitiesFor(playlistRef.value));

const typeLabel = computed(() => {
  switch (playlistRef.value.kind) {
    case "local-album":
      return t("local.tab.albums");
    case "local-artist":
      return t("local.tab.artists");
    case "local-folder":
      return t("local.tab.folders");
    case "local-favourites":
      return t("local.favourites");
    case "local-playlist":
      return t("local.tab.playlists");
    default:
      return t("local.tab.songs");
  }
});

const coverUrl = computed(() => {
  const path = songs.value.find((song) => song.local?.coverPath)?.local?.coverPath;
  // Never the empty string — see the same computed in `LocalSongView.vue` for
  // why that draws the WebView's broken-image glyph rather than the fallback.
  return path ? convertFileSrc(path) : DEFAULT_COVER;
});

/**
 * `h:mm:ss` / `mm:ss` for a whole list.
 *
 * Not `getSongTime`, which formats a single track with `date-fns` and wraps past
 * one hour — an album is routinely longer than that, and `getLongTime` is a
 * *date* formatter despite the name.
 */
const totalDuration = computed(() => {
  const seconds = Math.round(meta.value.totalDurationMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
});

/**
 * Export writes a file through the native save dialog, which mobile does not
 * have — writing a document through SAF would need `ACTION_CREATE_DOCUMENT`, and
 * this library only ever reads. Hidden rather than left to fail.
 */
const isMobilePlatform = ref(false);
const canExport = computed(() => capabilities.value.reorder && !isMobilePlatform.value);

let requestToken = 0;

const load = async (append = false) => {
  const query = queryForRef(playlistRef.value);
  if (!query) return;
  const token = ++requestToken;
  loading.value = true;
  try {
    const page = await local.page({
      ...query,
      offset: append ? songs.value.length : 0,
      limit: PAGE_SIZE,
    });
    if (token !== requestToken) return;
    songs.value = append ? songs.value.concat(page.songs) : page.songs;
    meta.value = {
      name: headerName(),
      description: headerDescription(),
      trackCount: page.total,
      // Only what has been loaded can be summed; the total row count is
      // authoritative but the durations of unfetched rows are not known. Shown
      // once everything is in, so it is either right or absent.
      totalDurationMs:
        songs.value.length >= page.total
          ? songs.value.reduce((sum, song) => sum + Number(song.dt ?? 0), 0)
          : 0,
    };
  } finally {
    if (token === requestToken) loading.value = false;
  }
};

const headerName = (): string => {
  const value = playlistRef.value;
  switch (value.kind) {
    case "local-album":
      return value.album;
    case "local-artist":
      return value.artist;
    case "local-folder":
      return value.folder || sourceName(value.sourceId);
    case "local-favourites":
      return t("local.favourites");
    case "local-playlist":
      return local.playlists.find((playlist) => playlist.id === value.id)?.name ?? "";
    default:
      return t("local.tab.songs");
  }
};

const headerDescription = (): string => {
  const value = playlistRef.value;
  if (value.kind === "local-playlist") {
    return local.playlists.find((playlist) => playlist.id === value.id)?.description ?? "";
  }
  if (value.kind === "local-folder") return sourceName(value.sourceId);
  return "";
};

const sourceName = (sourceId: string): string =>
  local.sources.find((source) => source.id === sourceId)?.displayName ?? "";

const loadMore = () => {
  if (loading.value || songs.value.length >= meta.value.trackCount) return;
  load(true);
};

/**
 * Typing in the filter pulls the rest of the list in.
 *
 * The filter runs over loaded rows only, so without this a search on a
 * partially-scrolled list would silently miss everything past the last page. One
 * `local_library_list` call per page and no network, so it can simply loop —
 * unlike the Netease path, which has to yield between chunks.
 */
watch(isSearching, async (searching) => {
  if (!searching) return;
  while (isSearching.value && songs.value.length < meta.value.trackCount) {
    const before = songs.value.length;
    await load(true);
    // A page that added nothing means the list is as complete as it will get;
    // continuing would spin forever on a stale total.
    if (songs.value.length <= before) break;
  }
});

const playAll = () => {
  if (!songs.value.length) return;
  music.setPlaylists(songs.value);
  music.addSongToPlaylists(songs.value[0], true);
};

/**
 * Take a row out of this playlist.
 *
 * Patched locally *and* written through, in that order — the write is
 * synchronous and authoritative, so unlike the Netease path there is nothing to
 * reconcile and no pending delta to carry. The row is dropped from the local
 * array rather than the page refetched, because a refetch at this offset would
 * pull in a row from the next page and shift everything the user is looking at.
 */
const removeTrack = async (song: SongData) => {
  const value = playlistRef.value;
  const key = song?.local?.uri;
  if (value.kind !== "local-playlist" || !key) return;
  try {
    const removed = await localPlaylistRemoveTracks(value.id, [key]);
    if (!removed) return;
    songs.value = songs.value.filter((row) => row.local?.uri !== key);
    meta.value = { ...meta.value, trackCount: Math.max(0, meta.value.trackCount - removed) };
    await local.refreshPlaylists();
  } catch (err) {
    $message.error(String(err));
  }
};

const exportPlaylist = async () => {
  const value = playlistRef.value;
  if (value.kind !== "local-playlist") return;
  try {
    const count = await localPlaylistExportM3u(value.id);
    // 0 means the save dialog was dismissed, which is not worth a toast.
    if (count > 0) $message.success(t("local.exported", { count }));
  } catch (err) {
    $message.error(String(err));
  }
};

// ── 定位到正在播放 ──────────────────────────────────────────
//
// 与 `views/Local/songs.vue` 同一套：分页页面只把已加载前缀交给 `DataLists`，正在
// 播放的曲目一旦落在前缀之外，内置定位药丸的默认 id 查找就够不着。这里维护「完整
// 列表中的下标」的 ref 补齐——供 `locate.resolveIndex` 同步读取，另在后台按 uri 翻页
// 找它。
//
// 后台翻页前先做一次**廉价的归属判断**：不然在这一页放着的时候播另一张专辑，会把当前
// 这张从头翻到尾白找一趟。自动集合能从曲目自带的标签判断归属；用户歌单判断不了归属，
// 就只在已加载前缀里找（不后台翻页）。
const locateIndex = ref(-1);

const playingMatches = (song: SongData, playing: SongData): boolean =>
  (!!playing.local?.uri && song.local?.uri === playing.local.uri) ||
  (playing.id !== undefined && playing.id !== null && String(song.id) === String(playing.id));

const playingIsMember = (playing: SongData): boolean => {
  const value = playlistRef.value;
  switch (value.kind) {
    case "local-favourites":
      return local.isFavourite(playing.local?.uri);
    case "local-album":
      return playing.album?.name === value.album;
    case "local-artist":
      return (playing.artist ?? []).some((artist) => artist?.name === value.artist);
    case "local-folder":
      return playing.local?.sourceId === value.sourceId;
    default:
      // local-playlist / local-all：无法从标签廉价判断归属，只在已加载前缀里找。
      return false;
  }
};

const rescanLocate = () => {
  const playing = music.getPlaySongData;
  // Index into what `DataLists` actually renders (`displayData`) so the row id and
  // the page-window offset line up — in search mode that is the filtered subset.
  locateIndex.value = playing
    ? displayData.value.findIndex((song) => playingMatches(song, playing))
    : -1;
};

let locateToken = 0;
const resolveLocate = async () => {
  // The trigger below already bumped the token, cancelling any in-flight loop; capture it.
  const mine = locateToken;
  rescanLocate();
  const playing = music.getPlaySongData;
  // Search already pulls every page in (see the `isSearching` watcher), so there
  // is nothing left to page toward; skip the background walk there.
  if (
    locateIndex.value >= 0 ||
    isSearching.value ||
    !playing?.local?.uri ||
    !playingIsMember(playing)
  ) {
    return;
  }
  while (
    mine === locateToken &&
    locateIndex.value < 0 &&
    songs.value.length < meta.value.trackCount
  ) {
    const before = songs.value.length;
    await load(true);
    if (mine !== locateToken) return;
    rescanLocate();
    if (songs.value.length <= before) break;
  }
};

// Re-run when the playing song changes *or* when the collection size first lands
// (trackCount 0 → N). The immediate run fires before the first page loads, so without
// watching trackCount a song beyond the first page would never trigger paging.
watch(
  [() => music.getPlaySongData?.id, () => meta.value.trackCount],
  () => {
    locateToken++;
    void resolveLocate();
  },
  { immediate: true },
);
// `displayData` rather than `songs`: it also changes when the filter keyword does,
// which shifts the playing row's rendered index without the loaded set growing.
watch(displayData, rescanLocate);

const locateAdapter = {
  resolveIndex: (): number => locateIndex.value,
  ensureLoaded: async (index: number): Promise<void> => {
    while (songs.value.length <= index && songs.value.length < meta.value.trackCount) {
      const before = songs.value.length;
      await load(true);
      if (songs.value.length <= before) break;
    }
  },
};

watch(
  () => route.fullPath,
  () => {
    if (route.path === "/local/playlist") load();
  },
);
// The playlist name comes from the store, which may hydrate after the first
// paint; re-derive the header without refetching the rows.
watch(
  () => local.playlists,
  () => {
    meta.value = { ...meta.value, name: headerName(), description: headerDescription() };
  },
);
// An edit made on a track's detail page. This view is kept alive and loads from
// `onMounted`, so nothing else would ever re-read the corrected rows.
//
// Recorded rather than dropped when it lands while the page is hidden — which is
// the normal case, since the edit is made on `/local/song` — and paid on the next
// activation. Guarding on the route and returning would lose the change outright:
// `onMounted` does not run again for a cached instance.
let loadedRevision = local.revision;
let active = true;

watch(
  () => local.revision,
  () => {
    if (!active) return;
    loadedRevision = local.revision;
    void load();
  },
);

onActivated(() => {
  active = true;
  if (local.revision === loadedRevision) return;
  loadedRevision = local.revision;
  void load();
});
onDeactivated(() => {
  active = false;
});

onMounted(async () => {
  isMobilePlatform.value = await isMobile();
  await local.hydrate();
  await load();
  loadedRevision = local.revision;
  if (active) $setSiteTitle(`${meta.value.name} - ${t("sidebar.localMusic")}`);
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-song-list" as song-list;

.tracks {
  min-width: 0;
  @include song-list.rows;
}
</style>
