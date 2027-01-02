<template>
  <div class="coverlists">
    <Transition mode="out-in">
      <n-grid
        x-gap="20"
        y-gap="26"
        responsive="screen"
        :cols="columns"
        :collapsed="gridCollapsed"
        :collapsed-rows="gridCollapsedRows"
        v-if="listData[0]"
        key="data"
      >
        <n-gi
          class="item"
          v-for="item in listData"
          :key="item.id"
          role="link"
          tabindex="0"
          :data-navigation-identity="`${listType}:${item.id}`"
          @click="toLink(item.id, $event)"
          @keydown.enter="toLink(item.id, $event)"
          @contextmenu="openMenu($event, item)"
          @pointerenter="$event.pointerType === 'mouse' && (marqueeId = item.id)"
          @pointerleave="marqueeId = null"
          @focusin="$event.target.matches(':focus-visible') && (marqueeId = item.id)"
          @focusout="marqueeId = null"
        >
          <div class="cover" data-navigation-cover>
            <n-image
              lazy
              :img-props="{ alt: '' }"
              class="coverImg"
              preview-disabled
              :src="cardCoverUrl(item.cover, 200)"
              fallback-src="/images/pic/default.png"
            >
              <template #placeholder>
                <div class="cover-loading">
                  <n-spin size="small">
                    <template #icon><span class="cover-spinner" /></template>
                  </n-spin>
                </div>
              </template>
            </n-image>
            <img
              class="shadow"
              aria-hidden="true"
              alt=""
              loading="lazy"
              decoding="async"
              :src="cardCoverUrl(item.cover, 200)"
              data-img-fallback="none"
              @error="hideBrokenShadow"
            />
            <n-icon class="play" size="40">
              <PlayOne theme="filled" />
            </n-icon>
            <div class="description" v-if="listType != 'topList' && !item.caption">
              <div class="num" v-if="listType == 'playlist'">
                <n-icon>
                  <Headset theme="filled" />
                </n-icon>
                <span class="des">{{ item.playCount }}</span>
              </div>
              <div class="num" v-else>
                <span class="des">{{ item.time }}</span>
              </div>
            </div>
          </div>
          <div class="title">
            <span class="name" data-navigation-title>
              <OverflowMarquee v-if="marqueeId === item.id" :pause="0.6">{{
                item.name
              }}</OverflowMarquee>
              <template v-else>{{ item.name }}</template>
            </span>
            <!-- A caption takes the place of the number on the cover, too. -->
            <span v-if="item.caption" class="by">{{ item.caption }}</span>
            <span v-else-if="listType == 'playlist' && item.artist" class="by">
              By {{ item.artist.nickname }}
            </span>
            <span v-else-if="listType == 'topList' && item.update" class="by">
              {{ item.update }}
            </span>
            <AllArtists v-else class="text-hidden" :artistsData="item.artist" />
          </div>
        </n-gi>
      </n-grid>
      <n-empty v-else-if="loading === false" key="empty" class="empty" />
      <n-grid
        v-else
        key="loading"
        class="loading"
        x-gap="20"
        y-gap="26"
        :cols="columns"
        responsive="screen"
        :collapsed="gridCollapsed"
        :collapsed-rows="gridCollapsedRows"
      >
        <n-gi class="item" v-for="n in loadingNum" :key="n">
          <n-skeleton class="pic" :sharp="false" />
          <n-skeleton text :repeat="1" />
          <n-skeleton text style="width: 60%" />
        </n-gi>
      </n-grid>
    </Transition>
    <CardMenu ref="menuRef" />
    <!-- 更新歌单弹窗 -->
    <component :is="PlaylistUpdate" v-if="PlaylistUpdate" ref="playlistUpdateRef" />
  </div>
</template>

<script setup lang="ts">
import { PlayOne, Headset } from "@icon-park/vue-next";
import { musicStore, userStore } from "@/store";
import { useLazyModal } from "@/composables/useLazyModal";
import { usePlaylistActions } from "@/composables/usePlaylistActions";
import { useRouter } from "vue-router";
import AllArtists from "./AllArtists.vue";
import CardMenu from "./CardMenu.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { cardCoverUrl } from "@/utils/ncm/coverUrl";
import { useLayerNavigation } from "@/utils/navigation";

