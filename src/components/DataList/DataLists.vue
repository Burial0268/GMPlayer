<template>
  <Transition mode="out-in">
    <div class="datalists" id="datalists" ref="datalistsRootRef" v-if="listData[0]">
      <!--
        列头。默认关闭——14 个视图共用这个组件，只有详情页那种长列表需要它。
        列宽全部走 `--song-*` 变量，和行内部用的是同一组值，两边不会各自漂移。

        **没有 `#` 列标签**：首列渲染的是 `.pic` 专辑封面，`.num` 只在没有封面时
        才作为兜底出现。在一列封面上写「#」是错的。
      -->
      <div v-if="showHeader" class="song-list-head" aria-hidden="true">
        <div class="head-lead" />
        <div class="head-name">{{ $t("general.name.colTitle") }}</div>
        <div class="head-album" v-if="!hideAlbum">{{ $t("general.name.album") }}</div>
        <div class="head-action" />
        <div class="head-time">{{ $t("general.name.colDuration") }}</div>
      </div>
      <n-virtual-list
        v-if="useVirtualList"
        ref="virtualListRef"
        class="song-virtual-list"
        :items="virtualListItems"
        :item-size="virtualItemSize"
        :item-resizable="true"
        :style="virtualListStyle"
        key-field="key"
        :show-scrollbar="false"
        @scroll="onVirtualScroll"
      >
        <template #default="{ item: row }">
          <n-card
            :id="'song' + row.index"
            :data-navigation-identity="rowIdentity(row.item)"
            :class="getSongClass(row.item, row.index)"
            :content-style="songCardContentStyle"
            hoverable
            @dblclick="setting.listClickMode === 'dblclick' ? playSong(listData, row.item) : null"
            @click="checkCanClick(listData, row.item)"
            @contextmenu="openRightMenu($event, row.item)"
          >
            <n-avatar
              v-if="row.item.album?.picUrl || !row.item?.num"
              lazy
              class="pic"
              :src="coverUrl(row.item.album?.picUrl, 60)"
              fallback-src="/images/pic/default.png"
            />
            <div class="num" v-else-if="row.item?.num">
              <n-text :depth="2">{{ row.item?.num }}</n-text>
            </div>
            <div class="name">
              <div class="title">
                <n-text
                  v-button
                  role="link"
                  class="text-hidden"
                  depth="2"
                  @click.stop="jumpSong(row.item, $event)"
                >
                  {{ row.item?.name }}
                </n-text>
                <n-tag
                  v-if="row.item?.fee == 1 || row.item?.fee == 4"
                  class="vip"
                  round
                  :bordered="false"
                  size="small"
                >
                  {{ row.item?.fee == 1 ? "VIP" : "EP" }}
                </n-tag>
                <n-tag
                  v-if="row.item?.pc"
                  class="cloud"
                  round
                  type="info"
                  size="small"
                  :bordered="false"
                >
                  {{ $t("general.name.cloud") }}
                </n-tag>
                <n-tag
                  v-if="row.item?.mv"
                  class="mv"
                  round
                  type="warning"
                  size="small"
                  :bordered="false"
                  @click.stop="openFromRow(`/video?id=${row.item.mv}`, row.item, $event)"
                >
                  MV
                </n-tag>
              </div>
              <div class="meta">
                <AllArtists
                  v-if="row.item?.artist"
                  class="text-hidden"
                  :artistsData="row.item?.artist"
                />
                <n-text class="alia text-hidden" depth="3" v-if="row.item?.alia?.[0]">
                  {{ row.item.alia[0] }}
                </n-text>
              </div>
            </div>
            <div class="album" v-if="!hideAlbum && row.item?.album">
              <n-text
                v-button
                role="link"
                @click.stop="jumpLink(row.item, row.item.album.id, 10, $event)"
              >
                {{ row.item.album.name }}
              </n-text>
            </div>
            <div class="action">
              <n-icon
                v-button
                :aria-label="
                  $t(
                    music.getSongIsLike(row.item)
                      ? 'player.controls.unlike'
                      : 'player.controls.like',
                  )
                "
                class="like"
                size="20"
                @click.stop="
                  music.getSongIsLike(row.item)
                    ? music.changeLikeList(row.item, false)
                    : music.changeLikeList(row.item, true)
                "
              >
                <Like :theme="music.getSongIsLike(row.item) ? 'filled' : 'outline'" />
              </n-icon>
              <n-icon
                v-button
                :aria-label="$t('menu.download')"
                class="download"
                size="20"
                @click.stop="openDownloadModal(row.item)"
              >
                <DownloadFour theme="filled" />
              </n-icon>
              <n-icon
                v-button
                :aria-label="$t('player.controls.more')"
                class="more"
                size="20"
                :component="More"
                @click.stop="openDrawer(row.item)"
              />
            </div>
            <n-text class="time">{{ row.item.time }}</n-text>
          </n-card>
        </template>
      </n-virtual-list>
      <template v-else>
        <div ref="plainRootRef" class="song-plain-list">
          <div
            v-if="windowActive"
            class="page-window-spacer"
            :style="{ height: `${topSpacerPx}px` }"
            aria-hidden="true"
          />
          <n-card
            v-for="row in plainRows"
            :key="`${row.item?.id ?? 'song'}-${row.index}`"
            :id="'song' + row.index"
            :data-navigation-identity="rowIdentity(row.item)"
            :data-row-index="row.index"
            :class="getSongClass(row.item, row.index)"
            :content-style="songCardContentStyle"
            hoverable
            @dblclick="setting.listClickMode === 'dblclick' ? playSong(listData, row.item) : null"
            @click="checkCanClick(listData, row.item)"
            @contextmenu="openRightMenu($event, row.item)"
          >
            <n-avatar
              v-if="row.item.album?.picUrl || !row.item?.num"
              lazy
              class="pic"
              :src="coverUrl(row.item.album?.picUrl, 60)"
              fallback-src="/images/pic/default.png"
            />
            <div class="num" v-else-if="row.item?.num">
              <n-text :depth="2">{{ row.item?.num }}</n-text>
            </div>
            <div class="name">
              <div class="title">
                <n-text
                  v-button
                  role="link"
                  class="text-hidden"
                  depth="2"
                  @click.stop="jumpSong(row.item, $event)"
                >
                  {{ row.item?.name }}
                </n-text>
                <n-tag
                  v-if="row.item?.fee == 1 || row.item?.fee == 4"
                  class="vip"
                  round
                  :bordered="false"
                  size="small"
                >
                  {{ row.item?.fee == 1 ? "VIP" : "EP" }}
                </n-tag>
                <n-tag
                  v-if="row.item?.pc"
                  class="cloud"
                  round
                  type="info"
                  size="small"
                  :bordered="false"
                >
                  {{ $t("general.name.cloud") }}
                </n-tag>
                <n-tag
                  v-if="row.item?.mv"
                  class="mv"
                  round
                  type="warning"
                  size="small"
                  :bordered="false"
                  @click.stop="openFromRow(`/video?id=${row.item.mv}`, row.item, $event)"
                >
                  MV
                </n-tag>
              </div>
              <div class="meta">
                <AllArtists
                  v-if="row.item?.artist"
                  class="text-hidden"
                  :artistsData="row.item?.artist"
                />
                <n-text class="alia text-hidden" depth="3" v-if="row.item?.alia?.[0]">
                  {{ row.item.alia[0] }}
                </n-text>
              </div>
            </div>
            <div class="album" v-if="!hideAlbum && row.item?.album">
              <n-text
                v-button
                role="link"
                @click.stop="jumpLink(row.item, row.item.album.id, 10, $event)"
              >
                {{ row.item.album.name }}
              </n-text>
            </div>
            <div class="action">
              <n-icon
                v-button
                :aria-label="
                  $t(
                    music.getSongIsLike(row.item)
                      ? 'player.controls.unlike'
                      : 'player.controls.like',
                  )
                "
                class="like"
                size="20"
                @click.stop="
                  music.getSongIsLike(row.item)
                    ? music.changeLikeList(row.item, false)
                    : music.changeLikeList(row.item, true)
                "
              >
                <Like :theme="music.getSongIsLike(row.item) ? 'filled' : 'outline'" />
              </n-icon>
              <n-icon
                v-button
                :aria-label="$t('menu.download')"
                class="download"
                size="20"
                @click.stop="openDownloadModal(row.item)"
              >
                <DownloadFour theme="filled" />
              </n-icon>
              <n-icon
                v-button
                :aria-label="$t('player.controls.more')"
                class="more"
                size="20"
                :component="More"
                @click.stop="openDrawer(row.item)"
              />
            </div>
            <n-text class="time">{{ row.item.time }}</n-text>
          </n-card>
          <div
            v-if="windowActive"
            class="page-window-spacer"
            :style="{ height: `${bottomSpacerPx}px` }"
            aria-hidden="true"
          />
        </div>
      </template>
      <!-- Right-click, long press and the row's ⋯ share one menu: a dropdown at the pointer,
           or a tray for touch and ⋯ (`rightMenuSheet`), with the same options either way. -->
      <ActionMenu
        v-model:show="rightMenuShow"
        manual
        :sheet="rightMenuSheet"
        :menu-props="rightMenuProps"
        placement="bottom-start"
        size="large"
        :flip="true"
        :scrollable="true"
        :z-index="Z_CONTEXT_MENU"
        to="body"
        :x="rightMenuX"
        :y="rightMenuY"
        :options="rightMenuOptions"
        :on-clickoutside="onClickoutside"
        @select="closeRightMenu"
      >
        <template v-if="sheetSong" #header>
          <div class="sheet-song">
            <img class="sheet-cover" :src="coverUrl(sheetSong.album?.picUrl, 128)" alt="" />
            <div class="sheet-song-text">
              <div class="sheet-song-name text-hidden">{{ sheetSong.name }}</div>
              <div class="sheet-song-artists text-hidden">
                {{ (sheetSong.artist ?? []).map((artist) => artist?.name).join(" / ") }}
              </div>
            </div>
          </div>
        </template>
      </ActionMenu>
      <!-- 歌曲信息纠正 / 收藏到歌单 / 歌曲下载。
           三个都是点开之后才载入的（见 script 里的 `openLazyModal`）：在此之前
           `*Component` 是 null，这里连元素都不存在。 -->
      <component :is="CloudMatchComponent" v-if="CloudMatchComponent" ref="cloudMatchRef" />
      <component :is="AddPlaylistComponent" v-if="AddPlaylistComponent" ref="addPlayListRef" />
      <component :is="DownloadSongComponent" v-if="DownloadSongComponent" ref="downloadSongRef" />
      <!--
        定位到正在播放。和 App.vue 的 BackTop 同一列：BackTop 显示时叠在它上面，不显示时
        落进它的位置。同样 teleport 到 body（页面转场的 transform 会让 fixed 相对转场层
        定位），落点读同一组 :root 令牌。页面被 keep-alive 收起时 stopLocateTracking 会把它收掉。
      -->
      <Teleport to="body">
        <AnimatePresence :initial="false">
          <Motion
            v-if="showLocatePill && !pageHold"
            key="locate-pill"
            as="div"
            :class="['locate-pill', { 'with-player': hasPlayBar, stacked: backTopShown }]"
            :style="pillColors"
            :initial="pillHidden"
            :animate="pillShown"
            :exit="pillHidden"
            :transition="pillTransition()"
          >
            <HintTooltip placement="left" :label="$t('player.queue.locate')">
              <button
                type="button"
                :aria-label="$t('player.queue.locate')"
                :aria-busy="locating"
                @click="locatePlaying"
              >
                <n-spin v-if="locating" :size="20" />
                <n-icon v-else :size="26" :component="Aiming" />
              </button>
            </HintTooltip>
          </Motion>
        </AnimatePresence>
      </Teleport>
    </div>
    <n-empty v-else-if="loading === false" class="empty" :description="emptyText || undefined" />
    <!-- Rows the shape of the real ones, so the list arrives without moving. -->
    <div v-else class="datalists list-skeleton" aria-busy="true">
      <n-card
        v-for="n in SKELETON_ROWS"
        :key="n"
        :class="[
          'songs',
          n % 2 ? 'song-row-odd' : 'song-row-even',
          { 'song-row-first': n === 1, 'song-row-last': n === SKELETON_ROWS },
        ]"
        :content-style="songCardContentStyle"
      >
        <n-skeleton class="pic" :sharp="false" />
        <div class="name">
          <n-skeleton text style="width: 40%" />
          <n-skeleton text style="width: 24%" />
        </div>
        <div class="album" v-if="!hideAlbum"><n-skeleton text style="width: 50%" /></div>
        <div class="action" />
        <div class="time"><n-skeleton text /></div>
      </n-card>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type { SongData } from "@/store/musicTypes";
