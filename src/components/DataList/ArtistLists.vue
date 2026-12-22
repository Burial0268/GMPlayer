<template>
  <div class="artistlists">
    <Transition mode="out-in">
      <n-grid
        x-gap="30"
        y-gap="34"
        cols="3 mb:4 s:5 l:6"
        responsive="screen"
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
          :data-navigation-identity="`artist:${item.id}`"
          @click="openArtist(item, $event)"
          @keydown.enter="openArtist(item, $event)"
          @contextmenu="openRightMenu($event, item)"
          @pointerenter="$event.pointerType === 'mouse' && (marqueeId = item.id)"
          @pointerleave="marqueeId = null"
          @focusin="$event.target.matches(':focus-visible') && (marqueeId = item.id)"
          @focusout="marqueeId = null"
        >
          <div class="cover" data-navigation-cover>
            <n-avatar
              lazy
              :intersection-observer-options="avatarIntersectionOptions"
              class="coverImg"
              object-fit="cover"
              :img-props="sharedImageProps"
              :src="item.cover.replace(/^http:/, 'https:') + '?param=200y200'"
              fallback-src="/images/ico/user-filling.svg"
            >
              <template #placeholder>
                <div class="cover-loading">
                  <n-spin size="small">
                    <template #icon><span class="cover-spinner" /></template>
                  </n-spin>
                </div>
              </template>
              <template #fallback>
                <img data-navigation-shared-image src="/images/ico/user-filling.svg" alt="" />
              </template>
            </n-avatar>
            <n-avatar
              lazy
              :intersection-observer-options="avatarIntersectionOptions"
              round
              class="shadow"
              :src="item.cover.replace(/^http:/, 'https:') + '?param=200y200'"
              fallback-src="/images/ico/user-filling.svg"
            />
            <n-icon size="40" :component="PeopleSearchOne" />
          </div>
          <n-text class="name" data-navigation-title>
            <OverflowMarquee v-if="marqueeId === item.id" :pause="0.6">{{
              item.name
            }}</OverflowMarquee>
            <template v-else>{{ item.name }}</template>
          </n-text>
          <n-text class="size" :depth="3" v-if="item.size">
            {{
              $t("general.name.songSize", {
                size: item.size,
              })
            }}
          </n-text>
        </n-gi>
      </n-grid>
      <n-empty v-else-if="loading === false" key="empty" class="empty" />
      <n-grid
        v-else
        key="loading"
        class="loading"
        x-gap="20"
        y-gap="26"
        cols="3 mb:4 s:5 l:6"
        responsive="screen"
        :collapsed="gridCollapsed"
        :collapsed-rows="gridCollapsedRows"
      >
        <n-gi class="item" v-for="n in loadingNum" :key="n">
          <n-skeleton class="pic" :sharp="false" />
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
  </div>
</template>

<script setup lang="ts">
import type { ImgHTMLAttributes } from "vue";
import { NIcon } from "naive-ui";
import { PeopleSearchOne, LinkTwo, Like, Unlike } from "@icon-park/vue-next";
import { likeArtist } from "@/api/artist";
import { useLayerNavigation } from "@/utils/navigation";
import { userStore, settingStore } from "@/store";
import { useI18n } from "vue-i18n";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { currentPageScroller } from "@/utils/ui/pageScroller";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";

const { t } = useI18n();
const user = userStore();
const setting = settingStore();
const navigation = useLayerNavigation();
// NAvatar's observer path enables its error fallback when lazy loading is used. Naive swaps a
// missing root for <html>, which the locked viewport (overflow: hidden) gives a 0×0 box, so no
// avatar ever loaded. Observe the content scroller instead, looked up as each avatar mounts
// (a getter: at setup the page may not be in the document yet).
const avatarIntersectionOptions = {
  get root() {
    return currentPageScroller();
  },
};
const openArtist = (item, origin) =>
  navigation.openPage(`/artist/songs?id=${item.id}&page=1`, {
    origin,
    kind: "cover",
    identity: `artist:${item.id}`,
  });
const props = withDefaults(
  defineProps<{
    /** 列表数据 */
    listData?: Record<string, any>[];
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
    gridCollapsed: false,
    gridCollapsedRows: 1,
    loadingNum: 6,
    loading: null,
  },
);

// 弹窗数据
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

