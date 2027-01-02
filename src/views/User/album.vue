<template>
  <div class="album">
    <PageLoadState
      v-if="!user.getUserAlbumLists.has && !user.getUserAlbumLists.isLoading"
      error
      @retry="user.setUserAlbumLists()"
    />
    <CoverLists
      v-else
      :listData="user.getUserAlbumLists.list"
      listType="album"
      :loading="!user.getUserAlbumLists.has"
    />
  </div>
</template>

<script setup lang="ts">
import { userStore } from "@/store";
import { useI18n } from "vue-i18n";
import CoverLists from "@/components/DataList/CoverLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";

const { t } = useI18n();
const user = userStore();

onMounted(() => {
  $setSiteTitle(t("nav.user") + " - " + t("nav.userChildren.album"));
  if (!user.getUserAlbumLists.has && !user.getUserAlbumLists.isLoading) user.setUserAlbumLists();
});
</script>