import { Z_CONTEXT_MENU } from "@/utils/ui/layers";
import { vButton } from "@/utils/ui/buttonRole";
// `h` 显式引入而不靠 auto-import：unimport 只要在文件的**任意作用域**里看到一个同名
// 声明，就认定该名字已存在、整个模块都不再注入它。这里的 `h` 只在右键菜单的
// `renderIcon` 里用到，缺了它编译期无声无息，只有右键那一刻才 ReferenceError。
import { h } from "vue";
import {
  PlayOne,
  AddMusic,
  ListAdd,
  DownloadFour,
  Comments,
  Video,
  LinkTwo,
  Voice,
  RecordDisc,
  FileMusic,
  DeleteFour,
  Like,
  More,
  Search,
  Aiming,
} from "@icon-park/vue-next";
import { localLibraryStore, musicStore, settingStore, userStore } from "@/store";
import { localPlaylistAddTracks } from "@/utils/library/localLibrary";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { useRouter } from "vue-router";
import { setCloudDel } from "@/api/user";
import { NIcon, NVirtualList, useThemeVars } from "naive-ui";
import { stopActiveSound } from "@/utils/AudioContext";
import { useI18n } from "vue-i18n";
import AllArtists from "./AllArtists.vue";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import { Motion, AnimatePresence } from "motion-v";
import { miuixSpring, withReducedMotion } from "@/utils/motion/springs";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { useLayerNavigation } from "@/utils/navigation";
import { backTopShown } from "@/utils/ui/backTop";
import { whenIdle } from "@/utils/ui/whenIdle";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { locateRow, locateVirtualRow } from "@/utils/ui/locateRow";
import { pageHold } from "@/utils/navigation/pageChrome";
import { pageScrollerOf } from "@/utils/ui/pageScroller";
import { PageWindowLayout } from "@/utils/ui/pageWindowLayout";
import { useLazyModal } from "@/composables/useLazyModal";
import { revealInFileManager } from "@/utils/app/openLink";

const { t } = useI18n();
const router = useRouter();
const navigation = useLayerNavigation();
const music = musicStore();
const setting = settingStore();
const user = userStore();
const localLibrary = localLibraryStore();

// ── 三个动作弹窗，按需加载 ──────────────────────────────────
// 只在用户点某个菜单项后载入并挂载，避免把它们和附带的 naive-ui 表单组件拖进首屏。
const {
  component: AddPlaylistComponent,
  instance: addPlayListRef,
  open: withAddPlaylist,
} = useLazyModal<{ openAddToPlaylist: (id: any) => void }>(
  () => import("@/components/DataModal/AddPlaylist.vue"),
);
const {
  component: DownloadSongComponent,
  instance: downloadSongRef,
  open: withDownloadSong,
} = useLazyModal<{ openDownloadModal: (song: any) => void }>(
  () => import("@/components/DataModal/DownloadSong.vue"),
);
const {
  component: CloudMatchComponent,
  instance: cloudMatchRef,
  open: withCloudMatch,
} = useLazyModal<{ openCloudMatch: (song: any) => void }>(
  () => import("@/components/DataModal/CloudMatch.vue"),
);

const openAddToPlaylist = (id) => withAddPlaylist((modal) => modal.openAddToPlaylist(id));
const openDownloadModal = (song) => withDownloadSong((modal) => modal.openDownloadModal(song));
const openCloudMatch = (song) => withCloudMatch((modal) => modal.openCloudMatch(song));

const props = withDefaults(
  defineProps<{
    /** 列表数据 */
    listData?: SongData[];
    /**
     * 播放时真正入队的列表，默认等于 listData。
     *
     * 列表内搜索时 listData 是过滤后的候选集，直接拿它入队会把播放队列缩成搜索
     * 结果。传入完整列表，让「播放某一条」把整张列表入队、再定位到点中的这首。
     *
     * 也可以是返回（或 resolve 出）完整列表的函数，点播时才调用：给 listData 只是
     * 分页前缀、筛选又在服务端做的页面用，它们手上根本没有完整列表（本地「全部歌曲」）。
     * 函数失败或返回空则退回 listData，播放不因此中断。
     */
    queueData?: SongData[] | (() => SongData[] | Promise<SongData[]>) | null;
    /**
     * 「定位到正在播放」适配器，给只把已加载前缀交给 listData 的长流页面用——正在播放的
     * 曲目可能还在前缀之外，组件自己在 listData 里找不到。不传则在 listData 里按 id 找。
     *
     * - `resolveIndex(): number`：它在 listData 里的下标；确定在列表里但还没加载到时，
     *   返回任意 ≥ listData.length 的值；不在列表里为 -1。组件把它包进 computed，所以它
     *   读的状态要是响应式的，药丸显隐才跟得上。
     * - `ensureLoaded(): Promise<void>`：把那一行加载进 listData（或加载到尽头）。
     */
    locate?: {
      resolveIndex: () => number;
      ensureLoaded: (index: number) => Promise<void>;
    } | null;
    /** 专辑隐藏 */
    hideAlbum?: boolean;
    /** 加载状态（null=旧行为，false=加载完成可显示空状态） */
    loading?: boolean | null;
    /** 大列表虚拟滚动 */
    virtual?: boolean;
    virtualThreshold?: number;
    virtualItemSize?: number;
    virtualHeight?: string | number;
    virtualAutoHeight?: boolean;
    /** 距离底部多少像素算「到底」。虚拟滚动与页面窗口两种模式都有效。 */
    reachEndThreshold?: number;
    /**
     * 按**页面**滚动容器做窗口化，而不是自带一个滚动盒。
     *
     * `n-virtual-list` 自带滚动容器，于是详情页会出现两层滚动：头部信息永远滚不
     * 走，列表在一个 68vh 的框里自己动——这不是「一条长流」的观感。开启本模式后
     * 列表不再有自己的滚动条，而是相对祖先 `.n-scrollbar-container`（App 布局那
     * 一个）计算可视区间，只渲染窗口内的行，上下用等高占位撑开总高度。于是整页
     * 只有一个滚动条，头部随手势自然滚走。
     */
    pageWindow?: boolean;
    /** 窗口上下各多渲染几行，避免快速滚动时露白。 */
    overscan?: number;
    /** 是否显示列头（`# / 标题 / 专辑 / 时长`）。详情页用，列表页默认不要。 */
    showHeader?: boolean;
    /** 空状态文案。留空则用 naive-ui 的默认「无数据」。 */
    emptyText?: string;
    /**
     * 最终会有多少行（含尚未 hydrate 的）。长流页面把 manifest 长度传进来。
     *
     * 不传则退化为 `listData.length`——那样每加载一块总高就变一次，滚动条会抽搐。
     */
    totalRows?: number;
    /**
     * What the *list* allows, from `utils/library/playlistSource`.
     *
     * Drives which context-menu entries exist. Individual rows are still checked
     * on their own (`data.local`) — a mixed queue holds both kinds — but the list
     * has the final say on anything about membership, since only it knows whether
     * "remove" means anything here.
     */
    capabilities?: Record<string, any> | null;
  }>(),
  {
    listData: () => [],
    queueData: null,
    locate: null,
    hideAlbum: false,
    loading: null,
    virtual: false,
    virtualThreshold: 60,
    virtualItemSize: 94,
    virtualHeight: "min(70vh, 760px)",
    virtualAutoHeight: true,
    reachEndThreshold: 400,
    pageWindow: false,
    overscan: 8,
    showHeader: false,
    emptyText: "",
    totalRows: 0,
    capabilities: null,
  },
);