// 打开右键菜单
const openRightMenu = (e, data) => {
  e.preventDefault();
  rightMenuItem.value = data;
  rightMenuSheet.value = isTouchContextMenu(e);
  rightMenuShow.value = false;
  nextTick().then(() => {
    rightMenuOptions.value = [
      {
        key: "like",
        label: isLikeOrDislike(data.id)
          ? t("menu.collection", { name: t("general.name.artists") })
          : t("menu.cancelCollection", { name: t("general.name.artists") }),
        show: user.userLogin && user.getUserArtistLists.has ? true : false,
        icon: renderIcon(h(isLikeOrDislike(data.id) ? Like : Unlike)),
        props: {
          onClick: () => {
            toLikeArtist(data);
          },
        },
      },
      {
        key: "copy",
        label: t("menu.copy", {
          name: t("general.name.artists"),
          other: t("general.name.link"),
        }),
        icon: renderIcon(h(LinkTwo)),
        props: {
          onClick: () => {
            if (navigator.clipboard) {
              try {
                navigator.clipboard.writeText(`https://music.163.com/#/artist?id=${data.id}`);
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

// 收藏/取消收藏歌手
const toLikeArtist = (data) => {
  const type = isLikeOrDislike(data.id) ? 1 : 2;
  const isThereASpace = setting.language === "zh-CN" ? "" : " ";
  likeArtist(type, data.id).then((res) => {
    if (res.code === 200) {
      $message.success(
        `${data.name + isThereASpace}${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.success") })
            : t("menu.cancelCollection", { name: t("general.dialog.success") })
        }`,
      );
      user.setUserArtistLists();
    } else {
      $message.error(
        `${data.name + isThereASpace}${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.failed") })
            : t("menu.cancelCollection", { name: t("general.dialog.failed") })
        }`,
      );
    }
  });
};

// 判断收藏还是取消
const isLikeOrDislike = (id) => {
  return !user.getUserArtistIds.has(Number(id));
};

onMounted(() => {
  if (user.userLogin && !user.getUserArtistLists.has && !user.getUserArtistLists.isLoading)
    user.setUserArtistLists();
});

// The route transition finds the avatar image by this attribute (naive types imgProps without data-*).
const sharedImageProps = { "data-navigation-shared-image": "" } as ImgHTMLAttributes;
</script>

<style lang="scss" scoped>
.artistlists {
  padding-top: 20px;
  .v-enter-active,
  .v-leave-active {
    transition: opacity var(--duration-300) var(--ease-out);
  }

  .v-enter-from,
  .v-leave-to {
    opacity: 0;
  }
  .item {
    text-align: center;
    cursor: pointer;
    .cover {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: transform var(--duration-200) var(--ease-out);
      // The circle is the frame: it clips the zoomed photo and carries the shadow, so a hovered
      // avatar never grows past its cell, which the page wrappers clip in the edge columns.
      .coverImg {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        background: transparent;
        box-shadow: var(--shadow-2);
        transition: box-shadow var(--duration-300) var(--ease-out);
        z-index: 1;
        :deep(img) {
          object-fit: cover;
          // Kept on the image as well: the route transition reads the shared image's own radius.
          border-radius: 50%;
          transition:
            transform var(--duration-300) var(--ease-out),
            filter var(--duration-300) var(--ease-out);
        }
        .cover-loading {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          aspect-ratio: 1;
          border-radius: 50%;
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
        filter: blur(16px) opacity(0.6);
        transform: scale(0.92, 0.96);
        z-index: 0;
        background-size: cover;
        aspect-ratio: 1/1;
        transition: opacity var(--duration-300) var(--ease-out);
      }
      .n-icon {
        opacity: 0;
        transform: scale(0.8);
        position: absolute;
        color: #fff;
        transition:
          opacity var(--duration-300) var(--ease-out),
          transform var(--duration-300) var(--ease-out);
        z-index: 1;
      }
      @media (hover: hover) {
        &:hover {
          transform: translateY(-2px);
          .n-icon {
            opacity: 1;
            transform: scale(1);
          }
          .coverImg {
            box-shadow: var(--shadow-3);
          }
          :deep(.coverImg img) {
            filter: brightness(0.72);
            transform: scale(1.08);
          }
          .shadow {
            opacity: 1;
          }
        }
      }
      &:active {
        transform: translateY(0) scale(0.98);
      }
    }
    .name {
      display: block;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      margin-top: 14px;
      font-size: 16px;
      transition: color var(--duration-300) var(--ease-out);
      cursor: pointer;
      // The marquee is a start-aligned flex row; a name that fits stays centred like the plain text.
      :deep(.overflow-marquee:not(.is-overflowing)) {
        justify-content: center;
      }
      @media (hover: hover) {
        &:hover {
          color: var(--main-color);
        }
      }
    }
    .size {
      display: block;
      margin-top: 2px;
      font-size: 12px;
      line-height: 1.3;
    }
  }
  .loading {
    .pic {
      width: 100%;
      height: auto;
      aspect-ratio: 1;
      border-radius: 50% !important;
      margin-bottom: 20px;
    }
  }
  .empty {
    margin: 40px 0;
  }
  @media (max-width: 480px) {
    :deep(.n-grid) {
      gap: 20px 14px !important;
    }
    .item {
      .name {
        margin-top: 8px;
        font-size: 14px;
      }
    }
  }
}
</style>
