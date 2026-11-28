<template>
  <div class="history">
    <template v-if="music.getPlayHistory[0]">
      <div class="detail-header">
        <h1 class="detail-name">{{ $t("nav.avatar.history") }}</h1>
        <div class="detail-stats">
          <div class="num">
            <n-icon :depth="3" :component="MusicList" />
            <n-text>{{
              $t("general.name.songSize", { size: music.getPlayHistory.length })
            }}</n-text>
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
          :listData="music.getPlayHistory"
          virtual
          virtual-height="min(68vh, 760px)"
          :virtual-item-size="54"
          :virtual-threshold="40"
        />
      </div>
    </template>
    <div class="empty-state" v-else>
      <h1 class="detail-name">{{ $t("other.noHistory") }}</h1>
      <n-button strong secondary class="back-btn" @click="navigation.closeTop()">
        {{ $t("general.name.goBack") }}
      </n-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useLayerNavigation } from "@/utils/navigation";
import { musicStore } from "@/store";
import { useI18n } from "vue-i18n";
import { MusicList, Time } from "@icon-park/vue-next";
import DataLists from "@/components/DataList/DataLists.vue";

const { t } = useI18n();
const music = musicStore();
const navigation = useLayerNavigation();

onMounted(() => {
  $setSiteTitle(t("nav.avatar.history"));
});
</script>

<style lang="scss" scoped>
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
      font-size: clamp(28px, 4vw, 44px);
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

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 40px 0;

    .detail-name {
      margin: 0;
      font-size: clamp(24px, 3.4vw, 36px);
      font-weight: 700;
      line-height: 1.1;
      letter-spacing: -0.02em;
    }

    .back-btn {
      margin-top: 20px;
    }
  }

  @media (max-width: 768px) {
    gap: 14px;
  }
}
</style>