/**
 * `reach-end`：虚拟列表滚动到接近底部。
 *
 * 给长流页面（歌单/专辑）驱动增量 hydrate 用。非虚拟分支不会触发——那条分支没有
 * 自己的滚动容器，数据也已经全部渲染。监听方必须自己防重入：滚动事件在一次惯性
 * 滚动里会连续触发很多次，而这里刻意不做节流，因为「是否还有下一块」只有调用方
 * 知道。
 */
const emit = defineEmits<{
  "reach-end": [];
  "remove-track": [data: SongData];
}>();

const onVirtualScroll = (e) => {
  const el = e?.target;
  if (!el) return;
  const { scrollTop, scrollHeight, clientHeight } = el;
  if (scrollHeight - scrollTop - clientHeight <= props.reachEndThreshold) {
    emit("reach-end");
  }
};

const SKELETON_ROWS = 8;

const songCardContentStyle = {
  padding: "16px",
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
} as const;

const normalizeCssSize = (size) => (typeof size === "number" ? `${size}px` : size);

const useVirtualList = computed(
  () => props.virtual && !props.pageWindow && props.listData.length > props.virtualThreshold,
);

// ── 页面级窗口化 ────────────────────────────────────────────
//
// 只在 `pageWindow` 且量足够大时启用；否则照旧整列表渲染，行为与从前完全一致。
const usePageWindow = computed(
  () => props.pageWindow && props.listData.length > props.virtualThreshold,
);

const plainRootRef = ref(null);

/**
 * 探到滚动容器之前先渲染多少行。
 *
 * 只有一屏，按视口高度和标称行高估；估少了，`recomputeWindow` 会在绘制前补齐可见行。
 * Every row costs about 30 elements, and this batch is what a page visit waits for, so the
 * overscan rows come later (`addOverscan`).
 */
const firstScreenRows = () => {
  const size = props.virtualItemSize || 54;
  const viewport = typeof window === "undefined" ? 900 : window.innerHeight;
  return Math.ceil(viewport / size);
};

/** False from a list's first rows until the app is idle or the user scrolls. */
let overscanAdded = false;
const addOverscan = () => {
  if (overscanAdded) return;
  overscanAdded = true;
  recomputeWindow(true);
};

const rangeStart = ref(0);
/**
 * 初值是一屏，不是 0。
 *
 * `[0, 0)` 会让「还没挂上滚动容器」的那一帧切出空数组，于是只能退化成整列表渲染
 * ——而那正是下面 `scrollRootState` 要消掉的那次浪费。给它一屏，那一帧就已经是对的
 * 东西，`recomputeWindow` 接手后只是把它调准。
 */
const rangeEnd = ref(firstScreenRows());
/**
 * 页面滚动容器的探测状态。
 *
 * 三态而不是布尔，因为「还没找过」和「找过、确实没有」要走**完全不同**的退路，而
 * 旧的 `scrollRootReady = false` 把两者合成了一个——于是每次打开歌单页都要把整段
 * 种子前缀渲染一遍再扔掉：
 *
 * 1. `onMounted` 时 `listData` 还是空的，`usePageWindow`（要求长度过阈值）为假，
 *    所以 `attachScrollRoot` 根本没被排上，状态停在「没找过」。
 * 2. 种子落地 → listData 的 watch 是 pre-flush，它只 `nextTick(attachScrollRoot)`。
 * 3. **组件先重渲染**：此时 ready 仍是 false，`plainRows` 走整列表分支，879 行
 *    `n-card` 连着 avatar/tag/icon/AllArtists 全部挂载。
 * 4. 下一个 tick 才挂上容器，窗口收到约 30 行，**其余 850 行当场卸载**。
 *
 * keep-alive 返回时同样中一次：`detachScrollRoot` 把标志清掉，而它是 `plainRows`
 * 的依赖，所以恢复的那一帧也是整列表。
 *
 * `"missing"` 保留原来的兜底语义（祖先里真的没有 `.n-scrollbar-container`，例如换
 * 了布局或被挪进弹窗）：那时候整列表渲染确实比一行都不显示好得多。
 *
 * @type {import("vue").Ref<"pending" | "ready" | "missing">}
 */
const scrollRootState = ref("pending");

/**
 * 一共会有多少行——包括还没 hydrate 的。
 *
 * **这是滚动条不抽搐的关键。** 若按已加载行数算总高，每 hydrate 一块总高就长
 * 5400px，滚动条滑块当场缩一截；越往下滚越频繁，看起来就是抽搐。长流的行数是
 * manifest 一开始就知道的，所以从第一帧起就按最终高度撑开，之后永不变化。
 */
const totalRows = computed(() => Math.max(props.totalRows || 0, props.listData.length));

/**
 * 逐行实测行高的前缀和布局（Fenwick 树）。
 *
 * 歌曲行并非等高：标题和歌手最多折 2 行，别名再多 1 行，桌面/移动端内边距也不同。
 * 此前用单个平均 `rowSize` 乘以 `rangeStart` 算顶部占位，每当高行或矮行滑出窗口顶部，
 * 真实行高与平均估算的差值会直接把屏幕上所有可见行整体顶起/拉回，表现为滑动不跟手、
 * 向上回弹与滑动距离失真；且进页动画期间的 `transform: scale()` 会把 `getBoundingClientRect`
 * 测偏。逐行记录真实高度后，滑出顶部的行与顶部占位增量完全等高（0px 偏移），而向上滚入
 * 的未测行在绘制前同步补偿 `scrollTop`。
 */
const pageLayout = new PageWindowLayout(0, props.virtualItemSize || 54);
const layoutVersion = ref(0);
let lastMeasuredWidth = 0;
let defaultHeightSeeded = false;
let scaleRetryRaf = 0;
let scaleRetryLeft = 0;

let scrollRootEl = null;
let rafId = 0;
let reachEndFired = false;

const cancelScaleRetry = () => {
  if (scaleRetryRaf) {
    cancelAnimationFrame(scaleRetryRaf);
    scaleRetryRaf = 0;
  }
  scaleRetryLeft = 0;
};

const scheduleScaleRetry = () => {
  if (scaleRetryRaf || scaleRetryLeft <= 0) return;
  scaleRetryLeft -= 1;
  scaleRetryRaf = requestAnimationFrame(() => {
    scaleRetryRaf = 0;
    if (!windowActive.value) return;
    measureRenderedRows();
    recomputeWindow();
  });
};

