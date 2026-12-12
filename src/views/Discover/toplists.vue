<template>
  <div class="toplists">
    <PageLoadState v-if="failed" error @retry="getToplistData" />
    <template v-else>
      <n-divider>
        {{ $t("nav.officialList") }}
      </n-divider>
      <Transition mode="out-in">
        <!-- 与真实卡片同尺寸的占位，数据到了原地替换，下方的全球榜不被推开。 -->
        <n-grid v-if="loading" key="loading" class="official" x-gap="20" y-gap="20" :cols="2">
          <n-gi v-for="n in 4" :key="n">
            <div class="item skeleton-item">
              <div class="cover">
                <n-skeleton class="coverImg" />
              </div>
              <div class="data">
                <n-skeleton text style="width: 40%" />
                <n-skeleton text :repeat="3" />
              </div>
            </div>
          </n-gi>
        </n-grid>
        <n-grid v-else key="official" class="official" x-gap="20" y-gap="20" :cols="2">
          <n-gi v-for="item in toplistData.officialList" :key="item">
            <n-card
              class="item"
              :bordered="false"
              :content-style="{
                padding: '0',
                display: 'flex',
                alignItems: 'center',
              }"
              hoverable
              role="link"
              tabindex="0"
              :data-navigation-identity="`playlist:${item.id}`"
              @click="openPlaylist(item.id, $event)"
              @keydown.enter="openPlaylist(item.id, $event)"
            >
              <div class="cover" data-navigation-cover>
                <n-avatar
                  class="coverImg"
                  :src="item.coverImgUrl.replace(/^http:/, 'https:') + '?param=300y300'"
                  fallback-src="/images/fallback/cover.svg"
                />
                <n-text class="update">{{ item.updateFrequency }}</n-text>
              </div>
              <div class="data">
                <n-text class="title" data-navigation-title>{{ item.name }}</n-text>
                <div class="desc">
                  <div class="song text-hidden" v-for="(song, index) in item.tracks" :key="song">
                    <n-text>{{ Number(index) + 1 }}. {{ song.first }} - </n-text>
                    <n-text depth="3">{{ song.second }}</n-text>
                  </div>
                </div>
              </div>
            </n-card>
          </n-gi>
        </n-grid>
      </Transition>
      <n-divider>{{ $t("nav.globalList") }}</n-divider>
      <CoverLists :listData="toplistData.globalList" listType="topList" :loading="loading" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { getToplist } from "@/api/album";
import { useLayerNavigation } from "@/utils/navigation";
import { formatNumber } from "@/utils/timeTools";
import { useI18n } from "vue-i18n";
import CoverLists from "@/components/DataList/CoverLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";

const { t } = useI18n();
const navigation = useLayerNavigation();
const openPlaylist = (id: number, origin: Event) =>
  navigation.openPage(`/playlist?id=${id}&page=1`, {
    origin,
    kind: "card",
    identity: `playlist:${id}`,
  });

// 排行榜数据
const toplistData = reactive({
  // 官方榜
  officialList: [],
  // 全球榜
  globalList: [],
});

const loading = ref(true);
const failed = ref(false);

// 获取排行榜数据
const getToplistData = () => {
  loading.value = true;
  failed.value = false;
  getToplist()
    .then((res) => {
      const official: any[] = [];
      const global: any[] = [];
      for (const v of res.list ?? []) {
        if (v.ToplistType) {
          official.push(v);
        } else {
          global.push({
            id: v.id,
            cover: v.coverImgUrl,
            name: v.name,
            update: v.updateFrequency,
            playCount: formatNumber(v.playCount),
          });
        }
      }
      toplistData.officialList = official;
      toplistData.globalList = global;
    })
    .catch((err) => {
      console.error("[discover] toplists failed", err);
      failed.value = true;
    })
    .finally(() => {
      loading.value = false;
    });
};

onMounted(() => {
  $setSiteTitle(t("nav.discover") + " - " + t("nav.discoverChildren.toplists"));
  getToplistData();
});
</script>

<style lang="scss" scoped>
.toplists {
  .v-enter-active,
  .v-leave-active {
    transition: opacity var(--duration-300) var(--ease-out);
  }

  .v-enter-from,
  .v-leave-to {
    opacity: 0;
  }
  .official {
    .item {
      border-radius: var(--radius-md);
      transition:
        transform var(--duration-150) var(--ease-out),
        box-shadow var(--duration-200) var(--ease-out);
      overflow: hidden;
      cursor: pointer;
      // 占位卡片：和 n-card 的 content-style 一样横排，但不可点。
      &.skeleton-item {
        display: flex;
        align-items: center;
        cursor: default;
        background-color: color-mix(in srgb, var(--n-text-color) 4%, transparent);
      }
      &:active {
        transform: scale(0.98);
      }
      .cover {
        position: relative;
        flex-shrink: 0;
        margin-right: 20px;
        display: flex;
        align-items: center;
        justify-content: center;
        .coverImg {
          width: 160px;
          height: 160px;
          min-width: 160px;
          border-radius: var(--radius-md);
        }
        .update {
          position: absolute;
          right: 0;
          bottom: 0;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          color: #fff;
          background-color: #00000030;
          font-size: 12px;
          -webkit-backdrop-filter: blur(40px);
          backdrop-filter: blur(40px);
          padding: 4px 8px;
          border-radius: var(--radius-md) 0 var(--radius-md) 0;
        }
      }
      .data {
        flex: 1;
        min-width: 0;
        height: 160px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        justify-content: center;
        padding: 16px 16px 16px 0;
        box-sizing: border-box;
        .title {
          flex-shrink: 0;
          font-size: 18px;
          font-weight: 700;
          line-height: 1.3;
          margin-bottom: 10px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .desc {
          flex: 1;
          min-height: 0;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          .song {
            font-size: 14px;
            line-height: 1.4;
          }
        }
      }
    }
    @media (max-width: 768px) {
      grid-template-columns: repeat(1, minmax(0px, 1fr)) !important;
      .item {
        .cover {
          margin-right: 12px;
          .coverImg {
            width: 120px;
            height: 120px;
            min-width: 120px;
          }
          .update {
            font-size: 11px;
            padding: 2px 6px;
          }
        }
        .data {
          height: 120px;
          padding: 10px 12px 10px 0;
          .title {
            font-size: 15px;
            margin-bottom: 6px;
          }
          .desc .song {
            font-size: 13px;
            line-height: 1.35;
          }
        }
      }
    }
  }
}
</style>
