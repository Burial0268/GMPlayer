<template>
  <div class="songs">
    <PageLoadState v-if="error" error @retry="retry" />
    <div v-else class="song-panel">
      <DataLists
        show-header
        :listData="searchData"
        :loading="loading"
        page-window
        :virtual-item-size="54"
        :virtual-threshold="40"
      />
    </div>
    <Pagination
      v-if="searchData[0]"
      :pageNumber="pageNumber"
      :totalCount="totalCount"
      @pageSizeChange="pageSizeChange"
      @pageNumberChange="pageNumberChange"
    />
  </div>
</template>

<script setup lang="ts">
import DataLists from "@/components/DataList/DataLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import Pagination from "@/components/Pagination/index.vue";
import { useSearchResults } from "@/composables/useSearchResults";
import { transformSongData } from "@/utils/ncm/transformSongData";

const {
  items: searchData,
  loading,
  error,
  retry,
  totalCount,
  pageNumber,
  pageSizeChange,
  pageNumberChange,
} = useSearchResults({
  category: "songs",
  type: 1,
  items: "songs",
  total: "songCount",
  map: (items, offset) => transformSongData(items, { offset }),
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-song-list" as song-list;

.songs {
  .song-panel {
    width: 100%;
    min-width: 0;

    @include song-list.rows;
  }

  :deep(.pagination) {
    margin-top: 18px;
  }
}
</style>
