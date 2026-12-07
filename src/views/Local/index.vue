<template>
  <div class="local">
    <!--
      Not decoration — this is the mobile login entry point.

      `MobileTabBar` points its "library" tab here when signed out, which removes
      the `/user` → `needLogin` guard → `/login` bounce that used to be the only
      way to sign in on a phone. The other two entry points in the app are the
      sidebar avatar (desktop-only) and a card on the home page, so without this
      banner a signed-out mobile user has no route to a login screen at all.
    -->
    <div v-if="!user.userLogin" class="local-login-banner">
      <div class="text">
        <n-text class="title">{{ $t("local.loginTitle") }}</n-text>
        <n-text class="tip" :depth="3">{{ $t("local.loginTip") }}</n-text>
      </div>
      <n-button
        strong
        secondary
        round
        type="primary"
        @click="navigation.openPage(loginTarget(), { origin: $event })"
      >
        {{ $t("nav.avatar.login") }}
      </n-button>
    </div>

    <header class="local-head">
      <div class="icon-badge">
        <n-icon :component="FolderMusic" />
      </div>
      <div class="text">
        <span class="eyebrow s-label">{{ $t("nav.user") }}</span>
        <h1 class="title">{{ $t("sidebar.localMusic") }}</h1>
        <n-text class="tip" :depth="3">
          {{ $t("local.summary", { sources: local.sources.length, tracks: local.trackCount }) }}
        </n-text>
      </div>
      <div class="actions">
        <!--
          下载目录本身就是本地库的一个来源，所以下载管理放在这里而不是只藏在设置里：
          歌下完了就出现在这一页，任务面板理应也在这一页够得着。
        -->
        <n-badge :value="download.activeCount" :max="99" :show="download.busy">
          <n-button strong secondary round @click="downloadRef?.open()">
            <template #icon>
              <n-icon :component="DownloadFour" />
            </template>
            {{ $t("download.manager") }}
          </n-button>
        </n-badge>
        <!-- 未登录时手机底栏「音乐库」落在这一页，侧栏的播放历史又只在桌面显示。 -->
        <n-button v-if="isMobile" strong secondary round @click="navigation.openPage('/history')">
          <template #icon>
            <n-icon :component="History" />
          </template>
          {{ $t("sidebar.history") }}
        </n-button>
        <n-button strong secondary round @click="importRef?.open()">
          <template #icon>
            <n-icon :component="FolderOpen" />
          </template>
          {{ $t("local.manageSources") }}
        </n-button>
      </div>
    </header>

    <n-tabs
      class="main-tab local-tab"
      type="segment"
      v-model:value="tabValue"
      @update:value="tabChange"
    >
      <n-tab name="songs">{{ $t("local.tab.songs") }}</n-tab>
      <n-tab name="albums">{{ $t("local.tab.albums") }}</n-tab>
      <n-tab name="artists">{{ $t("local.tab.artists") }}</n-tab>
      <n-tab name="folders">{{ $t("local.tab.folders") }}</n-tab>
      <n-tab name="playlists">{{ $t("local.tab.playlists") }}</n-tab>
    </n-tabs>

    <div class="content">
      <router-view v-slot="{ Component }">
        <Transition :name="transitionName" mode="out-in">
          <keep-alive>
            <component :is="Component" />
          </keep-alive>
        </Transition>
      </router-view>
    </div>

    <ImportLocalMusic ref="importRef" />
    <DownloadManager ref="downloadRef" />
  </div>
</template>

<script setup lang="ts">
import { DownloadFour, FolderMusic, FolderOpen, History } from "@icon-park/vue-next";
import { useRoute } from "vue-router";
import { useLayerNavigation } from "@/utils/navigation";
import { useI18n } from "vue-i18n";
import { userStore, useDownloadStore, useLocalLibraryStore } from "@/store";
import { useTabTransition } from "@/composables/useTabTransition";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import ImportLocalMusic from "@/components/DataModal/ImportLocalMusic.vue";
import DownloadManager from "@/components/DataModal/DownloadManager.vue";

const { t } = useI18n();
const route = useRoute();
const navigation = useLayerNavigation();
const user = userStore();
const local = useLocalLibraryStore();
const download = useDownloadStore();
const importRef = ref<InstanceType<typeof ImportLocalMusic> | null>(null);
const downloadRef = ref<InstanceType<typeof DownloadManager> | null>(null);

// 手机上登录后底栏「音乐库」改指 `/user`（见 `MobileTabBar.vue`）。只关掉登录页会落回
// 这一页，看起来像没登录成功，所以直接带上 redirect 让 `LoginView` 切过去。
const { isMobile } = useResponsiveLayout();
const loginTarget = () =>
  isMobile.value ? { path: "/login", query: { redirect: "/user" } } : "/login";

const TABS = ["songs", "albums", "artists", "folders", "playlists"];
const { transitionName, updateDirection, syncIndex } = useTabTransition(TABS);

const tabValue = ref(route.path.split("/")[2] || "songs");
syncIndex(tabValue.value);

const tabChange = (value: string) => {
  updateDirection(value);
  navigation.replacePage({ path: `/local/${value}` });
};

