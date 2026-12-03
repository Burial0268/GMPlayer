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
          @contextmenu="openRightMenu($event, item)"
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
              :src="getCoverUrl(item.cover, 300)"
              fallback-src="/images/pic/default.png"
            >
              <template #placeholder>
                <div class="cover-loading">
                  <n-spin size="small" />
                </div>
              </template>
            </n-image>
            <img
              class="shadow"
              aria-hidden="true"
              alt=""
              loading="lazy"
              decoding="async"
              :src="getCoverUrl(item.cover, 300)"
              @error="hideBrokenShadow"
            />
            <n-icon class="play" size="40">
              <PlayOne theme="filled" />
            </n-icon>
            <div class="description" v-if="listType != 'topList'">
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
            <span v-if="listType == 'playlist' && item.artist" class="by">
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
    <!-- 右键菜单 -->
    <ActionMenu
      v-model:show="rightMenuShow"
      manual
      :sheet="rightMenuSheet"
      style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
      placement="bottom-start"
      size="large"
      :x="rightMenuX"
      :y="rightMenuY"
      :options="rightMenuOptions"
      :on-clickoutside="onClickoutside"
      @select="rightMenuShow = false"
    >
      <template v-if="rightMenuItem" #header>
        <div class="sheet-song">
          <img class="sheet-cover" :src="getCoverUrl(rightMenuItem.cover, 128)" alt="" />
          <div class="sheet-song-text">
            <div class="sheet-song-name text-hidden">{{ rightMenuItem.name }}</div>
          </div>
        </div>
      </template>
    </ActionMenu>
    <!-- 更新歌单弹窗 -->
    <PlaylistUpdate ref="playlistUpdateRef" />
  </div>
</template>

<script setup lang="ts">
import type { PropType } from "vue";
import { NIcon } from "naive-ui";
import { PlayOne, Headset, LinkTwo, Like, Unlike, Editor, DeleteFour } from "@icon-park/vue-next";
import { useI18n } from "vue-i18n";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import { delPlayList, likePlaylist } from "@/api/playlist";
import { likeAlbum } from "@/api/album";
import { musicStore, userStore, settingStore } from "@/store";
import { useRouter } from "vue-router";
import AllArtists from "./AllArtists.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import PlaylistUpdate from "@/components/DataModal/PlaylistUpdate.vue";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { useLayerNavigation } from "@/utils/navigation";

// 悬停时的模糊光晕只是装饰层，用裸 <img> 而不是第二个 n-image：
// 同一 URL 走浏览器缓存，省下的是每格多一份 n-image 组件实例与 DOM。
const hideBrokenShadow = (e) => {
  if (e.target instanceof HTMLElement) e.target.style.display = "none";
};

const { t } = useI18n();
const router = useRouter();
const navigation = useLayerNavigation();
const music = musicStore();
const user = userStore();
const setting = settingStore();
const props = defineProps({
  // 列表数据
  listData: {
    type: Array as PropType<Record<string, any>[]>,
    default: [],
  },
  // 列表类型
  listType: {
    type: String,
    default: "playlist",
  },
  // 自定义列数
  columns: {
    type: String,
    default: "3 s:4 m:5 l:6",
  },
  // 折叠栅格
  gridCollapsed: {
    type: Boolean,
    default: false,
  },
  // 折叠后行数
  gridCollapsedRows: {
    type: Number,
    default: 2,
  },
  // 加载占位数量
  loadingNum: {
    type: Number,
    default: 30,
  },
  // 加载状态（null=旧行为，false=加载完成可显示空状态）
  loading: {
    type: Boolean,
    default: null,
  },
});
const playlistUpdateRef = ref(null);

// 图标渲染
const renderIcon = (icon) => {
  return () => {
    return h(
      NIcon,
      { style: { transform: "translateX(2px)" } },
      {
        default: () => icon,
      },
    );
  };
};

// 右键菜单数据
// The card under a mouse (or keyboard focus) scrolls its name; the rest keep an ellipsis.
// One marquee at a time, mounted on demand: this grid is not virtualised, and a ResizeObserver per
// card would cost every card for the one being looked at. Mouse and :focus-visible only: a tap
// also fires a hover and focuses the card, and mounting the marquee then changes the card's
// content mid-transition, which makes the route animation drop its source (observeSource) and
// the page appear with no motion.
const marqueeId = ref(null);
const rightMenuX = ref(0);
const rightMenuY = ref(0);
const rightMenuShow = ref(false);
// 移动端菜单是托盘，头部显示长按的那一项。
const rightMenuItem = ref(null);
// A long press gets the tray whatever the width (a touch tablet is wider than the mobile layout).
const rightMenuSheet = ref(false);
const rightMenuOptions = ref(null);

