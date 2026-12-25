<template>
  <DetailPage
    v-if="albumDetail"
    :kind="$t('general.name.album')"
    :title="albumDetail.name"
    :cover="getCoverUrl(albumDetail.picUrl, 512)"
    :cover-preview="getCoverUrl(albumDetail.picUrl, 1024)"
    :description="albumDetail.description || $t('other.noDesc')"
    :description-title="$t('general.name.desc', { name: $t('general.name.album') })"
    @cover-load="artworkLoaded($event, 'cover')"
  >
    <template #disc>
      <img
        src="/images/pic/album.png"
        :class="['album-disc', { revealed: discRevealed }]"
        :style="{
          '--disc-duration': `${layerMotion.decoration}s`,
          '--disc-ease': `cubic-bezier(${layerMotion.ease})`,
        }"
        width="64"
        height="316"
        alt=""
        aria-hidden="true"
        @load="artworkLoaded($event, 'disc')"
      />
    </template>
    <template #creator
      ><AllArtists :artists-data="[albumDetail.artist]" :is-dark="false"
    /></template>
    <template #stats>
      <DetailStat :icon="Time">{{ getLongTime(albumDetail.publishTime) }}</DetailStat>
      <DetailStat v-if="albumDetail.company" :icon="City">{{ albumDetail.company }}</DetailStat>
      <DetailStat v-if="albumData.length" :icon="MusicList">
        {{ $t("general.name.songSize", { size: albumData.length }) }}
      </DetailStat>
    </template>
    <template v-if="albumDetail.tags" #tags>
      <n-tag v-for="item in albumDetail.tags" :key="item" round :bordered="false">{{ item }}</n-tag>
    </template>
    <template #actions>
      <n-button strong secondary round type="primary" @click="playAllSong">
        <template #icon>
          <n-icon :component="MusicList" />
        </template>
        {{ $t("general.name.play") }}
      </n-button>
      <ActionMenu
        placement="right-start"
        trigger="click"
        :show-arrow="true"
        :options="dropdownOptions"
      >
        <template #header>
          <div class="sheet-song">
            <img class="sheet-cover" :src="getCoverUrl(albumDetail.picUrl, 128)" alt="" />
            <div class="sheet-song-text">
              <div class="sheet-song-name text-hidden">{{ albumDetail.name }}</div>
              <div class="sheet-song-artists text-hidden">{{ albumDetail.artist?.name }}</div>
            </div>
          </div>
        </template>
        <n-button
          class="icon-action"
          strong
          secondary
          circle
          :aria-label="$t('player.controls.more')"
        >
          <template #icon>
            <n-icon :component="More" />
          </template>
        </n-button>
      </ActionMenu>
    </template>
    <div v-content-intro class="tracks">
      <ListFilter v-model="searchKeyword" />
      <DataLists
        :listData="displayData"
        :queue-data="albumData"
        hideAlbum
        page-window
        :virtual-item-size="54"
        :virtual-threshold="40"
        show-header
        :loading="false"
      />
    </div>
  </DetailPage>
  <PageMissingState v-else-if="!albumId" />
  <PageLoadState v-else-if="loadFailed" error @retry="getAlbumData(albumId)" />
  <DetailPageSkeleton v-else kind="album" />
</template>

<script setup lang="ts">
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { NIcon, NText } from "naive-ui";
import { getAlbum, likeAlbum } from "@/api/album";
import { useRouter } from "vue-router";
import { getLongTime } from "@/utils/timeTools";
import { transformSongData } from "@/utils/ncm/transformSongData";
import { fuzzyFilterSongs } from "@/utils/ui/fuzzySearch";
import { renderIcon } from "@/utils/ui/renderIcon";
import { buildLikeMessage } from "@/utils/ui/buildLikeMessage";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import { useDownloadSongs } from "@/composables/useDownloadSongs";
import {
  MusicList,
  LinkTwo,
  More,
  DownloadFour,
  Like,
  Unlike,
  Time,
  City,
} from "@icon-park/vue-next";
import { userStore, musicStore, settingStore } from "@/store";
import { useI18n } from "vue-i18n";
import AllArtists from "@/components/DataList/AllArtists.vue";
import DataLists from "@/components/DataList/DataLists.vue";
import ListFilter from "@/components/DataList/ListFilter.vue";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { useLayerNavigation } from "@/utils/navigation";
import { layerMotion } from "@/utils/navigation/motion";

const { t } = useI18n();
const router = useRouter();
const user = userStore();
const music = musicStore();
const setting = settingStore();
const { playAllSong: playAll } = usePlayAllSong();
const { enqueue: downloadSongs } = useDownloadSongs();
const { applyContentPanelAccent } = useContentPanelAccent();
const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();

const artworkReady = reactive({ cover: false, disc: false });
const discRevealed = ref(false);
const active = ref(true);
let revealFrame = 0;

const cancelDiscReveal = () => {
  cancelAnimationFrame(revealFrame);
  revealFrame = 0;
};

const artworkLoaded = async (event: Event, kind: "cover" | "disc") => {
  const image = event.target as HTMLImageElement;
  const src = image.currentSrc;
  try {
    await image.decode();
    if (image.currentSrc === src) artworkReady[kind] = true;
  } catch {
    // Keep the decoration behind the cover until both images can be painted.
  }
};