const measureRenderedRows = () => {
  const root = plainRootRef.value;
  if (!root || root.offsetWidth === 0) return;
  const cards = root.querySelectorAll(".songs[data-row-index]");
  if (!cards.length) return;

  const firstCard = cards[0];
  const firstRect = firstCard.getBoundingClientRect();
  if (!(firstRect.height > 0)) return;
  // 路由进场动画期间页面带 `transform: scale()`，此时 rect 高度是缩放后的，不能写进布局表；
  // 挂一个有界 rAF 等缩放落定到 1:1 后立刻补测。
  const scaleY = firstCard.offsetHeight > 0 ? firstRect.height / firstCard.offsetHeight : 1;
  if (Math.abs(scaleY - 1) > 0.02) {
    if (scaleRetryLeft === 0) scaleRetryLeft = 45;
    scheduleScaleRetry();
    return;
  }
  cancelScaleRetry();

  lastMeasuredWidth = root.clientWidth;
  const marginBottom = parseFloat(getComputedStyle(firstCard).marginBottom) || 0;
  const scroller = scrollRootEl;
  const scrollerTop = scroller ? scroller.getBoundingClientRect().top : null;

  let changed = false;
  let scrollCompensation = 0;
  const sampledHeights: number[] = [];

  for (const card of cards) {
    const idx = Number((card as HTMLElement).dataset.rowIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= pageLayout.count) continue;
    const rect = card.getBoundingClientRect();
    const pitch = rect.height + marginBottom;
    if (!(pitch > 0)) continue;
    if (!defaultHeightSeeded) sampledHeights.push(pitch);
    const delta = pageLayout.setHeight(idx, pitch);
    if (delta !== 0) {
      changed = true;
      // 严格位于可视区上方的 overscan 行（向上滚动时新挂载）：高度变化会把下方可见行整体
      // 推偏 `delta`，同帧补偿 `scrollTop` 使屏幕内容纹丝不动。
      if (scrollerTop !== null && rect.bottom <= scrollerTop + 1) {
        scrollCompensation += delta;
      }
    }
  }

  // 首次在顶部完成 1:1 测量时，用首屏中位数校准未测行的默认高度（如移动端 58px 卡片），
  // 避免未滚到区域和滚动条总高长期偏离；滚动中绝不改默认高度。
  if (
    !defaultHeightSeeded &&
    sampledHeights.length > 0 &&
    rangeStart.value === 0 &&
    (!scroller || scroller.scrollTop <= 1)
  ) {
    sampledHeights.sort((a, b) => a - b);
    const median = sampledHeights[Math.floor(sampledHeights.length / 2)];
    pageLayout.setDefaultHeight(median);
    defaultHeightSeeded = true;
    changed = true;
  }

  if (changed) {
    layoutVersion.value += 1;
    if (scrollCompensation !== 0 && scroller) {
      scroller.scrollTop += scrollCompensation;
    }
  }
};

const recomputeWindow = (force = false) => {
  if (!usePageWindow.value) return;
  const root = plainRootRef.value;
  const scroller = scrollRootEl;
  if (!root || !scroller) return;

  const total = totalRows.value;
  const loaded = props.listData.length;
  if (pageLayout.count !== total) {
    pageLayout.resize(total);
    layoutVersion.value += 1;
  }

  // 列表在滚动内容里的偏移 = 两者 rect 之差 + 容器已滚动的距离。
  const listTop =
    root.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const viewTop = scroller.scrollTop - listTop;
  const viewBottom = viewTop + scroller.clientHeight;

  // `start` 必须落在**已加载区间内**。列表会突然变短——搜索过滤就是——而 `scrollTop`
  // 不会跟着变，于是旧的 start 远大于新长度，`slice(start, end)` 切出空数组：一行都
  // 不渲染。更糟的是顶部占位还会算成上万像素，把页面撑得又高又空，`scrollTop` 因此也
  // 不会被浏览器夹回来，自我修复的机会都没有。
  // 症状就是「搜索完全不工作」。
  const nextRange = pageLayout.computeRange(
    viewTop,
    viewBottom,
    loaded,
    overscanAdded ? props.overscan : 0,
    rangeStart.value,
    rangeEnd.value,
    force && overscanAdded,
  );
  if (nextRange.start !== rangeStart.value) rangeStart.value = nextRange.start;
  if (nextRange.end !== rangeEnd.value) rangeEnd.value = nextRange.end;

  // 逼近**已加载**的边缘就催下一块，而不是逼近整个列表的末尾——后者在长流里要
  // 滚很久才成立。`reachEndFired` 让它在一次接近里只喊一次，不然 rAF 每帧都喊。
  const distanceToLoadedEnd =
    listTop + pageLayout.offsetOf(loaded) - (scroller.scrollTop + scroller.clientHeight);
  if (distanceToLoadedEnd <= props.reachEndThreshold) {
    if (!reachEndFired && loaded < total) {
      reachEndFired = true;
      emit("reach-end");
    }
  } else {
    reachEndFired = false;
  }
};

const onPageScroll = () => {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    overscanAdded = true;
    recomputeWindow();
  });
};

const onViewportResize = () => {
  const width = plainRootRef.value?.clientWidth ?? 0;
  // 移动端滚动隐藏地址栏只改视口高度、不改列表宽度；只有宽度变化才重测折行行高。
  if (width > 0 && Math.abs(width - lastMeasuredWidth) > 1) {
    defaultHeightSeeded = false;
    pageLayout.reset(totalRows.value, props.virtualItemSize || 54);
    layoutVersion.value += 1;
    measureRenderedRows();
  }
  // 跨过移动端断点时滚动容器会换一个（手机横屏）。
  if (pageScrollerOf(plainRootRef.value) !== scrollRootEl) {
    detachScrollRoot();
    attachScrollRoot();
    return;
  }
  recomputeWindow(true);
};

const attachScrollRoot = () => {
  if (!usePageWindow.value || scrollRootEl) return;
  const root = plainRootRef.value;
  // 列表根节点还没渲染出来，什么都断言不了——留在 pending，下一次 listData 变化
  // 或 activated 会再来一次。把这里当成 "missing" 就等于自愿放弃窗口化。
  if (!root) return;
  const found = pageScrollerOf(root);
  if (!(found instanceof HTMLElement)) {
    // 只有**在文档里**问出来的「没有」才算没有。keep-alive 收起来的那份子树是脱离
    // 文档的，里面 `closest` 一定什么都找不到 —— 把那种情况 latch 成 "missing"，这个
    // 实例就此整列表渲染，窗口再也回不来。留在 pending，等它重新挂上再问一次。
    if (root.isConnected) scrollRootState.value = "missing";
    return;
  }
  scrollRootEl = found;
  scrollRootEl.addEventListener("scroll", onPageScroll, { passive: true });
  window.addEventListener("resize", onViewportResize, { passive: true });
  scrollRootState.value = "ready";
  measureRenderedRows();
  recomputeWindow(true);
};

const detachScrollRoot = () => {
  cancelScaleRetry();
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  scrollRootEl?.removeEventListener("scroll", onPageScroll);
  window.removeEventListener("resize", onViewportResize);
  scrollRootEl = null;
  // 回到「没找过」，不是「没有」：下次 activated 还要再探一次。区间刻意**不重置**，
  // 于是 keep-alive 恢复的那一帧渲染的还是离开时的那一窗，而不是整个列表。
  scrollRootState.value = "pending";
};

/**
 * 窗口化是否生效：开了开关、量够大，且不是「确实没有滚动容器」。
 *
 * 刻意包含 `pending`——那一帧按一屏渲染，上下占位块也照常撑开总高，所以总高从第一
 * 帧起就是最终值。只有 `missing` 才落回整列表。
 */
const windowActive = computed(() => usePageWindow.value && scrollRootState.value !== "missing");

const topSpacerPx = computed(() => {
  void layoutVersion.value;
  return windowActive.value ? Math.max(0, pageLayout.offsetOf(rangeStart.value)) : 0;
});
/** 尾部占位覆盖到**全部**行，含未 hydrate 的，所以总高从头到尾恒定。 */
const bottomSpacerPx = computed(() => {
  void layoutVersion.value;
  return windowActive.value
    ? Math.max(0, pageLayout.totalHeight() - pageLayout.offsetOf(rangeEnd.value))
    : 0;
});

const plainRows = computed(() => {
  if (!windowActive.value) return props.listData.map((item, index) => ({ item, index }));
  return props.listData
    .slice(rangeStart.value, rangeEnd.value)
    .map((item, i) => ({ item, index: rangeStart.value + i }));
});

watch(
  totalRows,
  (nextTotal) => {
    pageLayout.resize(nextTotal);
    layoutVersion.value += 1;
  },
  { immediate: true },
);

watch(
  [rangeStart, rangeEnd],
  () => {
    if (windowActive.value) measureRenderedRows();
  },
  { flush: "post" },
);

// 列表变了就重算窗口。这里盯的是**数组引用**而不是长度：搜索过滤每次都产生新数组，
// 而过滤前后长度完全可能相同（换个关键词命中数一样），只盯长度就不会重算，窗口会停
// 在上一份数据的区间上。
watch(
  () => props.listData,
  (next, prev) => {
    if (!usePageWindow.value) return;
    // 新的一块落地了，把 `reach-end` 的闩锁解开。
    //
    // 闩锁只在「滚离底部」的分支里复位，而装载一块之后用户往往还停在底部且**已经
    // 停止滚动**——没有新的 scroll 事件，`recomputeWindow` 里那次判断又被闩锁挡住，
    // 于是一次滚动手势只装载一块，列表看起来永远补不齐。
    // 这里清掉闩锁，让紧接着的重算能继续要下一块，直到滚不动或装满为止。
    reachEndFired = false;
    const isAppend =
      Boolean(prev?.length) &&
      next.length >= prev.length &&
      next[0]?.id === prev[0]?.id &&
      next[prev.length - 1]?.id === prev[prev.length - 1]?.id;
    if (isAppend) {
      pageLayout.resize(totalRows.value);
      layoutVersion.value += 1;
    } else {
      defaultHeightSeeded = false;
      pageLayout.reset(totalRows.value, props.virtualItemSize || 54);
      layoutVersion.value += 1;
    }
    // 从「一行都没有」到「有行了」= 一份新数据（进页面、换歌单、清空重载）。窗口
    // 回到顶部：不重置的话，探到滚动容器之前的那一帧会按**上一份**数据滚到的区间
    // 去切，占位块也跟着错开几百行的高度。
    if (!prev?.length && next?.length) {
      rangeStart.value = 0;
      rangeEnd.value = firstScreenRows();
      overscanAdded = false;
      whenIdle(addOverscan);
    }
    nextTick(() => {
      attachScrollRoot();
      measureRenderedRows();
      recomputeWindow(!isAppend);
    });
  },
);