// 打开右键菜单
const openRightMenu = (e, data) => {
  e.preventDefault();
  rightMenuItem.value = data;
  rightMenuSheet.value = isTouchContextMenu(e);
  rightMenuShow.value = false;
  nextTick().then(() => {
    rightMenuOptions.value = [
      {
        key: "update",
        label: t("menu.update"),
        show: router.currentRoute.value.name === "user-playlists" ? true : false,
        props: {
          onClick: () => {
            playlistUpdateRef.value.openUpdateModal(data);
          },
        },
        icon: renderIcon(h(Editor)),
      },
      {
        key: "del",
        label: t("menu.del"),
        show: router.currentRoute.value.name === "user-playlists" ? true : false,
        props: {
          onClick: () => {
            toDelPlayList(data);
          },
        },
        icon: renderIcon(h(DeleteFour)),
      },
      {
        key: "likePlaylist",
        label: isLikeOrDislike(data.id)
          ? t("menu.collection", { name: t("general.name.playlist") })
          : t("menu.cancelCollection", { name: t("general.name.playlist") }),
        show:
          user.userLogin &&
          user.getUserPlayLists.has &&
          props.listType === "playlist" &&
          router.currentRoute.value.name !== "user-playlists"
            ? true
            : false,
        props: {
          onClick: () => {
            toChangeLike(data.id);
          },
        },
        icon: renderIcon(h(isLikeOrDislike(data.id) ? Like : Unlike)),
      },
      {
        key: "likeAlbum",
        label: isLikeOrDislike(data.id)
          ? t("menu.collection", { name: t("general.name.album") })
          : t("menu.cancelCollection", { name: t("general.name.album") }),
        show:
          user.userLogin && user.getUserAlbumLists.has && props.listType === "album" ? true : false,
        props: {
          onClick: () => {
            toChangeLike(data.id);
          },
        },
        icon: renderIcon(h(isLikeOrDislike(data.id) ? Like : Unlike)),
      },
      {
        key: "copy",
        label: t("menu.copy", {
          name:
            props.listType === "playlist" ? t("general.name.playlist") : t("general.name.album"),
          other: t("general.name.link"),
        }),
        props: {
          onClick: () => {
            if (navigator.clipboard) {
              try {
                navigator.clipboard.writeText(
                  `https://music.163.com/#/${
                    props.listType === "playlist" ? "playlist" : "album"
                  }?id=${data.id}`,
                );
                $message.success(t("general.message.copySuccess"));
              } catch (err) {
                console.error(t("general.message.copyFailure"), err);
                $message.error(t("general.message.copyFailure"));
              }
            } else {
              $message.error(t("general.message.notSupported"));
            }
          },
        },
        icon: renderIcon(h(LinkTwo)),
      },
    ];
    rightMenuShow.value = true;
    rightMenuX.value = e.clientX;
    rightMenuY.value = e.clientY;
  });
};

// 点击右键菜单外部
const onClickoutside = () => {
  rightMenuShow.value = false;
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

// 删除歌单
const toDelPlayList = (data) => {
  if (data.id === user.getUserPlayLists?.own[0].id) {
    $message.warning(t("menu.unableToDelete"));
    return false;
  }
  $dialog.warning({
    class: "s-dialog",
    title: t("general.dialog.delete"),
    content: t("menu.delQuestion", {
      name: data.name,
    }),
    positiveText: t("general.dialog.delete"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      delPlayList(data.id).then((res) => {
        if (res.code === 200) {
          $message.success(t("general.message.deleteSuccess"));
          user.setUserPlayLists();
        }
      });
    },
  });
};

// 判断收藏还是取消
const isLikeOrDislike = (id) => {
  const listType = props.listType;
  if (listType === "playlist") {
    return !user.getLikedPlayListIds.has(Number(id));
  }
  if (listType === "album") {
    return !user.getUserAlbumIds.has(Number(id));
  }
  return true;
};

// 收藏/取消收藏
const toChangeLike = async (id) => {
  const listType = props.listType;
  const type = isLikeOrDislike(id) ? 1 : 2;
  const likeFn = listType === "playlist" ? likePlaylist : likeAlbum;
  const likeMsg = listType === "playlist" ? t("general.name.playlist") : t("general.name.album");
  const isThereASpace = setting.language === "zh-CN" ? "" : " ";
  try {
    // 两个接口都是 (id, t)。这里原先写成 likeFn(type, id)，参数反了：
    // 请求发出去的是 id=1|2、t=歌单号，收藏/取消收藏从未真正生效过。
    const res = await likeFn(id, type);
    if (res.code === 200) {
      $message.success(
        `${likeMsg + isThereASpace}${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.success") })
            : t("menu.cancelCollection", { name: t("general.dialog.success") })
        }`,
      );
      if (listType === "playlist") {
        user.setUserPlayLists();
      } else {
        user.setUserAlbumLists();
      }
    } else {
      $message.error(
        `${likeMsg + isThereASpace}${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.failed") })
            : t("menu.cancelCollection", { name: t("general.dialog.failed") })
        }`,
      );
    }
  } catch (err) {
    $message.error(
      `${likeMsg + isThereASpace}${
        type === 1
          ? t("menu.collection", { name: t("general.dialog.failed") })
          : t("menu.cancelCollection", { name: t("general.dialog.failed") })
      }`,
    );
    console.error(
      `${likeMsg + isThereASpace}${
        type === 1
          ? t("menu.collection", { name: t("general.dialog.failed") })
          : t("menu.cancelCollection", { name: t("general.dialog.failed") })
      }`,
      err,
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
        background-color: rgb(0 0 0 / 0.06);
        -webkit-backdrop-filter: blur(10px);
        backdrop-filter: blur(10px);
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
        background-color: rgb(0 0 0 / 0.18);
        font-size: 12px;
        -webkit-backdrop-filter: blur(4px);
        backdrop-filter: blur(4px);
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
