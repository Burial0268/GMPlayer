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
      <n-tag
        v-if="musicDetail.fee === 1 || musicDetail.fee === 4"
        round
        size="small"
        :bordered="false"
      >
        {{ musicDetail.fee === 1 ? "VIP" : "EP" }}
      </n-tag>
      <n-tag v-if="musicDetail.pc" round size="small" :bordered="false">{{
        $t("general.name.cloud")
      }}</n-tag>
    </template>
    <template #actions>
      <n-button type="primary" strong secondary round @click="addSong(musicDetail)">
        <template #icon>
          <n-icon :component="PlayOne" />
        </template>
        {{ $t("general.name.play") }}
      </n-button>
      <!-- On a phone only play keeps its name, so they stay on one row. -->
      <n-button
        v-for="action in actions"
        :key="action.label"
        :class="{ 'icon-action': phone }"
        strong
        secondary
        :round="!phone"
        :circle="phone"
        :aria-label="action.label"
        @click="action.run"
      >
        <template #icon>
          <n-icon :component="action.icon" />
        </template>
        <template v-if="!phone" #default>{{ action.label }}</template>
      </n-button>
    </template>
    <SongSections :related="related" />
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
  <DetailPageSkeleton v-else kind="song"><SongSections /></DetailPageSkeleton>
</template>

<script setup lang="ts">
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { getMusicDetail } from "@/api/song";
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
import { useI18n } from "vue-i18n";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import AllArtists from "@/components/DataList/AllArtists.vue";
import { useLazyModal } from "@/composables/useLazyModal";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { downloadAvailable } from "@/utils/library/download";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";
import SongSections from "./SongSections.vue";
import { useSongRelated } from "./useSongRelated";

type RouteQueryId = string | string[] | null | undefined;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const music = musicStore();
const phone = useMediaQuery(MOBILE_SHELL_MEDIA_QUERY);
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

// 歌曲数据
const musicId = ref<RouteQueryId>(route.query.id);
const musicDetail = ref<any | null>(null);
const loadingState = ref(true);
let requestSerial = 0;

const normalizeMusicId = (id: RouteQueryId) => (Array.isArray(id) ? id[0] : id);
const normalizeMusicNumberId = (id: RouteQueryId) => {
  const normalizedId = normalizeMusicId(id);
  if (!normalizedId) return null;
  const numberId = Number(normalizedId);
  return Number.isFinite(numberId) ? numberId : null;
};

// 相似歌曲、百科、歌单、评论：各自加载，不等歌曲详情
const related = useSongRelated(
  computed(() => normalizeMusicNumberId(musicId.value)),
  musicDetail,
);

const songAlias = computed(() => musicDetail.value?.alia?.[0] ?? "");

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

const openAddToPlaylist = () => {
  void withAddPlaylist((modal) => modal.openAddToPlaylist(normalizeMusicNumberId(musicId.value)));
};

// 原始详情就带 DownloadSong 要的 id / fee / pc，其余它自己再取。
const openDownload = () => {
  void withDownloadSong((modal) => modal.openDownloadModal(musicDetail.value));
};

const actions = computed(() => [
  { label: t("general.name.add"), icon: ListAdd, run: openAddToPlaylist },
  ...(canDownload ? [{ label: t("menu.download"), icon: DownloadFour, run: openDownload }] : []),
  {
    label: t("general.name.comment"),
    icon: Comments,
    run: () => router.push(`/comment?id=${musicDetail.value.id}&page=1`),
  },
  ...(musicDetail.value?.mv
    ? [{ label: "MV", icon: Youtube, run: () => router.push(`/video?id=${musicDetail.value.mv}`) }]
    : []),
]);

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
