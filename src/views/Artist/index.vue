<template>
  <DetailPage
    v-if="artistId && artistData"
    :kind="$t('general.name.artists')"
    :title="artistData.name"
    :cover="getCoverUrl(safeArtistCover, 512)"
    :description="artistData.desc"
    :description-title="$t('general.name.artistDesc')"
  >
    <template #cover>
      <RouteCover
        :src="getCoverUrl(safeArtistCover, 512)"
        :preview-src="getCoverUrl(safeArtistCover, 1024)"
      />
    </template>
    <template v-if="artistData.occupation" #creator>{{ artistData.occupation }}</template>
    <template #stats>
      <DetailStat :icon="MusicNoteRound" @click="tabChange('songs')">
        {{ $t("general.name.songSize", { size: artistData.musicSize }) }}
      </DetailStat>
      <DetailStat :icon="AlbumRound" @click="tabChange('albums')">
        {{ $t("general.name.albumSize", { size: artistData.albumSize }) }}
      </DetailStat>
      <DetailStat :icon="VideocamRound" @click="tabChange('videos')">
        {{ $t("general.name.mvSize", { size: artistData.mvSize }) }}
      </DetailStat>
    </template>
    <template #actions="{ showDescription }">
      <n-button
        strong
        secondary
        round
        type="primary"
        :loading="artistSongsLoading"
        :disabled="!artistData.musicSize"
        @click="playArtistSongs"
      >
        <template #icon>
          <n-icon :component="PlayArrowRound" />
        </template>
        {{ $t("general.name.play") }}
      </n-button>
      <n-button
        v-if="user.userLogin"
        class="icon-action"
        strong
        secondary
        circle
        :aria-label="
          artistLikeBtn
            ? $t('menu.collection', { name: $t('general.name.artists') })
            : $t('menu.cancelCollection', { name: $t('general.name.artists') })
        "
        :type="artistLikeBtn ? 'default' : 'primary'"
        @click="toLikeArtist(artistData)"
      >
        <template #icon>
          <n-icon :component="artistLikeBtn ? PersonAddAlt1Round : PersonRemoveAlt1Round" />
        </template>
      </n-button>
      <n-button
        v-if="artistData.desc"
        class="icon-action"
        strong
        secondary
        circle
        :aria-label="$t('general.name.allDesc')"
        @click="showDescription"
      >
        <template #icon>
          <n-icon :component="MoreHorizRound" />
        </template>
      </n-button>
    </template>
    <n-tabs
      v-content-intro
      class="main-tab"
      type="line"
      @update:value="tabChange"
      v-model:value="tabValue"
    >
      <n-tab name="songs"> {{ $t("general.name.hotSong") }} </n-tab>
      <n-tab name="albums"> {{ $t("general.name.album") }} </n-tab>
      <n-tab name="videos"> MV </n-tab>
    </n-tabs>

    <div class="content">
      <router-view v-slot="{ Component }" :mvSize="artistData ? artistData.mvSize : null">
        <Transition :name="transitionName" mode="out-in">
          <keep-alive :max="3">
            <component :is="Component" />
          </keep-alive>
        </Transition>
      </router-view>
    </div>
  </DetailPage>
  <PageMissingState v-else-if="!artistId" />
  <PageLoadState v-else-if="loadFailed" error @retry="getArtistDetailData(artistId)" />
  <DetailPageSkeleton v-else kind="artist" />
</template>

<script setup lang="ts">
import { useRouter, useRoute } from "vue-router";
import { userStore } from "@/store";
import { getArtistDetail, getArtistSongs, likeArtist } from "@/api/artist";
import {
  MusicNoteRound,
  AlbumRound,
  VideocamRound,
  PersonAddAlt1Round,
  PersonRemoveAlt1Round,
  PlayArrowRound,
  MoreHorizRound,
} from "@vicons/material";
import { useI18n } from "vue-i18n";
import { useTabTransition } from "@/composables/useTabTransition";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import { transformSongData } from "@/utils/ncm/transformSongData";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import RouteCover from "@/components/Navigation/RouteCover.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { useLayerNavigation } from "@/utils/navigation";
import { useContentIntro } from "@/composables/useContentIntro";

const { t } = useI18n();
const router = useRouter();
const route = useRoute();
const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();
const user = userStore();
const { playAllSong } = usePlayAllSong();
const { applyContentPanelAccent } = useContentPanelAccent();
const { transitionName, updateDirection, syncIndex } = useTabTransition([
  "songs",
  "albums",
  "videos",
]);