watch(
  [() => artworkReady.cover && artworkReady.disc, navigation.isTransitioning, active],
  ([ready, transitioning, visible]) => {
    cancelDiscReveal();
    if (!ready || transitioning || !visible || discRevealed.value) return;
    // Paint the tucked position after the shared cover has handed back to the page.
    revealFrame = requestAnimationFrame(() => {
      revealFrame = requestAnimationFrame(() => {
        revealFrame = 0;
        discRevealed.value = true;
      });
    });
  },
  { flush: "post" },
);

onActivated(() => {
  active.value = true;
  if (navigation.transition.value.direction !== "pop") discRevealed.value = false;
});
onDeactivated(() => {
  active.value = false;
  cancelDiscReveal();
});
onBeforeUnmount(cancelDiscReveal);

// 专辑数据
const albumId = ref(router.currentRoute.value.query.id);
const albumDetail = ref(null);
const albumData = ref([]);
const loadFailed = ref(false);

// ── 列表内搜索 ──────────────────────────────────────────────
//
// 专辑一次就把全部曲目取回来了（`getAlbum` 无分页），所以这里是纯本地过滤，不需要
// 像歌单那样补块。
const searchKeyword = ref("");
const normalizedKeyword = computed(() => searchKeyword.value.trim());

const displayData = computed(() =>
  normalizedKeyword.value
    ? fuzzyFilterSongs(albumData.value, normalizedKeyword.value)
    : albumData.value,
);

// 判断收藏还是取消
const isLikeOrDislike = (id) => {
  return !user.getUserAlbumIds.has(Number(id));
};

// 专辑下拉菜单数据
const dropdownOptions = ref([]);

// 更改专辑下拉菜单数据
const setDropdownOptions = () => {
  dropdownOptions.value = [
    {
      key: "copy",
      label: t("menu.copy", {
        name: t("general.name.album"),
        other: t("general.name.link"),
      }),
      props: {
        onClick: () => {
          if (navigator.clipboard) {
            try {
              navigator.clipboard.writeText(`https://music.163.com/#/album?id=${albumId.value}`);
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
    {
      key: "downloadAll",
      label: t("download.downloadAll"),
      // 行数在点击那一刻才读：`setDropdownOptions` 可能比 `getAlbum` 先跑完，按
      // 长度判断会把这一项永久藏掉。空专辑由 `useDownloadSongs` 自己说明。
      show: user.userLogin,
      props: {
        onClick: () => {
          void downloadSongs(albumData.value);
        },
      },
      icon: renderIcon(h(DownloadFour)),
    },
    {
      key: "like",
      label: isLikeOrDislike(albumId.value)
        ? t("menu.collection", { name: t("general.name.album") })
        : t("menu.cancelCollection", { name: t("general.name.album") }),
      show: user.userLogin,
      props: {
        onClick: () => {
          toChangeLike(albumId.value);
        },
      },
      icon: renderIcon(h(isLikeOrDislike(albumId.value) ? Like : Unlike)),
    },
  ];
};

// 获取歌单信息
const getAlbumData = (id) => {
  loadFailed.value = false;
  getAlbum(id, { hiddenBar: true })
    .then((res) => {
      // 专辑信息
      albumDetail.value = res.album;
      const albumCover = res.album.picUrl;
      applyContentPanelAccent(getCoverUrl(albumCover, 256));
      if (
        router.currentRoute.value.name === "album" &&
        String(router.currentRoute.value.query.id) === String(id)
      ) {
        window.$setSiteTitle(res.album.name + " - " + t("general.name.album"));
      }
      // 专辑歌曲
      if (res.songs) {
        albumData.value = transformSongData(res.songs, {
          sourceId: id,
          albumTransform: (v) => {
            v.al.picUrl = albumCover;
            return v.al;
          },
        });
      } else {
        window.$message.error(t("general.message.acquisitionFailed"));
      }
    })
    .catch((error) => {
      loadFailed.value = true;
      console.warn("[album] detail failed to load", error);
    });
};

// 播放专辑所有歌曲
const playAllSong = () => {
  playAll(albumData.value);
};

// 收藏/取消收藏
const toChangeLike = async (id) => {
  const type = isLikeOrDislike(id) ? 1 : 2;
  const likeMsg = t("general.name.album");
  try {
    const res = await likeAlbum(type, id);
    if (res.code === 200) {
      $message.success(buildLikeMessage(t, likeMsg, type, "success", setting.language));
      user.setUserAlbumLists(() => {
        setDropdownOptions();
      });
    } else {
      $message.error(buildLikeMessage(t, likeMsg, type, "failed", setting.language));
    }
  } catch (err) {
    console.error(buildLikeMessage(t, likeMsg, type, "failed", setting.language), err);
    $message.error(buildLikeMessage(t, likeMsg, type, "failed", setting.language));
  }
};

onMounted(() => {
  if (albumId.value) {
    getAlbumData(albumId.value);
    if (user.userLogin && !user.getUserAlbumLists.has && !user.getUserAlbumLists.isLoading) {
      user.setUserAlbumLists(() => {
        setDropdownOptions();
      });
    } else {
      setDropdownOptions();
    }
  }
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-song-list" as song-list;

.tracks {
  min-width: 0;
  @include song-list.rows;
}

// Beside the cover's footprint (`detail-artwork`), tucked behind it until both can be painted.
.album-disc {
  position: absolute;
  top: 3%;
  right: -16%;
  width: calc(94% * 64 / 316);
  height: 94%;
  opacity: 0.82;
  pointer-events: none;
  transform: translate3d(-100%, 0, 0);
  transition: transform var(--disc-duration) var(--disc-ease);

  &.revealed {
    transform: none;
  }
}
</style>
