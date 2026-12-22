<template>
  <div class="new-album">
    <h1 class="title">{{ $t("home.title.newAlbum") }}</h1>
    <div class="category">
      <n-tag
        v-button
        class="tag"
        round
        v-for="item in albumAreas"
        :key="item.value"
        :bordered="false"
        :type="item.value === area ? 'primary' : 'default'"
        :aria-pressed="item.value === area"
        @click="changeArea(item.value)"
      >
        {{ item.label }}
      </n-tag>
    </div>
    <PageLoadState v-if="error" error @retry="retry" />
    <CoverLists v-else :listData="albums" listType="album" :loading="loading" />
    <Pagination
      v-if="albums.length"
      :pageNumber="pageNumber"
      :totalCount="totalCount"
      @pageSizeChange="pageSizeChange"
      @pageNumberChange="pageNumberChange"
    />
  </div>
</template>

<script setup lang="ts">
import type { AlbumArea } from "@/api/types";
import { useLayerNavigation } from "@/utils/navigation";
import { getAlbumNew } from "@/api/album";
import { useRoute } from "vue-router";
import { getLongTime } from "@/utils/timeTools";
import { vButton } from "@/utils/ui/buttonRole";
import { useI18n } from "vue-i18n";
import CoverLists from "@/components/DataList/CoverLists.vue";
import Pagination from "@/components/Pagination/index.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import { useRoutePagination } from "@/composables/useRoutePagination";

const { t } = useI18n();
const route = useRoute();
const navigation = useLayerNavigation();

const albumAreas: { label: string; value: AlbumArea }[] = [
  { label: t("general.type.all"), value: "ALL" },
  { label: t("general.type.china"), value: "ZH" },
  { label: t("general.type.western"), value: "EA" },
  { label: t("general.type.japan"), value: "JP" },
  { label: t("general.type.korea"), value: "KR" },
];
const areaOf = (value: unknown) => (value as AlbumArea) || "ALL";
const area = ref(areaOf(route.query.area));

const {
  items: albums,
  loading,
  error,
  retry,
  totalCount,
  pageNumber,
  pageSizeChange,
  pageNumberChange,
} = useRoutePagination({
  routeName: "new-album",
  load: async ({ route, page, limit }) => {
    const res = await getAlbumNew(areaOf(route.query.area), limit, (page - 1) * limit);
    if (!res.albums) throw new Error("unexpected new albums response");
    return {
      total: res.total,
      items: res.albums.map((item: any) => ({
        id: item.id,
        cover: item.picUrl,
        name: item.name,
        artist: item.artists,
        time: getLongTime(item.publishTime),
      })),
    };
  },
});

// The kept-alive page keeps its area while another route is on top.
watch(
  () => route.query.area,
  (value) => {
    if (route.name === "new-album") area.value = areaOf(value);
  },
);
// 换页、换分类后回顶
watch(albums, () => {
  if (typeof $scrollToTop !== "undefined") $scrollToTop();
});

const changeArea = (value: AlbumArea) =>
  navigation.replacePage({ path: "/new-album", query: { area: value, page: 1 } });

onMounted(() => {
  $setSiteTitle(t("home.title.newAlbum"));
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";

.new-album {
  padding: 6px 0 32px;

  .title {
    margin: 0;
    font-size: detail-header.$title-section;
    font-weight: 700;
    line-height: 1.08;
    letter-spacing: -0.02em;
  }

  .category {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin: 22px 0 24px;

    .tag {
      font-size: 13px;
      padding: 0 16px;
      line-height: 0;
      cursor: pointer;
      transition: all var(--duration-300) var(--ease-out);
      @media (hover: hover) {
        &:hover {
          background-color: var(--main-second-color);
          color: var(--main-color);
        }
      }
      &:active {
        transform: scale(0.9);
      }
    }
  }
}
</style>
