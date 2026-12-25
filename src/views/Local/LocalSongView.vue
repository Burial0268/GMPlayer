<template>
  <div class="local-song">
    <!--
      这个注释必须留在根元素**内部**，而且正文里不能出现 HTML 注释的结束记号（连续两个
      减号加一个右尖括号）。

      Vue 的 SFC 编译在 dev 下 `comments: true`，所以模板顶层的注释会变成一个真正的注释
      vnode —— 把它放在根元素前面，这个组件就有了**两个根节点**，是个 fragment。而
      `App.vue` 用的是 `<transition mode="out-in">`：Transition 只能作用于单个元素，拿到
      fragment 时离场永远不会完成，于是新页面只渲染一个空占位节点，主内容区就整片空白。
      而且**只在 dev 出现** —— 生产构建会把注释剥掉，正好把证据一起剥掉。

      至于结束记号：写在正文里会把这条注释就地截断，后面的文字变成真正的模板内容直接渲染
      到页面上。上一版就是这么翻的车。

      一并说明这一页为什么是「一个恒定根 + 三个状态各自是它的单个子元素」：状态切换如果换
      的是**根**元素，进场动画还在跑时把它换掉会让 Transition 抓着一个已经游离的锚点，下一
      次 patch 抛 `insertBefore of null`。网易那几个详情页用 v-if 换根没事，只是因为它们的
      请求要 100-300ms，那时动画早结束了；本地曲目走 IPC 是个位数毫秒，正落在动画中间。
    -->
    <DetailPage
      v-if="detail"
      :kind="$t('local.detail.kind')"
      :title="view?.title || view?.displayName || ''"
      :cover="coverUrl"
    >
      <template #creator>{{ view?.artist || $t("local.unknown") }}</template>
      <template #stats>
        <DetailStat v-if="view?.album" :icon="RecordDisc">{{ view.album }}</DetailStat>
        <DetailStat :icon="Time">{{ durationText }}</DetailStat>
        <DetailStat v-if="formatText" :icon="FileMusic">{{ formatText }}</DetailStat>
        <DetailStat v-if="detail.view.overridden" :icon="Write">
          {{ $t("local.detail.edited") }}
        </DetailStat>
      </template>
      <template #actions>
        <n-button strong secondary round type="primary" @click="playNow">
          <template #icon>
            <n-icon :component="PlayOne" />
          </template>
          {{ $t("general.name.play") }}
        </n-button>
        <n-button strong secondary round @click="toggleFavourite">
          <template #icon>
            <n-icon :component="detail.view.favourite ? Like : Unlike" />
          </template>
          {{ detail.view.favourite ? $t("local.detail.unlike") : $t("local.detail.like") }}
        </n-button>
        <n-button v-if="canReveal" strong secondary round @click="revealInFolder">
          <template #icon>
            <n-icon :component="FolderOpen" />
          </template>
          {{ $t("menu.revealInFolder") }}
        </n-button>
      </template>
      <!--
        `<n-tab>` 按钮 + 内容渲染在下面，**不用 `<n-tab-pane>`** —— 这是全站每个带
        标签的路由页面（Search / User / Artist / Profile / Discover / Local 首页）
        一致的写法，而 `n-tab-pane` 在这个仓库里只出现在弹窗（ListenTogetherModal）
        里，也就是从来没有在「keep-alive + 页面过场动画」下面跑过。

        差别不是风格：`n-tab-pane` 会额外套一层被 NTabs 用 ResizeObserver 量着的面板
        容器，而这一页离场时元素还在 DOM 里、正在被过场动画缩放。外层是
        `<transition mode="out-in">`，离场不结束进场就永远不开始，`<main>` 里只剩注释
        占位符 —— 就是「跳到任何其他页面主内容全白」。改成按钮 + `v-if` 后这层容器
        和它的观察者都不存在了。
      -->
      <n-tabs v-model:value="tab" type="line">
        <n-tab name="info">{{ $t("local.detail.tab.info") }}</n-tab>
        <n-tab name="tags">{{ $t("local.detail.tab.tags") }}</n-tab>
        <n-tab name="lyric">{{ $t("local.detail.tab.lyric") }}</n-tab>
      </n-tabs>
      <div class="pane">
        <LocalSongInfoPane v-if="tab === 'info'" :detail="detail" />
        <LocalSongTagsPane v-else-if="tab === 'tags'" :detail="detail" @updated="reload" />
        <LocalSongLyricPane v-else :detail="detail" @updated="reload" />
      </div>
    </DetailPage>
    <PageMissingState
      v-else-if="!trackKey || !loading"
      :text="!trackKey ? $t('general.name.noKeywords') : $t('local.detail.missing')"
    />
    <DetailPageSkeleton v-else kind="song" :label="$t('local.detail.kind')" />
  </div>
</template>

<script setup lang="ts">
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { useLayerNavigation } from "@/utils/navigation";
import {
  FileMusic,
  FolderOpen,
  Like,
  PlayOne,
  RecordDisc,
  Time,
  Unlike,
  Write,
} from "@icon-park/vue-next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { musicStore, useLocalLibraryStore } from "@/store";
import {
  localTrackDetail,
  localTrackToSongData,
  type LocalTrackDetail,
} from "@/utils/library/localLibrary";
import { getSongTime } from "@/utils/timeTools";
import { DEFAULT_COVER } from "@/utils/ncm/coverUrl";
import { isTauri } from "@/utils/tauri/core/runtime";
import { revealInFileManager } from "@/utils/app/openLink";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import LocalSongInfoPane from "./LocalSongInfoPane.vue";
import LocalSongTagsPane from "./LocalSongTagsPane.vue";
import LocalSongLyricPane from "./LocalSongLyricPane.vue";

