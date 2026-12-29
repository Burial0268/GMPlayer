<template>
  <div class="video">
    <section class="mainVideo">
      <video ref="videoRef" class="plyr" />
      <div class="info" v-if="videoData">
        <span class="title">{{ videoData.name }}</span>
        <AllArtists :artistsData="videoData.artists" />
        <n-ellipsis
          v-if="videoData.desc"
          class="desc"
          expand-trigger="click"
          line-clamp="3"
          :tooltip="false"
        >
          <span class="long-text">{{ videoData.desc }}</span>
        </n-ellipsis>
        <div class="num">
          <span class="playCount">
            <n-icon :component="OndemandVideoRound" />
            {{ formatNumber(videoData.playCount) }}
          </span>
          <span class="shareCount">
            <n-icon :component="ShareRound" />
            {{ formatNumber(videoData.shareCount) }}
          </span>
          <span class="commentCount">
            <n-icon :component="MessageRound" />
            {{ formatNumber(videoData.commentCount) }}
          </span>
        </div>
      </div>
      <!-- 与评论页同一套：热门 / 全部 + 加载更多（useCommentThread）。 -->
      <div
        class="comment-section"
        v-if="thread.loading.value || thread.error.value || thread.total.value"
      >
        <n-tabs class="main-tab comment-tab" type="segment" v-model:value="thread.tab.value">
          <n-tab name="hot" :disabled="!thread.hot.value.length">
            {{ $t("general.name.hotComments") }}
          </n-tab>
          <n-tab name="all">
            {{ $t("general.name.allComments") }} · {{ formatNumber(thread.total.value) }}
          </n-tab>
        </n-tabs>
        <PageLoadState v-if="thread.error.value" error @retry="thread.refresh(true)" />
        <div v-else-if="thread.loading.value" class="comment-stack">
          <n-skeleton v-for="index in 4" :key="index" class="row-skeleton" />
        </div>
        <template v-else>
          <div class="content comment-stack">
            <Comment
              v-for="item in thread.visible.value"
              :key="item.commentId"
              :commentData="item"
              :resourceId="commentResourceId"
              resourceType="mv"
            />
          </div>
          <div v-if="thread.tab.value === 'all' && thread.hasMore.value" class="load-more">
            <n-button
              strong
              secondary
              round
              :loading="thread.loadingMore.value"
              @click="thread.loadMore"
            >
              {{ $t("general.name.loadMore") }}
            </n-button>
          </div>
        </template>
      </div>
    </section>
    <!-- 外层常驻：宽屏下它占着侧栏的宽度，晚到的列表不会挤动视频 -->
    <section class="simiPlayList">
      <template v-if="simiPlayList[0]">
        <n-h6 prefix="bar"> {{ $t("general.name.simiPlayList") }} </n-h6>
        <CoverLists :listData="simiPlayList" />
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from "vue-router";
import { musicStore, settingStore } from "@/store";
import { getVideoDetail, getVideoUrl } from "@/api/video";
import { getSearchData } from "@/api/search";
import { getSimiPlayList } from "@/api/song";
import { useCommentThread } from "@/composables/useCommentThread";
import { formatNumber } from "@/utils/timeTools";
import { OndemandVideoRound, ShareRound, MessageRound } from "@vicons/material";
import { useI18n } from "vue-i18n";
import CoverLists from "@/components/DataList/CoverLists.vue";
import AllArtists from "@/components/DataList/AllArtists.vue";
import Comment from "@/components/Comment/index.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import Plyr from "plyr";
import "plyr/dist/plyr.css";
import { lockLandscape, restoreDefaultOrientation } from "@/utils/tauri/platform/screenOrientation";
import { isTauri } from "@/utils/tauri";

const { t } = useI18n();
const route = useRoute();
const music = musicStore();
const setting = settingStore();

// 视频 id（读 scoped route，避免被后台 keep-alive 复用实例互相污染）
const videoId = ref(route.query.id);
let requestSerial = 0;
let isUnmounted = false;

// 相似歌单
const simiPlayList = ref([]);

// 播放器数据
const videoData = ref(null);
const videoRef = ref(null);
const player = ref(null);
const playerOptions = {
  settings: ["quality", "speed"],
  invertTime: false,
  autoplay: false,
  quality: {
    default: 1080,
    options: [1080, 720, 480, 240],
  },
  i18n:
    setting.language === "zh-CN"
      ? {
          play: "播放",
          pause: "暂停",
          speed: "速度",
          settings: "设置",
          normal: "正常",
          quality: "画质",
          pip: "画中画",
          enterFullscreen: "开启全屏",
          exitFullscreen: "退出全屏",
          mute: "音量",
          unmute: "静音",
        }
      : {},
  tooltips: {
    controls: true,
  },
};