watch(
  () => route.path,
  (path) => {
    // Only react to the tab routes; the detail view lives at `/local/playlist`
    // and would otherwise select a tab that does not exist.
    const segment = path.split("/")[2];
    if (!TABS.includes(segment)) return;
    tabValue.value = segment;
    syncIndex(segment);
  },
);

onMounted(async () => {
  $setSiteTitle(t("sidebar.localMusic"));
  // Cheap and idempotent; the library itself is paged on demand.
  await local.hydrate();
  if (!local.albums.length && local.trackCount > 0) await local.loadGroups();
  // Subscribes to the queue's event channel, so the badge follows a batch that
  // was started somewhere else — or before this page existed.
  void download.hydrate();
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";
.local {
  padding: 6px 0 32px;

  .local-login-banner {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 24px;
    padding: 16px 20px;
    border-radius: var(--radius-md);
    background-color: color-mix(in srgb, var(--main-color) 8%, transparent);
    .text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
      .title {
        font-size: 16px;
        font-weight: 700;
      }
      .tip {
        font-size: 13px;
      }
    }
    button {
      margin-left: auto;
      flex-shrink: 0;
    }
    @media (max-width: 620px) {
      flex-direction: column;
      align-items: flex-start;
      button {
        margin-left: 0;
        width: 100%;
      }
    }
  }

  // 与 `/user`、搜索结果页同一套头部。
  .local-head {
    display: flex;
    align-items: center;
    gap: 16px;
    min-width: 0;

    .icon-badge {
      --size: clamp(52px, 7vw, 72px);
      display: grid;
      place-items: center;
      width: var(--size);
      height: var(--size);
      flex-shrink: 0;
      border-radius: var(--radius-panel);
      background-color: color-mix(in srgb, var(--main-color) 14%, transparent);
      color: var(--main-color);
      font-size: calc(var(--size) * 0.45);
    }

    .text {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;

      .eyebrow {
        margin-bottom: 10px;
        color: var(--n-text-color-3);
      }

      .title {
        margin: 0;
        font-size: detail-header.$title-section;
        font-weight: 700;
        line-height: 1.08;
        letter-spacing: -0.02em;
        color: var(--n-text-color);
      }

      .tip {
        margin-top: 6px;
        font-size: 13px;
      }
    }

    .actions {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 10px;
    }

    // 窄屏/移动端（`isMobile` 在 ≤768px 时还会多出一颗「播放历史」按钮）把操作区整块
    // 移到下一行，并按按钮自身内容宽度自动换行：旧规则在 ≤620px 写 `flex: 1`（基准 0%）
    // 且不换行，三颗 17px 按钮被强压到 ~90px 宽，导致文字直接溢出胶囊并叠到相邻按钮上；
    // 621–768px 则未换行，按钮会与标题重叠。
    @media (max-width: 768px) {
      flex-wrap: wrap;

      .actions {
        width: 100%;
        flex-wrap: wrap;
        gap: 8px;

        > * {
          flex: 1 0 auto;
          max-width: 100%;
        }

        // Only stretch the button *inside* `<n-badge>` to fill its flex slot; setting
        // `width: 100%` on direct `.n-button` flex items sets `flex-basis: 100%` and
        // forces every button onto its own full-width row even when two or three fit.
        :deep(.n-badge .n-button) {
          width: 100%;
        }
      }
    }
  }

  .local-tab {
    margin-top: 22px;
    max-width: 480px;

    @media (max-width: 480px) {
      :deep(.n-tabs-tab) {
        font-size: 13px;
        padding-inline: 4px;
      }
    }
  }

  // 用 `overflow: clip` 而**不是** `hidden`。两者裁剪效果一样（这里只是要把 slide 转场
  // 那 ±20px 的横向位移收住），但 `hidden` 会让这个盒子成为**滚动容器**——于是它就是
  // `songs.vue` 里 `.list-toolbar` 那条 `position: sticky` 解析所依据的 scrollport。
  //
  // 这不是「sticky 不生效」而已：sticky 是「把盒子平移到约束矩形内的最小位移」，而约束
  // 矩形是 scrollport 按 inset 内缩后的框。工具栏的自然位置就在 `.content` 顶端，于是
  // 「距 scrollport 顶端至少 48px」这条要求把它**往下推**了整整一个
  // `--content-sticky-top`（桌面 48px，移动端 46px + 安全区），正好压在
  // `.song-list-head` 的「专辑 / 时长」和头几行上；而这个容器 `scrollTop` 恒为 0，
  // 所以滚动时也永远钉不住。上方那条空带就是它让出来的原位。
  //
  // `clip` 按规范不建立滚动容器，sticky 因此回到外层 `.n-scrollbar-container`（App 那
  // 一个）上解析，`--content-sticky-top` 才对得上它的本意：钉在 Nav 下沿。顺带也没有
  // 了「聚焦输入框把这个容器内部滚一段、整页内容跟着偏移」这种隐蔽故障。
  //
  // `/artist`、`/user`、`/search` 的标签页壳子放进 DataLists 的定位药丸时已同样改成 `clip`；
  // `/discover`、`/profile` 还是 `hidden`——它们眼下没有 sticky 构件，所以没有症状，但要往
  // 里放浮动控件时先改那里。
  .content {
    position: relative;
    overflow: clip;
    margin-top: 24px;
  }
}
</style>