/**
 * 列表根节点自己出现的那一刻，再探一次滚动容器。
 *
 * `.datalists` 不一定和数据同一帧出现：组件根是 `<Transition mode="out-in">`，列表
 * 从「空」变到「有行」时先要播完空状态（spinner / `n-empty`）的离场，那段时间渲染出
 * 来的是一个注释占位符，`.datalists` 根本不在 DOM 里。而上面三个探测点全都落在那段
 * 时间之内 —— `listData` 的 watch 排的是 `nextTick`，离场却有 200 ms —— 于是
 * `plainRootRef` 还是 null，`attachScrollRoot` 原地返回，**而且没有任何东西会再探一
 * 次**：`onMounted` 早跑过了，`onActivated` 要等下一次 keep-alive 恢复，而 `listData`
 * 的下一次变化本身就是靠 `reach-end` 驱动的，`reach-end` 又要先有滚动监听。
 *
 * 丢掉这一次探测的后果是列表永久停在首屏那一窗（约 30 行）：占位块照 `totalRows`
 * 把总高撑满，底下全是空白，怎么滚都不再补块。三条路都会踩到 —— 本地各页第一次进入
 * （DataLists 是带着空数组挂载的）、本地集合页在两张专辑之间切换、以及歌单页被清空
 * 重拉。挂在根节点出现的时刻是唯一不早不晚的时机。
 */
watch(
  plainRootRef,
  (root) => {
    if (!root) return;
    attachScrollRoot();
    measureRenderedRows();
    // 已经挂着监听时上一句会原地返回，而此刻的窗口还是列表被清空前那一份（例如过滤
    // 到无结果又清掉关键词），所以补一次重算：否则要等用户再滚一下才对得上。
    recomputeWindow(true);
  },
  { flush: "post" },
);

onMounted(() => {
  whenIdle(addOverscan);
  if (usePageWindow.value) nextTick(attachScrollRoot);
});
onActivated(() => {
  if (usePageWindow.value) nextTick(attachScrollRoot);
});
onDeactivated(detachScrollRoot);
onUnmounted(detachScrollRoot);

const virtualListItems = computed(() =>
  props.listData.map((item, index) => ({
    item,
    index,
    key: `${item?.id ?? "song"}-${index}`,
  })),
);

const virtualListStyle = computed(() => {
  const maxHeight = normalizeCssSize(props.virtualHeight);
  if (!props.virtualAutoHeight) return { height: maxHeight };
  return {
    height: `min(${maxHeight}, ${props.listData.length * props.virtualItemSize}px)`,
  };
});

const hasSongId = (id) => id !== null && id !== undefined;

/** 点中、还没切过去的那一行：先亮起来，切歌在它画出来之后才开始（见 `playSong`）。 */
const pendingSong = shallowRef(null);

const getSongClass = (item, index) => {
  const playId = (pendingSong.value ?? music.getPlaySongData)?.id;
  return [
    "songs",
    {
      play: hasSongId(playId) && hasSongId(item?.id) ? String(playId) === String(item.id) : false,
      "song-row-odd": index % 2 === 0,
      "song-row-even": index % 2 === 1,
      "song-row-first": index === 0,
      "song-row-last": index === props.listData.length - 1,
      "song-row-single": props.listData.length === 1,
    },
  ];
};

// ── 定位到正在播放 ──────────────────────────────────────────
//
// 正在播放的那行不在可视带里时，列表底部浮出一颗药丸，点一下把它滚到可视带正中。
// 滚动本身交给 `utils/ui/locateRow`：三种渲染模式都会在滚动途中挪行，目标得逐帧重量。
const virtualListRef = ref(null);
const datalistsRootRef = ref(null);
const showLocatePill = ref(false);
const locating = ref(false);
let locateListening = false;
let locateRaf = 0;
let locateHandle = null;

// 与 App.vue 的 BackTop 同一判据：有播放条时两颗钮一起抬高。
const hasPlayBar = computed(() => Boolean(music.getPlaylists[0] && music.showPlayBar));

// 配色取 BackTop 用的同一组 Naive 主题变量，两颗钮才是一对。
const themeVars = useThemeVars();
const pillColors = computed(() => ({
  "--locate-bg": themeVars.value.popoverColor,
  "--locate-icon": themeVars.value.textColor2,
  "--locate-icon-hover": themeVars.value.primaryColorHover,
}));

const pillHidden = { opacity: 0, y: 12 };
const pillShown = { opacity: 1, y: 0 };
const pillTransition = () => withReducedMotion(miuixSpring.standard);

const playingIndex = computed(() => {
  if (props.locate) return props.locate.resolveIndex();
  const id = music.getPlaySongData?.id;
  if (!hasSongId(id)) return -1;
  return props.listData.findIndex((item) => hasSongId(item?.id) && String(item.id) === String(id));
});

const rowElement = (index) => datalistsRootRef.value?.querySelector(`#song${index}`) ?? null;

const pageScroller = () => scrollRootEl ?? pageScrollerOf(datalistsRootRef.value);

// 自定义属性读回来是没求值的 `calc(...)`（未注册的属性只做变量替换），parseFloat 只得到
// NaN。交给探针元素的 height 求值，按原串缓存：底层变量一变，原串也跟着变。
const cssLengthCache = new Map();
const cssPx = (name) => {
  const root = datalistsRootRef.value;
  const raw = root ? getComputedStyle(root).getPropertyValue(name).trim() : "";
  if (!raw) return 0;
  if (!cssLengthCache.has(raw)) {
    const probe = document.createElement("div");
    probe.style.cssText = `position:absolute;visibility:hidden;height:${raw}`;
    root.appendChild(probe);
    cssLengthCache.set(raw, probe.getBoundingClientRect().height || 0);
    probe.remove();
  }
  return cssLengthCache.get(raw);
};

/**
 * 页面滚动视口上下被盖住的高度：上沿是 Nav（`--content-sticky-top`），再加列表前面钉着
 * 的工具栏——认 computed style 而不认类名，任何 sticky 的前序兄弟都算；下沿是 shell 的
 * `--content-sticky-bottom`。落点不让开工具栏，移动端那条整宽搜索框会把目标行整个盖住。
 */
const pageInsets = () => {
  let top = cssPx("--content-sticky-top");
  for (
    let el = datalistsRootRef.value?.previousElementSibling;
    el;
    el = el.previousElementSibling
  ) {
    const style = getComputedStyle(el);
    if (style.position !== "sticky") continue;
    top = Math.max(top, (parseFloat(style.top) || 0) + el.getBoundingClientRect().height);
  }
  return { top, bottom: cssPx("--content-sticky-bottom") };
};

/** 行的中线在可视带里才算看得见；虚拟模式下还要落在它自己的滚动框里。 */
const isRowInView = (index) => {
  const row = rowElement(index);
  const scroller = pageScroller();
  if (!row || !scroller) return false;
  const box = scroller.getBoundingClientRect();
  const inset = pageInsets();
  let top = box.top + inset.top;
  let bottom = box.bottom - inset.bottom;
  const inner = useVirtualList.value ? virtualListRef.value?.getScrollContainer?.() : null;
  if (inner) {
    const own = inner.getBoundingClientRect();
    top = Math.max(top, own.top);
    bottom = Math.min(bottom, own.bottom);
  }
  const rect = row.getBoundingClientRect();
  const middle = rect.top + rect.height / 2;
  return middle > top && middle < bottom;
};

const updateLocatePill = () => {
  const index = playingIndex.value;
  showLocatePill.value = locateListening && index >= 0 && (locating.value || !isRowInView(index));
};

const scheduleLocateUpdate = () => {
  if (locateRaf) return;
  locateRaf = requestAnimationFrame(() => {
    locateRaf = 0;
    updateLocatePill();
  });
};

/** 居中时让 vueuc 一跳就把目标行放到中间附近：按真实行距算出上半截放得下几行。 */
const virtualCenterLead = (inner) => {
  const card = inner.querySelector(".songs");
  if (!card) return 0;
  const pitch =
    card.getBoundingClientRect().height + (parseFloat(getComputedStyle(card).marginBottom) || 0);
  return pitch > 0 ? Math.max(0, Math.floor((inner.clientHeight - pitch) / 2 / pitch)) : 0;
};

/** 页面窗口里目标行还没渲染：按前缀和跳到它附近，剩下的由 locateRow 量着行校正。 */
const jumpWindowTo = (index, scroller) => {
  const root = plainRootRef.value;
  if (!root) return;
  const inset = pageInsets();
  const listTop =
    root.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const bandMiddle = (inset.top + scroller.clientHeight - inset.bottom) / 2;
  scroller.scrollTop =
    listTop + pageLayout.offsetOf(index) + pageLayout.heightOf(index) / 2 - bandMiddle;
};

// 程序化滚动后当场重切窗口（不等下一帧的 scroll 事件），量到的才是重切之后的位置。
const syncWindow = () => {
  recomputeWindow(true);
  return nextTick();
};

