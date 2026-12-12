<template>
  <div class="history">
    <template v-if="history[0] || cloudLoading">
      <div class="detail-header">
        <h1 class="detail-name">{{ $t("nav.avatar.history") }}</h1>
        <div class="detail-stats">
          <div class="num">
            <n-icon :depth="3" :component="MusicList" />
            <n-text>{{ $t("general.name.songSize", { size: history.length }) }}</n-text>
          </div>
          <div class="num">
            <n-icon :depth="3" :component="Time" />
            <n-text>{{ $t("other.justShow", { num: 100 }) }}</n-text>
          </div>
        </div>
      </div>
      <div class="song-panel">
        <DataLists
          show-header
          :listData="history"
          :loading="cloudLoading"
          page-window
          :virtual-item-size="54"
          :virtual-threshold="40"
        />
      </div>
    </template>
    <PageMissingState v-else :text="$t('other.noHistory')" />
  </div>
</template>

<script setup lang="ts">
import PageMissingState from "@/components/Navigation/PageMissingState.vue";
import { musicStore, userStore } from "@/store";
import { useI18n } from "vue-i18n";
import { MusicList, Time } from "@icon-park/vue-next";
import DataLists from "@/components/DataList/DataLists.vue";
import { getRecentSongs } from "@/api/user";
import type { SongData } from "@/store/musicTypes";
import {
  mergePlayHistory,
  parseRecentSongs,
  PLAY_HISTORY_LIMIT,
} from "@/utils/library/playHistory";

const { t } = useI18n();
const music = musicStore();
const user = userStore();

// The account's plays on every device; this device's own list covers the rest.
const cloud = shallowRef<SongData[]>([]);
const cloudLoading = ref(user.userLogin && !music.getPlayHistory.length);
const history = computed(() =>
  mergePlayHistory(music.getPlayHistory, user.userLogin ? cloud.value : []),
);

let loadToken = 0;
const loadCloudHistory = async () => {
  const token = ++loadToken;
  if (!user.userLogin) {
    cloudLoading.value = false;
    return;
  }
  cloudLoading.value = !history.value.length;
  try {
    const songs = parseRecentSongs(await getRecentSongs(PLAY_HISTORY_LIMIT));
    if (token === loadToken && user.userLogin) cloud.value = songs;
  } catch (error) {
    // Local history is still shown; keep the last cloud list rather than blanking it.
    console.warn("[History] Failed to load the account's recent songs:", error);
  } finally {
    if (token === loadToken) cloudLoading.value = false;
  }
};

// A mobile cold start mounts this page after its route surface was activated, so onActivated
// misses that first visit; on desktop it follows onMounted at once and must not ask twice.
let justMounted = false;
onMounted(() => {
  justMounted = true;
  void loadCloudHistory();
  $setSiteTitle(t("nav.avatar.history"));
});
onActivated(() => {
  if (!justMounted) void loadCloudHistory();
  justMounted = false;
});
onDeactivated(() => {
  justMounted = false;
});
watch(
  () => (user.userLogin ? (user.getUserData?.userId ?? null) : null),
  () => {
    cloud.value = [];
    void loadCloudHistory();
  },
);
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";
@use "@/style/detail-song-list" as song-list;

.history {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 6px 0 32px;

  .detail-header {
    display: flex;
    flex-direction: column;
    min-width: 0;

    .detail-name {
      margin: 0;
      max-width: 780px;
      font-size: detail-header.$title-plain;
      font-weight: 700;
      line-height: 1.08;
      letter-spacing: -0.02em;
    }

    .detail-stats {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 14px;
      margin-top: 13px;
      color: var(--n-text-color-3);

      .num {
        display: flex;
        align-items: center;
        min-width: 0;
        font-size: 13px;

        .n-icon {
          flex: 0 0 auto;
          margin-right: 5px;
        }
      }
    }
  }

  .song-panel {
    width: 100%;
    min-width: 0;

    @include song-list.rows;
  }

  @media (max-width: 768px) {
    gap: 14px;
  }
}
</style>
