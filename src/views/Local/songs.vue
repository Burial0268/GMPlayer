<template>
  <div class="local-songs">
    <div v-if="!local.hasLibrary" class="empty">
      <n-empty :description="$t('local.noSources')" size="large">
        <template #extra>
          <n-space :size="10" justify="center">
            <n-button strong secondary round type="primary" @click="importDirectory">
              {{ $t("local.addFolder") }}
            </n-button>
            <!-- Both offered from the start: wanting one song is as ordinary as
                 wanting a folder. -->
            <n-button strong secondary round @click="importFiles">
              {{ $t("local.addFiles") }}
            </n-button>
          </n-space>
        </template>
      </n-empty>
    </div>

    <template v-else>
      <ListFilter v-model="keyword" :placeholder="$t('local.filterPlaceholder')">
        <n-select
          class="list-sort"
          v-model:value="sort"
          size="small"
          :options="sortOptions"
          :consistent-menu-width="false"
        />
        <HintTooltip :label="$t('local.toggleOrder')">
          <n-button
            class="list-order"
            size="small"
            circle
            quaternary
            :aria-label="$t('local.toggleOrder')"
            @click="descending = !descending"
          >
            <template #icon>
              <n-icon :component="descending ? SortAmountDown : SortAmountUp" />
            </template>
          </n-button>
        </HintTooltip>
      </ListFilter>

      <DataLists
        :listData="songs"
        :loading="loading"
        :capabilities="capabilities"
        :empty-text="$t('local.noMatches')"
        :locate="locateAdapter"
        :queue-data="fullQueue"
        show-header
        page-window
        :virtual-item-size="54"
        :virtual-threshold="40"
        :total-rows="total"
        @reach-end="loadMore"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { SortAmountDown, SortAmountUp } from "@icon-park/vue-next";
import { useI18n } from "vue-i18n";
import { musicStore, useLocalLibraryStore } from "@/store";
import DataLists from "@/components/DataList/DataLists.vue";
import ListFilter from "@/components/DataList/ListFilter.vue";
import { LOCAL_AUTO_CAPABILITIES } from "@/utils/library/playlistSource";
import type { SongData } from "@/store/musicTypes";

const { t } = useI18n();
const music = musicStore();
const local = useLocalLibraryStore();

/**
 * One page's worth. Chosen to be comfortably more than a screen so the first
 * paint is complete, and small enough that a 20k-track library does not cross
 * the IPC boundary at once.
 */
const PAGE_SIZE = 200;

const songs = ref<SongData[]>([]);
const total = ref(0);
const loading = ref(false);
const keyword = ref("");
const sort = ref<"title" | "artist" | "album" | "added" | "duration">("title");
const descending = ref(false);

const capabilities = LOCAL_AUTO_CAPABILITIES;

const sortOptions = computed(() => [
  { label: t("local.sort.title"), value: "title" },
  { label: t("local.sort.artist"), value: "artist" },
  { label: t("local.sort.album"), value: "album" },
  { label: t("local.sort.added"), value: "added" },
  { label: t("local.sort.duration"), value: "duration" },
]);

/**
 * Reload from the first page.
 *
 * Guarded by a token rather than by a boolean: typing in the filter fires this
 * on every keystroke, and without the token a slow early request could land
 * after a fast later one and show results for a query the user has moved on
 * from.
 */
let requestToken = 0;

const reload = async () => {
  const token = ++requestToken;
  loading.value = true;
  try {
    const page = await local.page({
      keyword: keyword.value.trim() || undefined,
      sort: sort.value,
      descending: descending.value,
      offset: 0,
      limit: PAGE_SIZE,
    });
    if (token !== requestToken) return;
    songs.value = page.songs;
    total.value = page.total;
  } finally {
    if (token === requestToken) loading.value = false;
  }
};

const loadMore = async () => {
  if (loading.value || songs.value.length >= total.value) return;
  const token = ++requestToken;
  loading.value = true;
  try {
    const page = await local.page({
      keyword: keyword.value.trim() || undefined,
      sort: sort.value,
      descending: descending.value,
      offset: songs.value.length,
      limit: PAGE_SIZE,
    });
    if (token !== requestToken) return;
    songs.value = songs.value.concat(page.songs);
    total.value = page.total;
  } finally {
    if (token === requestToken) loading.value = false;
  }
};

/**
 * 点播时入队的列表：整库、按当前排序、**不带筛选**。
 *
 * 这一页的 `songs` 既是分页前缀、筛选又在 Rust 里做，所以它从来不是完整列表——直接入队
 * 会把播放队列缩成搜索结果（或只剩已翻到的几页）。`limit: 0` 是「不分页」，一次 IPC。
 */
const fullQueue = async (): Promise<SongData[]> =>
  (await local.page({ sort: sort.value, descending: descending.value, limit: 0 })).songs;

const importDirectory = async () => {
  await local.importDirectory();
  await reload();
};

const importFiles = async () => {
  await local.importFiles();
  await reload();
};