const locatePlaying = async () => {
  if (locating.value) return;
  locating.value = true;
  locateHandle?.cancel();
  try {
    await props.locate?.ensureLoaded(playingIndex.value);
    await nextTick();
    // 加载期间页面可能已经被切走（keep-alive 收起）。
    if (!locateListening) return;
    const index = playingIndex.value;
    const scroller = pageScroller();
    if (index < 0 || index >= props.listData.length || !scroller) return;
    const instant = prefersReducedMotion();
    if (useVirtualList.value) {
      const inner = virtualListRef.value?.getScrollContainer?.();
      if (!inner) return;
      locateHandle = locateVirtualRow(virtualListRef.value, index, {
        rowSelector: `#song${index}`,
        align: "center",
        lead: virtualCenterLead(inner),
        instant,
      });
      if (!(await locateHandle?.done)) return;
      // 内层对准了，外层页面可能还把列表框滚在视野外：最小滚动把那一行露出来。
      locateHandle = locateRow({
        scroller,
        findRow: () => rowElement(index),
        align: "nearest",
        insets: pageInsets,
        margin: 8,
        instant,
      });
    } else {
      if (windowActive.value) attachScrollRoot();
      locateHandle = locateRow({
        scroller,
        findRow: () => rowElement(index),
        align: "center",
        insets: pageInsets,
        materialize: windowActive.value ? () => jumpWindowTo(index, scroller) : undefined,
        sync: windowActive.value ? syncWindow : undefined,
        instant,
      });
    }
    await locateHandle.done;
  } finally {
    locating.value = false;
    scheduleLocateUpdate();
  }
};

// capture 阶段的 window 监听收得到任何元素的 scroll（scroll 不冒泡，但捕获照走）：页面
// 滚动容器和虚拟列表自己的 `.v-vl` 都在里面。
const startLocateTracking = () => {
  if (locateListening) return;
  locateListening = true;
  window.addEventListener("scroll", scheduleLocateUpdate, { capture: true, passive: true });
  window.addEventListener("resize", scheduleLocateUpdate, { passive: true });
  scheduleLocateUpdate();
};

const stopLocateTracking = () => {
  locateListening = false;
  window.removeEventListener("scroll", scheduleLocateUpdate, { capture: true });
  window.removeEventListener("resize", scheduleLocateUpdate);
  if (locateRaf) cancelAnimationFrame(locateRaf);
  locateRaf = 0;
  locateHandle?.cancel();
  showLocatePill.value = false;
};

watch([playingIndex, () => props.listData], scheduleLocateUpdate);

onMounted(startLocateTracking);
onActivated(startLocateTracking);
onDeactivated(stopLocateTracking);
onUnmounted(stopLocateTracking);

// 右键菜单数据
const rightMenuX = ref(0);
const rightMenuY = ref(0);
const rightMenuShow = ref(false);
const rightMenuOptions = ref(null);
// The look is ActionMenu's; the class lets the position settling below find this menu.
const rightMenuProps = () => ({ class: "data-list-context-dropdown" });

// Tray or dropdown for this opening; the song the tray's header shows.
const rightMenuSheet = ref(false);
const sheetSong = ref(null);
// 跳走时菜单跟着收起。
watch(
  () => router.currentRoute.value.fullPath,
  () => closeRightMenu(),
);

// 图标渲染
const renderIcon = (icon, filled = true) => {
  return () => {
    return h(
      NIcon,
      { depth: 2, style: { transform: "translateX(2px)" } },
      {
        default: () => h(icon, { theme: filled ? "filled" : "outline" }),
      },
    );
  };
};

const CONTEXT_MENU_MARGIN = 10;
// 第一次修正落地后基本就到位了，第三轮几乎从不改变结果，
// 而每一轮都是一次强制同步布局 + 一次下拉重渲染。
const CONTEXT_MENU_POSITION_MAX_ATTEMPTS = 2;
let contextMenuPositionToken = 0;
let contextMenuEl = null;

const clampContextMenuPoint = (x, y) => {
  return {
    // Keep the cursor anchor intact. NDropdown's follower uses the measured
    // menu rectangle to flip around the viewport; guessing a menu height here
    // makes a bottom-edge context menu jump hundreds of pixels away.
    x: Math.max(x, CONTEXT_MENU_MARGIN),
    y: Math.max(y, CONTEXT_MENU_MARGIN),
  };
};

const getContextMenuViewportOffset = (start, size, viewportSize) => {
  const maxStart = Math.max(CONTEXT_MENU_MARGIN, viewportSize - size - CONTEXT_MENU_MARGIN);
  const clampedStart = Math.min(Math.max(start, CONTEXT_MENU_MARGIN), maxStart);
  return clampedStart - start;
};

// 菜单节点在一次打开期间不会重建，缓存它避免每轮都重新 querySelector 整个文档。
const resolveContextMenuEl = () => {
  if (contextMenuEl?.isConnected) return contextMenuEl;
  const menu = document.querySelector(".data-list-context-dropdown.n-dropdown-menu");
  contextMenuEl = menu instanceof HTMLElement ? menu : null;
  return contextMenuEl;
};

const settleContextMenuPosition = (attempt = 0, token = contextMenuPositionToken) => {
  if (attempt >= CONTEXT_MENU_POSITION_MAX_ATTEMPTS || token !== contextMenuPositionToken) return;
  nextTick(() => {
    requestAnimationFrame(() => {
      if (token !== contextMenuPositionToken || !rightMenuShow.value) return;
      const menu = resolveContextMenuEl();
      if (!menu) return;

      const rect = menu.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const offsetX = getContextMenuViewportOffset(rect.left, rect.width, viewportWidth);
      const offsetY = getContextMenuViewportOffset(rect.top, rect.height, viewportHeight);
      if (!offsetX && !offsetY) return;

      rightMenuX.value += offsetX;
      rightMenuY.value += offsetY;
      settleContextMenuPosition(attempt + 1, token);
    });
  });
};

