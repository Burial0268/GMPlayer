<template>
  <DetailPage
    v-if="detail"
    :kind="t('general.name.playlist')"
    :title="detail.name"
    :cover="getCoverUrl(detail.coverImgUrl, 512)"
    :cover-preview="getCoverUrl(detail.coverImgUrl, 1024)"
    :description="detail.description || t('other.noDesc')"
    :description-title="t('general.name.desc', { name: t('general.name.playlist') })"
  >
    <template #creator>{{ detail.creator.nickname }}</template>
    <template #stats>
      <DetailStat v-if="detail.createTime" :icon="Newlybuild">
        {{ getLongTime(detail.createTime) }}
      </DetailStat>
      <DetailStat v-if="detail.updateTime" :icon="Write">
        {{ getLongTime(detail.updateTime) }}
      </DetailStat>
      <DetailStat v-if="total" :icon="MusicList">
        {{ t("general.name.songSize", { size: total }) }}
      </DetailStat>
      <DetailStat
        v-for="(item, index) in detail.tags"
        :key="item"
        class="tag"
        :icon="index ? undefined : TagOne"
        @click="
          navigation.openPage(
            { path: '/discover/playlists', query: { cat: item, page: 1 } },
            { origin: $event },
          )
        "
      >
        {{ item }}
      </DetailStat>
    </template>
    <template #actions>
      <n-button strong secondary round type="primary" @click="playAll">
        <template #icon>
          <n-icon :component="MusicList" />
        </template>
        {{ t("general.name.play") }}
      </n-button>
      <ActionMenu placement="right-start" trigger="click" :show-arrow="true" :options="menu">
        <template #header>
          <div class="sheet-song">
            <img class="sheet-cover" :src="getCoverUrl(detail.coverImgUrl, 128)" alt="" />
            <div class="sheet-song-text">
              <div class="sheet-song-name text-hidden">{{ detail.name }}</div>
              <div class="sheet-song-artists text-hidden">
                {{ detail.creator?.nickname }}
              </div>
            </div>
          </div>
        </template>
        <n-button
          class="icon-action"
          strong
          secondary
          circle
          :aria-label="t('player.controls.more')"
        >
          <template #icon>
            <n-icon :component="More" />
          </template>
        </n-button>
      </ActionMenu>
    </template>
    <div v-content-intro class="tracks">
      <ListFilter v-model="keyword" :busy="searching && hydrating" />
      <DataLists
        :listData="shown"
        :queue-data="fullQueue"
        :total-rows="shownTotal"
        :loading="hydrating"
        :locate="locate"
        :empty-text="searching ? t('general.name.noSearchResult') : ''"
        @reach-end="hydrateMore"
      />
    </div>
  </DetailPage>
  <PageMissingState v-else-if="!id" />
  <PageLoadState v-else-if="failed" error @retry="open" />
  <DetailPageSkeleton v-else kind="playlist" />
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import type { DropdownOption } from "naive-ui";
import {
  DeleteFour,
  DownloadFour,
  Like,
  LinkTwo,
  More,
  MusicList,
  Newlybuild,
  TagOne,
  Unlike,
  Write,
} from "@icon-park/vue-next";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import DataLists from "@/components/DataList/DataLists.vue";
import ListFilter from "@/components/DataList/ListFilter.vue";
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DetailPageSkeleton from "@/components/Navigation/DetailPageSkeleton.vue";
import DetailStat from "@/components/Navigation/DetailStat.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { useDownloadSongs } from "@/composables/useDownloadSongs";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import { usePlaylistActions } from "@/composables/usePlaylistActions";
import { userStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { getLongTime } from "@/utils/timeTools";
import { copyNeteaseLink } from "@/utils/ui/copyText";
import { renderIcon } from "@/utils/ui/renderIcon";
import { usePlaylist } from "./usePlaylist";
import { usePlaylistSearch } from "./usePlaylistSearch";

/** 旧链接的 `?page=N` 每页 30 条，吸收成「至少先备好前 N 页那么多行」。 */
const LEGACY_PAGE_SIZE = 30;

const { t } = useI18n();
const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();
const route = useRoute();
const user = userStore();
const { playAllSong } = usePlayAllSong();
const { enqueue: downloadSongs } = useDownloadSongs();
const { isLikeOrDislike, toChangeLike, toDelPlayList } = usePlaylistActions();

const { detail, total, failed, tracks, load, isActive } = usePlaylist();
const { rows, hydrating, hydrateMore, hydrateUntil, manifest } = tracks;
const { keyword, searching, shown, shownTotal, locate } = usePlaylistSearch(tracks);

const queryValue = (name: string) => {
  const value = route.query[name];
  return Array.isArray(value) ? value[0] : value;
};
const id = ref(queryValue("id"));

const open = () => {
  if (!id.value) return;
  keyword.value = "";
  const page = Number(queryValue("page"));
  void load(Number(id.value), page > 1 ? page * LEGACY_PAGE_SIZE : 0);
};

/**
 * 判据是「路由的 id 和**本实例**手上这个不一样」，而不是「和上一个路由不一样」：后者把每一次再次进入
 * 都当成换歌单，把几千行 hydrate 进度和滚动位置一起丢掉。换歌单换的是实例，所以被收进 keep-alive 的
 * 那个也会响，它不能照着别人的歌单重载。
 */
watch(
  () => route.fullPath,
  () => {
    const next = queryValue("id");
    if (route.name !== "playlist" || !isActive() || !next || next === id.value) return;
    id.value = next;
    open();
  },
);
onMounted(() => {
  open();
  const { has, isLoading } = user.getUserPlayLists;
  if (id.value && user.userLogin && !has && !isLoading) user.setUserPlayLists();
});

/** 整张歌单。某块请求失败时补齐会停下，那就交出已有的部分，播放不因此打断。 */
const fullQueue = async () => {
  await hydrateUntil(manifest.value.length);
  return rows.value;
};
const playAll = async () => playAllSong(await fullQueue());

const menu = computed<DropdownOption[]>(() => {
  const playlistId = Number(id.value);
  const name = t("general.name.playlist");
  const own = user.getOwnPlayListIds.has(playlistId);
  const uncollected = isLikeOrDislike("playlist", playlistId);
  return [
    {
      key: "copy",
      label: t("menu.copy", { name, other: t("general.name.link") }),
      icon: renderIcon(h(LinkTwo)),
      props: { onClick: () => copyNeteaseLink("playlist", playlistId) },
    },
    {
      // 只下载已加载的行：上万首的歌单没有「全部下载」这种意思。空列表由 useDownloadSongs 自己说明。
      key: "downloadAll",
      label: t("download.downloadAll"),
      show: user.userLogin,
      icon: renderIcon(h(DownloadFour)),
      props: { onClick: () => void downloadSongs(rows.value) },
    },
    {
      key: "del",
      label: t("menu.del"),
      show: user.userLogin && own,
      icon: renderIcon(h(DeleteFour)),
      // The page is gone with it; go back to wherever it was opened from.
      props: { onClick: () => toDelPlayList(detail.value, () => navigation.closeTop()) },
    },
    {
      key: "like",
      label: t(uncollected ? "menu.collection" : "menu.cancelCollection", { name }),
      show: user.userLogin && !own,
      icon: renderIcon(h(uncollected ? Like : Unlike)),
      props: { onClick: () => toChangeLike("playlist", playlistId) },
    },
  ];
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-song-list" as song-list;

@media (max-width: 540px) {
  .tag {
    display: none;
  }
}

.tracks {
  min-width: 0;
  @include song-list.rows;
}
</style>