// 评论数据
const commentResourceId = computed(() => {
  const id = Number(videoId.value);
  return Number.isFinite(id) && id > 0 ? id : null;
});
const thread = useCommentThread(commentResourceId, "mv");

// 相似接口只认歌曲 id，MV 详情里没有：按「MV 名 + 歌手」搜出原曲，
// 访谈、花絮这类没有原曲的，用同歌手的第一首。
// （/simi/mv 不管传什么 id 都返回同一份列表，不能用。）
const getSimiData = async (mv, serial) => {
  try {
    const artists = mv.artists ?? [];
    const keywords = [mv.name, ...artists.map((v) => v.name)].join(" ");
    const { result } = await getSearchData(keywords, 30, 0, 1, { hiddenBar: true });
    const songs = result?.songs ?? [];
    // 未知歌手的 id 都是 0，不能算同一个人
    const artistIds = artists.map((v) => v.id).filter(Boolean);
    const song =
      songs.find((v) => v.mv === mv.id) ??
      songs.find((v) => v.ar?.some((ar) => artistIds.includes(ar.id)));
    if (!song || isUnmounted || serial !== requestSerial) return;
    const res = await getSimiPlayList(song.id);
    if (isUnmounted || serial !== requestSerial) return;
    simiPlayList.value = (res.playlists ?? []).map((v) => ({
      id: v.id,
      cover: v.coverImgUrl,
      name: v.name,
      artist: v.creator,
      playCount: formatNumber(v.playCount),
    }));
  } catch (err) {
    // 失败只是少了侧栏推荐，不打扰用户
    console.error("[video] similar playlists failed", err);
  }
};

// 获取视频数据
const getVideoData = (id) => {
  const serial = ++requestSerial;
  simiPlayList.value = [];
  getVideoDetail(id)
    .then((res) => {
      if (isUnmounted || serial !== requestSerial) return;
      videoData.value = res.data;
      // 用户上传的视频可能没有 artists，标题里直接跳过这一段。
      $setSiteTitle(
        [res.data.name, res.data.artists?.[0]?.name, t("general.name.videos")]
          .filter(Boolean)
          .join(" - "),
      );
      // 请求后回顶
      if (typeof $scrollToTop !== "undefined") $scrollToTop();
      void getSimiData(res.data, serial);
      // 各清晰度分别解析：某一档取不到只少一个选项，不该让整个视频放不了。
      const requests = (res.data.brs ?? []).map((v) => getVideoUrl(id, v.br));
      return Promise.allSettled(requests).then((results) => {
        if (isUnmounted || serial !== requestSerial || !player.value) return;
        const sources = results
          .filter(
            (result): result is PromiseFulfilledResult<any> =>
              result.status === "fulfilled" && Boolean(result.value?.data?.url),
          )
          .map(({ value }) => ({
            src: value.data.url.replace(/^http:/, "https:"),
            type: "video/mp4",
            size: value.data.r,
          }));
        if (!sources.length) throw new Error("no playable video source");
        player.value.source = {
          type: "video",
          title: videoData.value.name,
          sources,
          poster: videoData.value.cover?.replace(/^http:/, "https:"),
        };
      });
    })
    .catch((err) => {
      if (isUnmounted || serial !== requestSerial) return;
      console.error(t("general.message.acquisitionFailed"), err);
      $message.error(t("general.message.acquisitionFailed"));
    });
};

const exitVideoFullscreen = () => {
  document.documentElement.classList.remove("video-fullscreen");
  window.AndroidFullscreen?.set(false);
  if (isTauri()) {
    restoreDefaultOrientation();
  }
};

onMounted(() => {
  // 首次打开时页面代码晚于路由层到达，收不到 onActivated
  music.setPlayBarState(false);
  // 初始化播放器
  player.value = new Plyr(videoRef.value, playerOptions);
  // 获取视频数据
  getVideoData(videoId.value);
  // 播放器事件
  player.value.on("playing", () => {
    // 隐藏控制条及暂停音乐
    music.setPlayBarState(false);
    music.setPlayState(false);
  });
  player.value.on("enterfullscreen", () => {
    document.documentElement.classList.add("video-fullscreen");
    window.AndroidFullscreen?.set(true);
    if (isTauri()) {
      lockLandscape();
    }
  });
  player.value.on("exitfullscreen", () => {
    exitVideoFullscreen();
  });
});