/**
 * The detail page for one imported file.
 *
 * `DetailPage`, as for a Netease track (`views/Song/SongView.vue`), over three tabs
 * instead of comments and similar playlists, because a local file has no comment
 * thread and does have three things only this page can offer (what the file is, a
 * correction for its tags, a lyric import).
 *
 * Deliberately **not** a route on `/song`: that page is Netease's, keyed on a
 * positive id, and it fires three requests on mount. A local track's id is a
 * negative hash and belongs to nothing outside this process.
 */
const { t } = useI18n();
const router = useRouter();
const navigation = useLayerNavigation();
const music = musicStore();
const local = useLocalLibraryStore();
const { applyContentPanelAccent } = useContentPanelAccent();

const detail = ref<LocalTrackDetail | null>(null);
const loading = ref(true);
const tab = ref<"info" | "tags" | "lyric">("info");

/**
 * The locator.
 *
 * Carried in the query rather than the path: it is a Windows path or a
 * `content://` URI, and neither survives being a path segment.
 */
const trackKey = computed(() => {
  const raw = router.currentRoute.value.query.key;
  return typeof raw === "string" ? raw : Array.isArray(raw) ? (raw[0] ?? "") : "";
});

/**
 * The row, when there is one.
 *
 * Optional rather than `detail.value!.view`: `App.vue` keeps routed pages in
 * `<keep-alive>`, so this template can be re-rendered *after* the page stopped
 * being the active route — and a non-null assertion there throws inside Vue's
 * patch, which aborts it and leaves the whole main container blank. That was the
 * blank page after navigating away from this view.
 */
const view = computed(() => detail.value?.view);

/**
 * The cover, or the app's default picture.
 *
 * Never the empty string: `<n-image :src="">` makes Chromium resolve the empty
 * URL against the document, fail to decode the HTML it gets back, and draw its
 * own broken-image glyph. `fallback-src` does not cover that — it reacts to a
 * failed *load*, and an `<img>` that never had a real URL is not reliably one.
 * The fallback stays for the case it is actually for: a path that exists in the
 * index but whose file the OS reclaimed from the cache directory.
 */
const coverUrl = computed(() => {
  const path = detail.value?.view.coverPath;
  return path ? convertFileSrc(path) : DEFAULT_COVER;
});

const durationText = computed(() => getSongTime(view.value?.durationMs ?? 0) || "--:--");

const formatText = computed(() => {
  const row = view.value;
  if (!row) return "";
  const parts = [row.codec?.toUpperCase()].filter(Boolean) as string[];
  if (row.sampleRate) parts.push(`${(row.sampleRate / 1000).toFixed(1)} kHz`);
  if (row.bitrateBps) parts.push(`${Math.round(row.bitrateBps / 1000)} kbps`);
  return parts.join(" · ");
});

/**
 * Desktop only: the opener plugin's reveal action has no Android equivalent, and
 * a `content://` document has no folder to open.
 */
const canReveal = computed(
  () => isTauri() && !!detail.value && !detail.value.view.key.startsWith("content://"),
);

const reload = async () => {
  const key = trackKey.value;
  if (!key) {
    loading.value = false;
    detail.value = null;
    return;
  }
  loading.value = true;
  try {
    const next = await localTrackDetail(key);
    // The route may have changed while this was in flight.
    if (key !== trackKey.value) return;
    detail.value = next;
    if (next) {
      $setSiteTitle(`${next.view.title || next.view.displayName} - ${t("sidebar.localMusic")}`);
      if (next.view.coverPath) applyContentPanelAccent(convertFileSrc(next.view.coverPath));
    }
  } finally {
    if (key === trackKey.value) loading.value = false;
  }
};

const playNow = () => {
  if (!detail.value) return;
  music.setPersonalFmMode(false);
  music.addSongToPlaylists(localTrackToSongData(detail.value.view));
};

const toggleFavourite = async () => {
  if (!detail.value) return;
  const next = !detail.value.view.favourite;
  if (await local.setFavourite(detail.value.view.key, next)) {
    // Replace rather than mutate: list entries are `markRaw`'d, and this object
    // is handed to child panes.
    detail.value = { ...detail.value, view: { ...detail.value.view, favourite: next } };
  }
};

const revealInFolder = async () => {
  const key = view.value?.key;
  if (!key) return;
  try {
    await revealInFileManager(key);
  } catch (err) {
    console.error("[LocalSong] could not reveal the file:", err);
    $message.error(t("local.detail.revealFailed"));
  }
};

onMounted(() => {
  void reload();
  if (typeof $scrollToTop !== "undefined") $scrollToTop();
});

// Entering the page again with a different `?key=` reuses this component — the
// keep-alive key in `App.vue` is built from `route.matched[0].path` plus
// `query.id`, and this route carries neither a child path nor an `id`.
//
// The route-path guard is the load-bearing half: `trackKey` reads the *global*
// current route, so leaving this page for anywhere else makes it `""` and fires
// this watch. Without the guard that wiped `detail` on a page the user had
// already left, and the cached component then re-rendered with nothing to show.
watch(trackKey, (key, previous) => {
  if (router.currentRoute.value.path !== "/local/song") return;
  if (key !== previous) {
    tab.value = "info";
    void reload();
    if (typeof $scrollToTop !== "undefined") $scrollToTop();
  }
});
</script>

<style lang="scss" scoped>
.pane {
  min-width: 0;
}
</style>
