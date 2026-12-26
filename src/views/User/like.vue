<template>
  <div class="like">
    <PageLoadState
      v-if="!user.getUserPlayLists.has && !user.getUserPlayLists.isLoading"
      error
      @retry="user.setUserPlayLists()"
    />
    <CoverLists
      v-else
      :listData="user.getUserPlayLists.like"
      :loading="!user.getUserPlayLists.has"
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
  $setSiteTitle(t("nav.user") + " - " + t("nav.userChildren.like"));
  if (!user.getUserPlayLists.has && !user.getUserPlayLists.isLoading) user.setUserPlayLists();
});
</script>