onActivated(() => {
  // keep-alive 复用时也需隐藏控制条
  music.setPlayBarState(false);
});

onDeactivated(() => {
  // keep-alive 缓存时恢复控制条，暂停视频并退出全屏
  music.setPlayBarState(true);
  if (player.value) {
    if (player.value.fullscreen?.active) player.value.fullscreen.exit();
    player.value.pause();
  }
  exitVideoFullscreen();
});

onBeforeUnmount(() => {
  isUnmounted = true;
  // 恢复控制条，销毁播放器
  music.setPlayBarState(true);
  if (player.value) {
    if (player.value.fullscreen?.active) player.value.fullscreen.exit();
    player.value.destroy();
    player.value = null;
  }
  // 恢复屏幕方向为应用默认（如果之前在视频全屏时锁定了 landscape）
  exitVideoFullscreen();
});

// 监听当前页面的路由参数变化（scoped route 避免唤醒后台缓存的视频页）
watch(
  () => route.query.id,
  (nextId) => {
    if (route.name === "video" && nextId !== videoId.value) {
      videoId.value = nextId;
      getVideoData(nextId);
    }
  },
);
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";
.video {
  --plyr-color-main: var(--main-color);
  --plyr-control-radius: 8px;

  display: flex;
  flex-direction: row;
  @media (max-width: 990px) {
    flex-direction: column;
  }
  .mainVideo {
    flex: 1;
    :deep(.plyr) {
      border-radius: var(--radius-md);
      overflow: hidden;
      // Fullscreen hides the system bars, leaving the cutout and the rounded corners to clear.
      &:fullscreen .plyr__controls,
      &.plyr--fullscreen-fallback .plyr__controls {
        padding-right: max(
          var(--plyr-control-spacing, 10px),
          var(--app-safe-area-right, 0px),
          var(--app-corner-inset-bottom-right, 0px)
        );
        padding-bottom: max(
          var(--plyr-control-spacing, 10px),
          var(--app-safe-area-bottom, 0px),
          var(--app-corner-inset-bottom-left, 0px),
          var(--app-corner-inset-bottom-right, 0px)
        );
        padding-left: max(
          var(--plyr-control-spacing, 10px),
          var(--app-safe-area-left, 0px),
          var(--app-corner-inset-bottom-left, 0px)
        );
      }
    }
    .info {
      margin-top: 20px;
      .title {
        font-size: detail-header.$title-plain;
        font-weight: 700;
        line-height: normal;
      }
      .artists {
        font-size: 16px;
        opacity: 0.8;
        margin-top: 2px;
      }
      .desc {
        margin-top: 8px;
      }
      .num {
        margin-top: 8px;
        display: flex;
        flex-direction: row;
        opacity: 0.8;
        span {
          display: flex;
          flex-direction: row;
          align-items: center;
          cursor: pointer;
          transition: all var(--duration-300) var(--ease-out);
          &::after {
            content: "·";
            margin: 0 6px;
          }
          &:nth-last-child(1) {
            &::after {
              display: none;
            }
          }
          @media (hover: hover) {
            &:hover {
              color: var(--main-color);
            }
          }
          .n-icon {
            margin-right: 6px;
          }
        }
        @media (max-width: 578px) {
          flex-direction: column;
          span {
            &::after {
              display: none;
            }
          }
        }
      }
    }
    .comment-section {
      margin-top: 28px;
      .comment-tab {
        max-width: 360px;
        margin-bottom: 16px;
      }
      .row-skeleton {
        height: 82px;
      }
      .load-more {
        display: flex;
        justify-content: center;
        margin-top: 20px;
      }
    }
  }
  .simiPlayList {
    width: 20vw;
    min-width: 200px;
    max-width: 300px;
    margin-left: 30px;
    @media (max-width: 990px) {
      max-width: 100%;
      width: 100%;
      margin-left: 0;
      margin-top: 40px;
    }
    .coverlists {
      :deep(.n-grid) {
        @media (min-width: 990px) {
          grid-template-columns: repeat(1, minmax(0px, 1fr)) !important;
        }
      }
    }
  }
}
</style>