interface ArtistDetailData {
  id: number;
  name: string;
  occupation: string | null;
  cover: string;
  desc: string;
  albumSize: number;
  musicSize: number;
  mvSize: number;
}

const artistId = ref(route.query.id);
const loadFailed = ref(false);
const artistData = ref<ArtistDetailData | null>(null);
const artistHotSongs = ref<any[]>([]);
const artistSongsLoading = ref(false);
const artistLikeBtn = ref(false);

const safeArtistCover = computed(() =>
  artistData.value?.cover
    ? artistData.value.cover.replace(/^http:/, "https:")
    : "/images/ico/user-filling.svg",
);

const tabValue = ref(route.path.split("/")[2]);
syncIndex(tabValue.value);

const getArtistDetailData = (id: string | number | string[]) => {
  if (!id) return;
  loadFailed.value = false;
  getArtistDetail(Number(id), { hiddenBar: true })
    .then((res) => {
      artistData.value = {
        id: res.data.artist.id,
        name: res.data.artist.name,
        occupation: res.data.identify ? res.data.identify.imageDesc : null,
        cover: res.data.artist.cover,
        desc: res.data.artist.briefDesc,
        albumSize: res.data.artist.albumSize,
        musicSize: res.data.artist.musicSize,
        mvSize: res.data.artist.mvSize,
      };
      artistHotSongs.value = [];
      applyContentPanelAccent(getCoverUrl(res.data.artist.cover, 256));
      if (
        router.currentRoute.value.path.startsWith("/artist/") &&
        String(router.currentRoute.value.query.id) === String(id)
      ) {
        $setSiteTitle(res.data.artist.name + " - " + t("general.name.artists"));
      }
    })
    .catch((err) => {
      loadFailed.value = true;
      console.warn("[artist] detail failed to load", err);
    });
};

const playArtistSongs = async () => {
  if (!artistId.value || artistSongsLoading.value) return;
  artistSongsLoading.value = true;
  try {
    if (!artistHotSongs.value.length) {
      const res = await getArtistSongs(Number(artistId.value));
      artistHotSongs.value = res.hotSongs?.length ? transformSongData(res.hotSongs) : [];
    }
    if (artistHotSongs.value.length) {
      playAllSong(artistHotSongs.value);
    } else {
      $message.warning(t("general.message.acquisitionFailed"));
    }
  } catch (err) {
    console.error(t("general.message.acquisitionFailed"), err);
    $message.error(t("general.message.acquisitionFailed"));
  } finally {
    artistSongsLoading.value = false;
  }
};

const tabChange = (value: any) => {
  updateDirection(value);
  navigation.replacePage({
    path: `/artist/${value}`,
    query: {
      id: artistId.value,
      page: 1,
    },
  });
};

const isLikeOrDislike = (id: string | string[]) => {
  return !user.getUserArtistIds.has(Number(id));
};

const toLikeArtist = (data: { id: number; name: any }) => {
  const type = isLikeOrDislike(data.id.toString()) ? 1 : 2;
  likeArtist(type, data.id).then((res) => {
    if (res.code === 200) {
      $message.success(
        `${data.name} ${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.success") })
            : t("menu.cancelCollection", { name: t("general.dialog.success") })
        }`,
      );
      user.setUserArtistLists(() => {
        artistLikeBtn.value = isLikeOrDislike(artistId.value);
      });
    } else {
      $message.error(
        `${data.name} ${
          type === 1
            ? t("menu.collection", { name: t("general.dialog.failed") })
            : t("menu.cancelCollection", { name: t("general.dialog.failed") })
        }`,
      );
    }
  });
};

onMounted(() => {
  getArtistDetailData(artistId.value);
  artistLikeBtn.value = isLikeOrDislike(artistId.value);
  if (user.userLogin && !user.getUserArtistLists.has && !user.getUserArtistLists.isLoading) {
    user.setUserArtistLists(() => {
      artistLikeBtn.value = isLikeOrDislike(artistId.value);
    });
  }
});

watch(
  () => route.path,
  (path) => {
    tabValue.value = path.split("/")[2];
    syncIndex(tabValue.value);
  },
);
</script>

<style lang="scss" scoped>
// `clip` 而不是 `hidden`：`hidden` 让它成为滚动容器，子页里的 sticky（DataLists 的定位
// 药丸）就钉在这个永不滚动的盒子上。完整理由见 `views/Local/index.vue` 的同名规则。
.content {
  position: relative;
  overflow: clip;
}
</style>