// 悬停时的模糊光晕只是装饰层，用裸 <img> 而不是第二个 n-image：
// 同一 URL 走浏览器缓存，省下的是每格多一份 n-image 组件实例与 DOM。
const hideBrokenShadow = (e) => {
  if (e.target instanceof HTMLElement) e.target.style.display = "none";
};

const router = useRouter();
const navigation = useLayerNavigation();
const music = musicStore();
const user = userStore();
const { menuOptions } = usePlaylistActions();
const props = withDefaults(
  defineProps<{
    /** 列表数据 */
    listData?: Record<string, any>[];
    /** 列表类型 */
    listType?: string;
    /** 自定义列数 */
    columns?: string;
    /** 折叠栅格 */
    gridCollapsed?: boolean;
    /** 折叠后行数 */
    gridCollapsedRows?: number;
    /** 加载占位数量 */
    loadingNum?: number;
    /** 加载状态（null=旧行为，false=加载完成可显示空状态） */
    loading?: boolean | null;
  }>(),
  {
    listData: () => [],
    listType: "playlist",
    columns: "3 s:4 m:5 l:6",
    gridCollapsed: false,
    gridCollapsedRows: 2,
    loadingNum: 30,
    loading: null,
  },
);
const {
  component: PlaylistUpdate,
  instance: playlistUpdateRef,
  open: withPlaylistUpdate,
} = useLazyModal<{ openUpdateModal: (playlist: object) => void }>(
  () => import("@/components/DataModal/PlaylistUpdate.vue"),
);

// The card under a mouse (or keyboard focus) scrolls its name; the rest keep an ellipsis.
// One marquee at a time, mounted on demand: this grid is not virtualised, and a ResizeObserver per
// card would cost every card for the one being looked at. Mouse and :focus-visible only: a tap
// also fires a hover and focuses the card, and mounting the marquee then changes the card's
// content mid-transition, which makes the route animation drop its source (observeSource) and
// the page appear with no motion.
const marqueeId = ref(null);
const menuRef = ref<InstanceType<typeof CardMenu> | null>(null);

const openMenu = (event: MouseEvent, item) => {
  const own = router.currentRoute.value.name === "user-playlists";
  const { listType } = props;
  const canLike =
    user.userLogin &&
    (listType === "playlist"
      ? user.getUserPlayLists.has && !own
      : listType === "album" && user.getUserAlbumLists.has);
  void menuRef.value?.open(
    event,
    () =>
      menuOptions(listType, item, {
        onEdit: own
          ? () => void withPlaylistUpdate((modal) => modal.openUpdateModal(item))
          : undefined,
        canLike,
      }),
    item,
  );
};

// 链接跳转
const toLink = (id, origin) => {
  const source = { origin, kind: "cover" as const, identity: `${props.listType}:${id}` };
  if (props.listType === "playlist" || props.listType === "topList") {
    navigation.openPage(
      {
        path: "/playlist",
        query: {
          id,
          page: 1,
        },
      },
      source,
    );
  } else if (props.listType === "album") {
    navigation.openPage(
      {
        path: "/album",
        query: {
          id,
        },
      },
      source,
    );
  }
};

onMounted(() => {
  if (router.currentRoute.value.name === "user-playlists" && !music.catList.sub) {
    music.setCatList();
  }
  if (
    user.userLogin &&
    !user.getUserPlayLists.has &&
    !user.getUserPlayLists.isLoading &&
    props.listType === "playlist"
  ) {
    user.setUserPlayLists();
  }
  if (
    user.userLogin &&
    !user.getUserAlbumLists.has &&
    !user.getUserAlbumLists.isLoading &&
    props.listType === "album"
  ) {
    user.setUserAlbumLists();
  }
});
</script>

