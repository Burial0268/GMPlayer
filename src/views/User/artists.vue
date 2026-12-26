<template>
  <div class="artists">
    <PageLoadState
      v-if="!user.getUserArtistLists.has && !user.getUserArtistLists.isLoading"
      error
      @retry="user.setUserArtistLists()"
    />
    <ArtistLists
      v-else
      :listData="user.getUserArtistLists.list"
      :loading="!user.getUserArtistLists.has"
    />
  </div>
</template>

<script setup lang="ts">
import { userStore } from "@/store";
import { useI18n } from "vue-i18n";
import ArtistLists from "@/components/DataList/ArtistLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";

const { t } = useI18n();
const user = userStore();

onMounted(() => {
  $setSiteTitle(t("nav.user") + " - " + t("nav.userChildren.artist"));
  if (!user.getUserArtistLists.has && !user.getUserArtistLists.isLoading) user.setUserArtistLists();
});
</script>
