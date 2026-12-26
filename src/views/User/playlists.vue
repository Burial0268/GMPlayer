<template>
  <div class="playlists">
    <div class="toolbar">
      <n-button type="primary" strong secondary round @click="openCreatePlaylist">
        <template #icon>
          <n-icon :component="AddCircleRound" />
        </template>
        {{ $t("menu.create") }}
      </n-button>
      <!-- 新建歌单 -->
      <component
        :is="CreatePlaylistComponent"
        v-if="CreatePlaylistComponent"
        ref="createPlaylistRef"
      />
    </div>
    <PageLoadState
      v-if="!user.getUserPlayLists.has && !user.getUserPlayLists.isLoading"
      error
      @retry="user.setUserPlayLists()"
    />
    <CoverLists
      v-else
      :listData="user.getUserPlayLists.own"
      :loading="!user.getUserPlayLists.has"
    />
  </div>
</template>

<script setup lang="ts">
import { AddCircleRound } from "@vicons/material";
import { userStore } from "@/store";
import { useI18n } from "vue-i18n";
import CoverLists from "@/components/DataList/CoverLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import { useLazyModal } from "@/composables/useLazyModal";

const { t } = useI18n();
const user = userStore();
const {
  component: CreatePlaylistComponent,
  instance: createPlaylistRef,
  open: withCreatePlaylist,
} = useLazyModal<{ openCreatePlaylist: () => void }>(
  () => import("@/components/DataModal/CreatePlaylist.vue"),
);
const openCreatePlaylist = () => void withCreatePlaylist((modal) => modal.openCreatePlaylist());

onMounted(() => {
  $setSiteTitle(t("nav.user") + " - " + t("nav.userChildren.playlist"));
  if (!user.getUserPlayLists.has && !user.getUserPlayLists.isLoading) user.setUserPlayLists();
});
</script>

<style lang="scss" scoped>
.playlists {
  .toolbar {
    display: flex;
    align-items: center;
    margin-bottom: 16px;
  }
}
</style>