// 打开右键菜单：一级只保留动作分类，具体操作放入 children，避免云盘页面把菜单撑出视口。
// `asSheet`: the row's ⋯ button asks for the tray outright; a long press asks for it through
// the event (`isTouchContextMenu`), so a finger never gets the desktop dropdown.
const openRightMenu = (e, data, asSheet = false) => {
  e?.preventDefault();
  const sheet = asSheet || isTouchContextMenu(e);
  const positionToken = ++contextMenuPositionToken;
  contextMenuEl = null;
  rightMenuShow.value = false;
  nextTick().then(() => {
    if (positionToken !== contextMenuPositionToken) return;
    const isCloudRoute = router.currentRoute.value.name === "user-cloud";
    // An imported file has no Netease identity at all: its `id` is a negative
    // hash of its path. Every entry below that would send that id to an API
    // (comment, MV, download, "add to a playlist") must be hidden rather than
    // left to fail — a menu item that opens an empty page is worse than one that
    // is not there.
    const isLocal = Boolean(data?.local?.uri);
    const caps = props.capabilities;
    const allows = (key) => (caps ? Boolean(caps[key]) : !isLocal);
    const playbackChildren = [
      {
        key: "play",
        label: t("menu.play"),
        icon: renderIcon(PlayOne),
        props: { onClick: () => playSong(props.listData, data) },
      },
      {
        key: "nextPlay",
        label: t("menu.nextPlay"),
        icon: renderIcon(AddMusic),
        show: !(music.getPersonalFmMode || music.getPlaySongData?.id === data.id),
        props: { onClick: () => music.addSongToNext(data) },
      },
    ];
    const libraryChildren = [
      {
        key: "add",
        label: t("menu.add"),
        icon: renderIcon(ListAdd),
        show: Boolean(user.userLogin) && !isLocal && allows("addToNetease"),
        props: { onClick: () => openAddToPlaylist(data.id) },
      },
      {
        key: "download",
        label: t("menu.download"),
        icon: renderIcon(DownloadFour),
        show: !isLocal && allows("download"),
        props: { onClick: () => openDownloadModal(data) },
      },
      {
        key: "addLocal",
        label: t("local.addToLocalPlaylist"),
        icon: renderIcon(ListAdd),
        // A local track cannot go into a Netease playlist (its id exists only in
        // this process), so this is the only "add" it has. Rendered as a submenu
        // of the user's local playlists rather than a modal: there is nothing to
        // fetch, so a picker would be a dialog over data already in memory.
        show: isLocal && Boolean(localLibrary.playlists.length),
        children: localLibrary.playlists.map((playlist) => ({
          key: `addLocal-${playlist.id}`,
          label: playlist.name,
          props: { onClick: () => addToLocalPlaylist(playlist.id, data) },
        })),
      },
      {
        key: "removeLocal",
        label: t("local.removeFromPlaylist"),
        icon: renderIcon(DeleteFour),
        // Only a *user* local playlist has removable membership. An automatic
        // collection is derived from the files on disk, where "remove" could
        // only mean "delete the file" — not something a list row should do.
        show: isLocal && allows("remove") && allows("reorder"),
        props: { onClick: () => emit("remove-track", data) },
      },
      {
        key: "reveal",
        label: t("menu.revealInFolder"),
        icon: renderIcon(FileMusic, false),
        // A `content://` document has no path to reveal, and Android has no
        // file manager intent that is guaranteed to be there.
        show: isLocal && !String(data.local.uri).startsWith("content://"),
        props: { onClick: () => revealLocalFile(data) },
      },
    ];
    const discoverChildren = [
      {
        key: "songDetail",
        label: t("menu.songDetail"),
        icon: renderIcon(FileMusic, false),
        // Both kinds have a detail page; `jumpSong` picks which. Shown for local
        // rows above all — it is where their metadata and lyric import live.
        props: { onClick: () => jumpSong(data) },
      },
      {
        key: "comment",
        label: t("menu.comment"),
        icon: renderIcon(Comments, false),
        show: !isLocal && allows("comment"),
        props: { onClick: () => navigation.openPage(`/comment?id=${data.id}`) },
      },
      {
        key: "mv",
        label: t("menu.mv"),
        icon: renderIcon(Video, false),
        show: !isLocal && Boolean(data.mv && data.mv !== 0),
        props: { onClick: () => openFromRow(`/video?id=${data.mv}`, data) },
      },
      {
        key: "search",
        label: t("menu.search"),
        icon: renderIcon(Search, false),
        props: {
          onClick: () =>
            router.push({
              path: "/search/songs",
              query: { keywords: data.name, page: 1 },
            }),
        },
      },
    ];
    const cloudChildren = [
      {
        key: "match",
        label: t("menu.match"),
        icon: renderIcon(FileMusic),
        props: { onClick: () => openCloudMatch(data) },
      },
      {
        key: "delete",
        label: t("menu.delete"),
        icon: renderIcon(DeleteFour),
        props: { onClick: () => delCloudSong(data) },
      },
    ];
    // Where the row leads: each artist and the album. A local track's ids are placeholders
    // (0 / a negative hash) with no Netease page behind them, so those are left out.
    for (const artist of isLocal ? [] : (data.artist ?? [])) {
      if (!(Number(artist?.id) > 0)) continue;
      discoverChildren.push({
        key: `artist-${artist.id}`,
        label: artist.name,
        icon: renderIcon(Voice),
        props: { onClick: () => navigation.openPage(`/artist/songs?id=${artist.id}`) },
      });
    }
    if (!isLocal && Number(data.album?.id) > 0) {
      discoverChildren.push({
        key: "album",
        label: data.album.name,
        icon: renderIcon(RecordDisc),
        props: { onClick: () => jumpLink(data, data.album.id, 10) },
      });
    }
    const copyChildren = [
      {
        key: "copyId",
        label: t("menu.copy", { name: t("general.name.song"), other: "ID" }),
        icon: renderIcon(FileMusic, false),
        show: !isLocal,
        props: { onClick: () => copySongData(data.id, false) },
      },
      {
        key: "copy",
        label: t("menu.copy", {
          name: t("general.name.song"),
          other: t("general.name.link"),
        }),
        icon: renderIcon(LinkTwo),
        // A local track's "link" would be a music.163.com URL for a song id
        // that does not exist there.
        show: !isLocal,
        props: { onClick: () => copySongData(data.id) },
      },
      {
        key: "copyPath",
        label: t("menu.copyPath"),
        icon: renderIcon(LinkTwo),
        show: isLocal,
        props: { onClick: () => copyPlainText(data.local.uri) },
      },
    ];

    rightMenuOptions.value = [
      {
        key: "playback",
        label: t("menu.playback"),
        icon: renderIcon(PlayOne),
        children: playbackChildren,
      },
      {
        key: "libraryActions",
        label: t("menu.libraryActions"),
        icon: renderIcon(ListAdd),
        children: libraryChildren,
      },
      {
        key: "discoverActions",
        label: t("menu.discoverActions"),
        icon: renderIcon(Comments, false),
        children: discoverChildren,
      },
      ...(isCloudRoute
        ? [
            {
              key: "cloudActions",
              label: t("menu.cloudActions"),
              icon: renderIcon(FileMusic),
              children: cloudChildren,
            },
          ]
        : []),
      {
        key: "copyActions",
        label: t("menu.copyActions"),
        icon: renderIcon(LinkTwo),
        children: copyChildren,
      },
    ].filter((group) => group.children.some((child) => child.show !== false));

    rightMenuSheet.value = sheet;
    if (sheet) {
      sheetSong.value = data;
      rightMenuShow.value = true;
      return;
    }
    const point = clampContextMenuPoint(e.clientX, e.clientY);
    rightMenuX.value = point.x;
    rightMenuY.value = point.y;
    rightMenuShow.value = true;
    settleContextMenuPosition(0, positionToken);
  });
};

// 点击菜单外部
const onClickoutside = () => {
  closeRightMenu();
};

const closeRightMenu = () => {
  contextMenuPositionToken += 1;
  contextMenuEl = null;
  rightMenuShow.value = false;
};

// 复制歌曲链接或ID
const copySongData = (id, url = true) => {
  copyPlainText(url ? `https://music.163.com/#/song?id=${id}` : id);
};

// 复制任意文本（本地曲目复制的是路径，不是网易链接）
const copyPlainText = (text) => {
  if (navigator.clipboard) {
    try {
      navigator.clipboard.writeText(String(text));
      $message.success(t("general.message.copySuccess"));
    } catch (err) {
      console.error(t("general.message.copyFailure"), err);
      $message.error(t("general.message.copyFailure"));
    }
  } else {
    $message.error(t("general.message.notSupported"));
  }
};

/**
 * 把本地曲目加入某个本地歌单。
 *
 * 直接写 Rust（歌单的真源在那边），成功后刷新 store 里的缓存副本。不走
 * `playlistMutations` 的 patch-then-reconcile：那套是为网易的读写不一致准备的，
 * 本地写入是同步且权威的，套用只会引入本不存在的问题。
 */
const addToLocalPlaylist = async (playlistId, data) => {
  const key = data?.local?.uri;
  if (!key) return;
  try {
    const added = await localPlaylistAddTracks(playlistId, [key]);
    await localLibrary.refreshPlaylists();
    $message.success(t("local.added", { count: added }));
  } catch (err) {
    $message.error(String(err));
  }
};

/**
 * 在文件管理器中显示本地曲目。
 *
 * 走 opener 插件的 `revealItemInDir`，桌面独有；Android 的 SAF 文档没有可以交给
 * 文件管理器的路径，所以那条菜单项本身就不显示。
 */
const revealLocalFile = async (data) => {
  const path = data?.local?.uri;
  if (!path) return;
  try {
    await revealInFileManager(path);
  } catch (err) {
    console.error("reveal local file failed", err);
    $message.error(t("general.message.notSupported"));
  }
};

// 云盘歌曲删除
const delCloudSong = (data) => {
  $dialog.warning({
    title: t("general.dialog.delete"),
    content: t("menu.deleteQuestion", {
      name: data.name,
    }),
    positiveText: t("general.dialog.delete"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      setCloudDel(data.id).then((res) => {
        if (res.code === 200) {
          $message.success(t("general.message.deleteSuccess"));
          props.listData.forEach((v, i) => {
            if (v.id === data.id) props.listData.splice(i, 1);
          });
        } else {
          $message.error(t("general.message.deleteFailure"));
        }
      });
    },
  });
};

// 行尾的 ⋯（移动端）
const openDrawer = (data) => openRightMenu(null, data, true);

const resolveQueue = async (visible) => {
  try {
    const source = props.queueData;
    const queue = typeof source === "function" ? await source() : source;
    if (queue?.length) return queue;
  } catch (err) {
    console.warn("queue-data failed, queueing the visible rows", err);
  }
  return visible;
};

// 播放并添加
const playSong = async (data, song) => {
  if (pendingSong.value === song) return;
  // 等待期间可能已经离开这一页，按点下时的页面算。
  const page = router.currentRoute.value.name;
  pendingSong.value = song;
  try {
    // 切歌会同步重渲染列表和播放条，留在点击里就要等它全部跑完才画得出反馈。
    // 先等高亮渲染完再让：让位的兜底定时器在慢机器上会赶在绘制之前到点。
    await nextTick();
    await yieldToBrowser();
    if (pendingSong.value !== song) return;
    // 先取队列再动播放状态，免得 setPlayState 在旧队列上先起播。
    const queue = await resolveQueue(data);
    // 等的时候又点了另一首：以后点的为准。
    if (pendingSong.value !== song) return;
    if (music.getPersonalFmMode) {
      stopActiveSound();
      music.setPersonalFmMode(false);
    }
    music.setPlayState(true);
    // 入队的是完整队列而不是 data（可能是搜索过滤后的候选集），再由
    // addSongToPlaylists 定位到点中的这首，避免把播放队列缩成搜索结果。
    if (page !== "history") music.setPlaylists(queue);
    // 检查是否为云盘歌曲
    music.setPlayListMode(page === "user-cloud" ? "cloud" : "list");
    music.addSongToPlaylists(song);
  } finally {
    if (pendingSong.value === song) pendingSong.value = null;
  }
};

// 检查是否可执行双击
const checkCanClick = (listData, item) => {
  if (window.innerWidth <= 768 || setting.listClickMode === "click") {
    playSong(listData, item);
  }
};

const rowIdentity = (song) => `song:${song?.local?.uri ?? song?.id}`;

