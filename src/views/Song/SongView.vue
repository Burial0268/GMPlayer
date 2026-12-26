<template>
  <DetailPage
    v-if="musicDetail"
    :kind="$t('general.name.song')"
    :title="musicDetail.name"
    :cover="getCoverUrl(musicDetail.al?.picUrl, 512)"
    :cover-preview="getCoverUrl(musicDetail.al?.picUrl, 1024)"
    :description="songAlias"
    :description-title="musicDetail.name"
  >
    <template v-if="musicDetail.ar" #creator>
      <AllArtists :artists-data="musicDetail.ar" :is-dark="false" />
    </template>
    <template #stats>
      <DetailStat
        v-if="musicDetail.al"
        :icon="RecordDisc"
        @click="router.push(`/album?id=${musicDetail.al.id}`)"
      >
        {{ musicDetail.al.name }}
      </DetailStat>
      <DetailStat v-if="musicDetail.publishTime" :icon="Time">
        {{ getLongTime(musicDetail.publishTime) }}
      </DetailStat>
    </template>
    <template v-if="hasSongTags" #tags>
      <n-tag v-if="musicDetail.fee === 1 || musicDetail.fee === 4" round :bordered="false">
        {{ musicDetail.fee === 1 ? "VIP" : "EP" }}
      </n-tag>
      <n-tag v-if="musicDetail.pc" round type="info" :bordered="false">
        {{ $t("general.name.cloud") }}
      </n-tag>
      <n-tag v-if="musicDetail.mv" round :bordered="false">MV</n-tag>
    </template>
    <template #actions>
      <n-button type="primary" strong secondary round @click="addSong(musicDetail)">
        <template #icon>
          <n-icon :component="PlayOne" />
        </template>
        {{ $t("general.name.play") }}
      </n-button>
      <n-button strong secondary round @click="openAddToPlaylist">
        <template #icon>
          <n-icon :component="ListAdd" />
        </template>
        {{ $t("general.name.add") }}
      </n-button>
      <n-button v-if="canDownload" strong secondary round @click="openDownload">
        <template #icon>
          <n-icon :component="DownloadFour" />
        </template>
        {{ $t("menu.download") }}
      </n-button>
      <n-button strong secondary round @click="router.push(`/comment?id=${musicDetail.id}&page=1`)">
        <template #icon>
          <n-icon :component="Comments" />
        </template>
        {{ $t("general.name.comment") }}
      </n-button>
      <n-button
        strong
        secondary
        round
        v-if="musicDetail.mv"
        @click="router.push(`/video?id=${musicDetail.mv}`)"
      >
        <template #icon>
          <n-icon :component="Youtube" />
        </template>
        MV
      </n-button>
    </template>
    <section v-content-intro class="comments detail-section" v-if="commentData[0]">
      <n-h6 class="section-title" prefix="bar">{{ $t("general.name.hotComments") }}</n-h6>
      <div class="content comment-stack">
        <Comment
          v-for="item in commentData"
          :key="item.commentId || item"
          :commentData="item"
          :resourceId="musicDetail.id"
        />
      </div>
    </section>
    <section v-content-intro class="simiPlayList detail-section" v-if="simiPlayList[0]">
      <n-h6 class="section-title" prefix="bar">{{ $t("other.containing") }}</n-h6>
      <CoverLists :listData="simiPlayList" />
    </section>
    <!-- 添加到歌单 -->
    <component :is="AddPlaylistComponent" v-if="AddPlaylistComponent" ref="addPlayListRef" />
    <component
      :is="DownloadSongComponent"
      v-if="canDownload && DownloadSongComponent"
      ref="downloadSongRef"
    />
  </DetailPage>
  <PageMissingState
    v-else-if="!musicId || !loadingState"
    :text="!musicId ? $t('general.name.noKeywords') : $t('general.message.acquisitionFailed')"
  />
  <DetailPageSkeleton v-else kind="song" />
</template>

<script setup lang="ts">
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { useLayerNavigation } from "@/utils/navigation";
import { getSimiPlayList, getMusicDetail } from "@/api/song";
import { getComment } from "@/api/comment";
import { useRoute, useRouter } from "vue-router";
import { musicStore } from "@/store";
import { getLongTime, getSongTime } from "@/utils/timeTools";
import {
  PlayOne,
  Comments,
  ListAdd,
  DownloadFour,
  Youtube,
  RecordDisc,
  Time,
} from "@icon-park/vue-next";
import { formatNumber } from "@/utils/timeTools";
import { useI18n } from "vue-i18n";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import { useContentIntro } from "@/composables/useContentIntro";
import AllArtists from "@/components/DataList/AllArtists.vue";
import CoverLists from "@/components/DataList/CoverLists.vue";
import { useLazyModal } from "@/composables/useLazyModal";
import { downloadAvailable } from "@/utils/library/download";
import Comment from "@/components/Comment/index.vue";
import getCoverUrl from "@/utils/ncm/getCoverUrl";