// ── 定位到正在播放 ──────────────────────────────────────────
//
// 分页页面（`page-window`）只把已加载的前缀交给 `DataLists`，所以内置那颗定位药丸的
// 默认查找（在 `listData` 里按 id 找）够不着还没翻到的行——正在播放的曲目一旦在前缀
// 之外，药丸就既不出现也定位不了。这里维护一个「在完整列表中的下标」的 ref 补上这一段：
// 供 `DataLists` 的 `locate.resolveIndex` 同步读取，另在后台按 uri 翻页直到找到它。
//
// 「全部歌曲」列出库里每一首，所以只要**是本地曲目且当前没有筛选**（筛选可能把它排除
// 在结果之外），后台翻页就一定能找到——代价有界，找到即停。
const locateIndex = ref(-1);

const playingMatches = (song: SongData, playing: SongData): boolean =>
  (!!playing.local?.uri && song.local?.uri === playing.local.uri) ||
  (playing.id !== undefined && playing.id !== null && String(song.id) === String(playing.id));

const rescanLocate = () => {
  const playing = music.getPlaySongData;
  locateIndex.value = playing ? songs.value.findIndex((song) => playingMatches(song, playing)) : -1;
};

let locateToken = 0;
const resolveLocate = async () => {
  // The trigger below already bumped the token, cancelling any in-flight loop; capture it.
  const mine = locateToken;
  rescanLocate();
  const playing = music.getPlaySongData;
  if (locateIndex.value >= 0 || !playing?.local?.uri || keyword.value.trim()) return;
  while (mine === locateToken && locateIndex.value < 0 && songs.value.length < total.value) {
    const before = songs.value.length;
    await loadMore();
    if (mine !== locateToken) return;
    rescanLocate();
    // A page that added nothing means the list is as complete as it gets.
    if (songs.value.length <= before) break;
  }
};

// Re-run when the playing song changes *or* when the first page lands (total 0 → N).
// The immediate run fires before onMounted's reload, so without watching `total` a song
// sitting beyond the first page would never kick off the background paging.
watch(
  [() => music.getPlaySongData?.id, total],
  () => {
    locateToken++;
    void resolveLocate();
  },
  { immediate: true },
);
// Keep the in-prefix index live across reloads: a sort change replaces `songs` without
// changing `total`, so this array watch — not the trigger above — is what catches it.
watch(songs, rescanLocate);

const locateAdapter = {
  resolveIndex: (): number => locateIndex.value,
  ensureLoaded: async (index: number): Promise<void> => {
    while (songs.value.length <= index && songs.value.length < total.value) {
      const before = songs.value.length;
      await loadMore();
      if (songs.value.length <= before) break;
    }
  },
};

// Debounced so a filter keystroke does not become an IPC round trip. Deliberately
// a local timer: `utils/debounce.ts` shares one module-level handle app-wide, so
// using it here would cancel whatever else happened to be pending.
let filterTimer: ReturnType<typeof setTimeout> | undefined;
watch(keyword, () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(reload, 220);
});
watch([sort, descending], reload);
// `trackCount` covers a scan; `revision` covers an edit made on a detail page,
// which leaves the count alone. This view is kept alive, so without the second
// one navigating back shows the cached rows forever.
watch([() => local.trackCount, () => local.revision], reload);

onMounted(() => {
  $setSiteTitle(t("sidebar.localMusic") + " - " + t("local.tab.songs"));
  reload();
});

onBeforeUnmount(() => clearTimeout(filterTimer));
</script>

<style lang="scss" scoped>
@use "@/style/detail-song-list" as song-list;

/* The rows are the detail pages' striped stack (`style/detail-song-list`). */
.local-songs {
  @include song-list.rows;

  .list-sort {
    width: 116px;
    flex-shrink: 0;

    // n-select 的可见填充不在根上：`.n-base-selection-label` 自己画 naive 的
    // `--n-color`（亮色主题是纯白），圆角从 `.n-base-selection` 继承的 3px。上面那层
    // 玻璃因此被整块盖住，而白底又会从被改成药丸的描边四角漏出来——和 n-input 之前那处
    // 是同一个症状。naive 的 `--n-*` 是内联写在组件根元素上的、样式表覆盖不掉，所以只能
    // 覆盖读它们的属性本身。`--n-color-active`（聚焦/展开时的填充）也是同一个白，这里的
    // 选择器压得过 `.n-base-selection--active` 那条，一并盖掉。
    :deep(.n-base-selection),
    :deep(.n-base-selection-label) {
      background-color: transparent;
      border-radius: var(--radius-pill);
    }

    // 描边比 n-input 那份多带一层 `.n-base-selection`：naive 的 hover 规则
    // （`.n-base-selection:not(--disabled):hover .n-base-selection__state-border`）
    // 和四个类的写法同权重，同权重就靠注入顺序决胜，而 naive 是运行时挂载样式的、永远在
    // 打包 CSS 之后——不提权的话一 hover 药丸描边就跳回 naive 的默认色。
    :deep(.n-base-selection .n-base-selection__border),
    :deep(.n-base-selection .n-base-selection__state-border) {
      border: 1px solid var(--field-border);
      border-radius: var(--radius-pill);
    }
  }

  .list-order {
    flex-shrink: 0;
  }

  .empty {
    display: flex;
    justify-content: center;
    padding: 60px 0;
  }

  @media (max-width: 768px) {
    .list-sort {
      width: 104px;
    }
  }
}
</style>