/** 页面从这一行展开，返回时也收回这一行。菜单里打开的没有事件，按标识找到那一行。 */
const openFromRow = (to, song, event = undefined) => {
  const identity = rowIdentity(song);
  const origin =
    event?.currentTarget?.closest("[data-navigation-identity]") ??
    datalistsRootRef.value?.querySelector(`[data-navigation-identity="${CSS.escape(identity)}"]`);
  navigation.openPage(to, { origin: origin ?? undefined, kind: "card", identity });
};

/**
 * 点歌名：网易曲目去网易详情页，本地文件去本地详情页。
 *
 * 分派在这里而不是在 `jumpLink` 里，因为本地那条路要的是**定位符**而不是 id ——
 * `local.uri` 才是本地曲目的身份，负数 id 只是它派生出来的一个显示用编号。
 */
const jumpSong = (song, event = undefined) => {
  const localUri = song?.local?.uri;
  if (localUri) {
    openFromRow({ path: "/local/song", query: { key: String(localUri) } }, song, event);
    return;
  }
  jumpLink(song, song?.id, 1, event);
};

// 跳转链接
const jumpLink = (song, id, type, event = undefined) => {
  // 本地曲目没有网易 id：歌曲 id 是路径哈希出来的负数，专辑 id 是 0。
  // 两个目标页面都会照常按 id 发请求，然后停在一个空页面上。
  const targetId = Number(id);
  if (!Number.isFinite(targetId) || targetId <= 0) return;
  switch (type) {
    case 1:
      openFromRow(`/song?id=${id}`, song, event);
      break;
    case 10:
      openFromRow(`/album?id=${id}`, song, event);
      break;
    default:
      break;
  }
};
</script>

<style lang="scss" scoped>
@use "@/style/material";
.v-enter-active,
.v-leave-active {
  transition: opacity var(--duration-200) var(--ease-in-out);
}

.v-enter-from,
.v-leave-to {
  opacity: 0;
}
.datalists {
  overflow-anchor: none;
  // 列头：列宽必须和 `.songs` 内部完全一致，所以两边都读同一组变量。
  // `.songs .n-card__content` 的左右内边距在详情页被改小，列头用
  // `--song-row-padding-x` 跟随，否则文字会整体偏出半个字。
  //
  // 刻意克制：行是带底色的圆角卡片（卡片列表），不是无边框表格。一条粗分隔线 +
  // 深色标签会把它拽向表格体裁，两边都不像。所以只留很淡的一条线和小字标签，
  // 作用是给「专辑 / 时长」两列一个名字，不是画表头。
  .song-list-head {
    display: flex;
    align-items: center;
    // 没有 border-bottom。一条通栏的分隔线是**表格**构件，而行是圆角卡片
    // （`.song-row-first` 有 `border-radius: <md> <md> 0 0`）：线的两端会直接越过
    // 那个圆角伸出去，接不上。这是体裁冲突最后残留的一块表格零件，去掉它，让列头
    // 退回成「卡片堆上方的一行说明文字」，靠留白和行自身的底色分隔。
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

    // 移动端整条不要。窄屏下行内的 `.album` / `.time` 都被隐藏了，列头只剩一个
    // 「标题」标签、一块 42px 的封面位空白和一块 76px 的操作位空白，加一条分隔线
    // ——信息量为零，只剩噪声。列头是给「有多列要区分」的宽屏用的。
    @media (max-width: 768px) {
      display: none;
    }
  }

  // 占位块高度会随窗口滑动而变。浏览器的 scroll anchoring 会试图「锚住」内容去
  // 补偿这种变化，而我们自己已经算好了偏移——两边同时纠正就是抖动。这里显式关掉，
  // 让窗口计算成为唯一的位置来源。
  .page-window-spacer {
    overflow-anchor: none;
    flex: none;
  }

  .song-plain-list {
    // 同理：列表整体也不参与锚定。
    overflow-anchor: none;
  }

  .song-virtual-list {
    width: 100%;
    overflow-x: clip;
    overscroll-behavior: contain;
    contain: layout paint style;

    :deep(.v-vl) {
      overflow-x: hidden !important;
      scrollbar-width: none;
    }

    :deep(.v-vl::-webkit-scrollbar) {
      width: 0;
      height: 0;
    }

    :deep(.v-vl-items) {
      min-width: 0;
    }
  }

  .songs {
    border-radius: var(--radius-md);
    margin-bottom: 12px;
    overflow: hidden;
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
    // &:active {
    //   transform: scale(0.99);
    // }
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
    @media (max-width: 768px) {
      .album,
      .time {
        display: none;
      }
    }
    .pic,
    .num {
      width: var(--song-lead-size, 50px);
      height: var(--song-lead-size, 50px);
      min-width: var(--song-lead-size, 50px);
      border-radius: var(--radius-sm);
      margin-right: var(--song-lead-gap, 16px);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 700;
    }
    .name {
      flex: var(--song-name-flex, 1);
      // flex item 默认 `min-width: auto`，即 min-content 宽度。标题一长，`.title`
      // 就撑宽 → `.name` 撑宽 → 把专辑/时长往右顶，于是**专辑列在不同行的 x 不一
      // 样**，跨行根本不对齐；`.text-hidden` 的省略号也因为祖先不肯收缩而永远不生
      // 效。整条 flex 链都要 `min-width: 0`，缺一环就白搭。
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding-right: 20px;
      .title {
        font-size: 16px;
        min-width: 0;
        display: flex;
        align-items: center;
        flex-direction: row;
        .n-text {
          -webkit-line-clamp: 2;
          line-clamp: 2;
          // `.text-hidden` sets `word-break: break-all` for single-line truncation; on 2-line
          // song titles that splits Latin words mid-word ("Remaster" / "ed"). Break at word
          // boundaries first and only fall back to mid-word on unbroken strings.
          word-break: normal;
          overflow-wrap: anywhere;
          // 500 not 700/600: the tone contrast (primary title vs secondary
          // artist/album) already carries the hierarchy, so the title only needs a
          // hair of extra weight. 700 → one solid block, 600 still a touch heavy.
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
        // Drop the artist line to the secondary tone. Title is primary + 600;
        // the tone contrast (not just weight) is what separates the two lines so
        // a row stops reading as one solid block.
        color: var(--text-secondary);
        // AllArtists renders each name as <n-text :depth="isDark?3:0"> — in LIGHT
        // mode depth 0 is primary tone, so the artist name matched the title and
        // the row read flat. Force the secondary tone regardless of appearance;
        // hover → main-color still wins (higher specificity in AllArtists).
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
          // &::before {
          //   content: "·";
          //   margin: 0 4px;
          // }
        }
      }
    }
    .album {
      flex: var(--song-album-flex, 1);
      min-width: 0;
      padding-right: 20px;
      .n-text {
        // Album is secondary metadata — same primary tone as the title made the
        // whole row read flat. Drop it a tone so the eye lands on the title first.
        color: var(--text-secondary);
        transition: color var(--duration-150) var(--ease-out);
        @media (hover: hover) {
          &:hover {
            color: var(--main-color);
          }
        }
      }
    }
    .action {
      width: var(--song-action-width, 80px);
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
    .time {
      width: var(--song-time-width, 40px);
      text-align: center;
    }
  }
}
.list-skeleton .songs {
  cursor: default;
  pointer-events: none;
}
.empty {
  margin: 40px 0;
}

// 外观照搬 Naive 的 BackTop（44px 整圆、popover 底色、无边框、同一组阴影），同列同大小。
// BackTop 显示（.stacked）时叠在它上面 12px，不显示时落进它的位置。落点令牌见 global.scss。
// transform 归 motion-v（y 滑入），这里只过渡颜色、阴影和 bottom，免得和弹簧抢同一个属性。
.locate-pill {
  --locate-size: 44px;
  --locate-gap: 12px;
  --locate-base: var(--app-back-top-bottom);
  --locate-offset: 0px;
  position: fixed;
  right: var(--app-back-top-right);
  bottom: calc(var(--locate-base) + var(--locate-offset));
  z-index: var(--z-page-float);
  width: var(--locate-size);
  height: var(--locate-size);
  border-radius: calc(var(--locate-size) / 2);
  // popoverColor is the glass now, and BackTop takes the blur too (global.scss).
  background-color: var(--locate-bg);
  @include material.glass-filter;
  box-shadow: 0 2px 8px 0 rgba(0, 0, 0, 0.12);
  color: var(--locate-icon);
  transition:
    color var(--duration-300) var(--ease-out),
    box-shadow var(--duration-300) var(--ease-out),
    right var(--duration-300) var(--ease-in-out),
    bottom var(--duration-300) var(--ease-out);

  button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  &.with-player {
    --locate-base: var(--app-back-top-bottom-with-player);
  }

  &.stacked {
    --locate-offset: calc(var(--locate-size) + var(--locate-gap));
  }

  .n-icon {
    color: var(--locate-icon);
    transition: color var(--duration-300) var(--ease-out);
  }

  &:active {
    box-shadow: 0 2px 12px 0 rgba(0, 0, 0, 0.18);

    .n-icon {
      color: var(--locate-icon-hover);
    }
  }

  @media (hover: hover) {
    &:hover {
      box-shadow: 0 2px 12px 0 rgba(0, 0, 0, 0.18);

      .n-icon {
        color: var(--locate-icon-hover);
      }
    }
  }
}
</style>