type RouteQueryId = string | string[] | null | undefined;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const navigation = useLayerNavigation();
const music = musicStore();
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
// Web 端没有落盘位置（DownloadSong 会直接报错），不如不显示按钮。
const canDownload = downloadAvailable();
const { applyContentPanelAccent } = useContentPanelAccent();
const { vContentIntro } = useContentIntro();

// 歌曲数据
const musicId = ref<RouteQueryId>(route.query.id);
const musicDetail = ref<any | null>(null);
const loadingState = ref(true);
let requestSerial = 0;

// 评论数据
const commentData = ref<any[]>([]);

// 相似数据
const simiPlayList = ref<any[]>([]);

const normalizeMusicId = (id: RouteQueryId) => (Array.isArray(id) ? id[0] : id);
const normalizeMusicNumberId = (id: RouteQueryId) => {
  const normalizedId = normalizeMusicId(id);
  if (!normalizedId) return null;
  const numberId = Number(normalizedId);
  return Number.isFinite(numberId) ? numberId : null;
};

const songAlias = computed(() => musicDetail.value?.alia?.[0] ?? "");

const hasSongTags = computed(
  () =>
    !!musicDetail.value &&
    (musicDetail.value.fee === 1 ||
      musicDetail.value.fee === 4 ||
      musicDetail.value.pc ||
      musicDetail.value.mv),
);

// 获取歌曲数据
const getMusicDetailData = (id: RouteQueryId) => {
  const serial = ++requestSerial;
  const normalizedId = normalizeMusicId(id);
  const normalizedNumberId = normalizeMusicNumberId(id);
  if (!normalizedId || normalizedNumberId === null) {
    loadingState.value = false;
    musicDetail.value = null;
    return;
  }

  loadingState.value = true;
  musicDetail.value = null;
  commentData.value = [];
  simiPlayList.value = [];

  getMusicDetail(normalizedId)
    .then((res) => {
      if (serial !== requestSerial) return;
      const song = res.songs?.[0];
      if (song) {
        musicDetail.value = song;
        applyContentPanelAccent(getCoverUrl(song.al?.picUrl, 256));
        const primaryArtistName = song.ar?.[0]?.name;
        $setSiteTitle(
          [song.name, primaryArtistName, t("general.name.song")].filter(Boolean).join(" - "),
        );
        loadingState.value = false;
        // 获取热门评论
        getCommentData(normalizedNumberId, serial);
        // 获取相似数据
        getSimiData(normalizedNumberId, serial);
        // 请求后回顶
        if (typeof $scrollToTop !== "undefined") $scrollToTop();
      } else {
        loadingState.value = false;
        $message.error(t("general.message.acquisitionFailed"));
      }
    })
    .catch((err) => {
      if (serial !== requestSerial) return;
      loadingState.value = false;
      console.error(t("general.message.acquisitionFailed"), err);
      $message.error(t("general.message.acquisitionFailed"));
    });
};

// 获取评论数据
const getCommentData = (id: number, serial: number) => {
  getComment(id)
    .then((res) => {
      if (serial !== requestSerial) return;
      commentData.value = res.total > 0 ? (res.hotComments ?? []) : [];
    })
    .catch((err) => {
      if (serial !== requestSerial) return;
      console.error(t("general.message.acquisitionFailed"), err);
      $message.error(t("general.message.acquisitionFailed"));
    });
};

// 获取相似数据
const getSimiData = (id: number, serial: number) => {
  getSimiPlayList(id)
    .then((res) => {
      if (serial !== requestSerial) return;
      simiPlayList.value = (res.playlists ?? []).map((v) => ({
        id: v.id,
        cover: v.coverImgUrl,
        name: v.name,
        artist: v.creator,
        playCount: formatNumber(v.playCount),
      }));
    })
    .catch((err) => {
      if (serial !== requestSerial) return;
      console.error(t("general.message.acquisitionFailed"), err);
    });
};

const openAddToPlaylist = () => {
  void withAddPlaylist((modal) => modal.openAddToPlaylist(normalizeMusicNumberId(musicId.value)));
};

// 原始详情就带 DownloadSong 要的 id / fee / pc，其余它自己再取。
const openDownload = () => {
  void withDownloadSong((modal) => modal.openDownloadModal(musicDetail.value));
};

// 添加歌曲并播放
const addSong = (data) => {
  const song = {
    album: data.al,
    artist: data.ar,
    fee: data.fee,
    id: data.id,
    name: data.name,
    pc: data.pc,
    mv: data.mv ? data.mv : null,
    alia: data.alia,
    time: getSongTime(data.dt),
  };
  music.setPersonalFmMode(false);
  music.addSongToPlaylists(song);
};

onMounted(() => {
  getMusicDetailData(musicId.value);
});

// 监听当前页面的路由参数变化（scoped route 避免唤醒后台缓存的歌曲页）
watch(
  () => route.query.id,
  (nextId) => {
    if (route.name === "song" && nextId !== musicId.value) {
      musicId.value = nextId;
      getMusicDetailData(musicId.value);
    }
  },
);
</script>

<style lang="scss" scoped>
.detail-section {
  min-width: 0;

  .section-title {
    margin: 0 0 12px;
    font-size: 16px;
    font-weight: 700;
  }
}
</style>