<style lang="scss" scoped>
.coverlists {
  .v-enter-active,
  .v-leave-active {
    transition: opacity var(--duration-200) var(--ease-in-out);
  }

  .v-enter-from,
  .v-leave-to {
    opacity: 0;
  }
  .item {
    width: 100%;
    height: 100%;
    .cover {
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      border-radius: var(--radius-md);
      cursor: pointer;
      transition:
        transform var(--duration-200) var(--ease-out),
        box-shadow var(--duration-200) var(--ease-out);
      .coverImg {
        border-radius: var(--radius-md);
        width: 100%;
        height: 100%;
        overflow: hidden;
        filter: brightness(1);
        transition: filter var(--duration-200) var(--ease-out);
        z-index: 1;
        :deep(img) {
          width: 100%;
          transition: transform var(--duration-300) var(--ease-out);
        }
        .cover-loading {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          aspect-ratio: 1;
          background-color: #0001;
          .n-spin-body {
            position: absolute;
            top: 0;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
          }
        }
      }
      .shadow {
        opacity: 0;
        position: absolute;
        top: 12px;
        height: 100%;
        width: 100%;
        filter: blur(20px) opacity(0.5);
        transform: scale(0.92, 0.96);
        z-index: 0;
        object-fit: cover;
        aspect-ratio: 1/1;
        transition: opacity var(--duration-200) var(--ease-out);
      }
      .play {
        opacity: 0;
        position: absolute;
        color: #fff;
        padding: 0.5vw;
        background-color: rgb(0 0 0 / var(--badge-tint, 0.06));
        -webkit-backdrop-filter: var(--badge-glass, blur(10px));
        backdrop-filter: var(--badge-glass, blur(10px));
        border-radius: 50%;
        transform: scale(0.8);
        transition:
          transform var(--duration-150) var(--ease-out),
          opacity var(--duration-150) var(--ease-out);
        z-index: 1;
      }
      .description {
        position: absolute;
        right: 0;
        bottom: 0;
        color: #fff;
        background-color: rgb(0 0 0 / var(--badge-tint, 0.18));
        font-size: 12px;
        -webkit-backdrop-filter: var(--badge-glass, blur(4px));
        backdrop-filter: var(--badge-glass, blur(4px));
        padding: 6px;
        border-top-left-radius: var(--radius-md);
        border-bottom-right-radius: var(--radius-md);
        transition:
          opacity var(--duration-150) var(--ease-in-out),
          transform var(--duration-150) var(--ease-in-out);
        z-index: 1;
        .num {
          display: flex;
          flex-direction: row;
          align-items: center;
          .n-icon {
            margin-right: 4px;
          }
          .des {
            line-height: normal;
          }
        }
      }
      @media (hover: hover) {
        &:hover {
          transform: translateY(-2px);
          box-shadow: var(--shadow-3);
          .coverImg {
            filter: brightness(0.72);
            :deep(img) {
              transform: scale(1.08);
            }
          }
          .play {
            transform: scale(1);
            opacity: 1;
          }
          .description {
            opacity: 0;
            transform: translateY(4px);
          }
          .shadow {
            opacity: 1;
          }
        }
      }
      &:active {
        transform: translateY(0) scale(0.98);
        transition:
          transform var(--duration-150) var(--ease-out),
          box-shadow var(--duration-150) var(--ease-out);
      }
    }
    .title {
      display: flex;
      flex-direction: column;
      margin-top: 12px;
      .name {
        // font-size: 2vh;
        display: block;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-size: 15px;
        transition: color var(--duration-150) var(--ease-out);
        cursor: pointer;
        @media (hover: hover) {
          &:hover {
            opacity: 1;
            color: var(--main-color);
          }
        }
      }
      .by {
        display: block;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-size: 12px;
        opacity: 0.6;
        transition: color var(--duration-150) var(--ease-out);
        cursor: pointer;
        @media (hover: hover) {
          &:hover {
            opacity: 1;
            color: var(--main-color);
          }
        }
      }
      .artists {
        font-size: 12px;
      }
    }
  }
  .loading {
    .pic {
      width: 100%;
      height: auto;
      aspect-ratio: 1;
      border-radius: var(--radius-md) !important;
      margin-bottom: 12px;
    }
  }
  .empty {
    margin: 40px 0;
  }
  @media (max-width: 450px) {
    :deep(.n-grid) {
      gap: 18px 10px !important;
    }
    .item {
      .cover .description {
        padding: 3px 6px;
        font-size: 11px;
      }
      .title {
        margin-top: 8px;
        .name {
          font-size: 13px;
        }
      }
    }
  }
}
</style>
