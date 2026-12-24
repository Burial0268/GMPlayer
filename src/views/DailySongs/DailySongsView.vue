<template>
  <div class="dailysongs">
    <div class="left">
      <RouteArtwork v-slot="{ imageProps }" class="cover" data-navigation-cover="page">
        <n-image
          show-toolbar-tooltip
          class="coverImg"
          :img-props="imageProps"
          :src="getCoverUrl(cover, 512)"
          :previewed-img-props="{ style: { borderRadius: 'var(--radius-md)' } }"
          :preview-src="getCoverUrl(cover, 1024)"
          fallback-src="/images/pic/default.png"
        />
        <RouteShadow class="shadow" :src="getCoverUrl(cover, 512)" />
        <DailyDateBadge :date="displayDate" />
      </RouteArtwork>
      <div class="meta">
        <div class="title">
          <span v-content-intro class="detail-kind">{{ $t("general.name.playlist") }}</span>
          <n-text class="name" data-navigation-title="page">
            <OverflowMarquee>{{ $t("home.modules.dailySongs.title") }}</OverflowMarquee>
          </n-text>
          <n-text v-content-intro class="creator">{{ formatHistoryDate(displayDate) }}</n-text>
        </div>
        <n-text v-content-intro class="tip" :depth="3">{{ displaySubtitle }}</n-text>
        <div v-content-intro class="control">
          <n-button
            strong
            secondary
            round
            type="primary"
            :disabled="!displaySongs.length"
            @click="playAllSong(displaySongs)"
          >
            <template #icon>
              <n-icon :component="MusicList" />
            </template>
            {{ $t("general.name.play") }}
          </n-button>
          <n-select
            v-model:value="selectedDate"
            class="history-select"
            filterable
            :aria-label="$t('home.modules.dailySongs.historySelect')"
            :placeholder="$t('home.modules.dailySongs.historySelect')"
            :loading="historyDatesLoading"
            :disabled="songsLoading"
            :options="historyDateOptions"
            @update:value="handleDateChange"
          />
        </div>
      </div>
    </div>
    <div v-content-intro class="right">
      <PageLoadState v-if="loadFailed" error @retry="handleDateChange(selectedDate)" />
      <DataLists
        v-else
        :listData="displaySongs"
        :loading="songsLoading"
        page-window
        :virtual-item-size="54"
        :virtual-threshold="40"
        show-header
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { getDailySongs, getDailySongsHistory, getDailySongsHistoryDetail } from "@/api/home";
import { musicStore } from "@/store";
import { transformSongData } from "@/utils/ncm/transformSongData";
import { getDailySongsDate } from "@/utils/timeTools";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { pageSourceKey } from "@/utils/navigation/sources";
import { useContentIntro } from "@/composables/useContentIntro";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import { MusicList } from "@icon-park/vue-next";
import { useI18n } from "vue-i18n";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import DataLists from "@/components/DataList/DataLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import RouteArtwork from "@/components/Navigation/RouteArtwork.vue";
import RouteShadow from "@/components/Navigation/RouteShadow.vue";
import DailyDateBadge from "@/components/Personalized/DailyDateBadge.vue";

const { t } = useI18n();
const music = musicStore();
const { vContentIntro } = useContentIntro();
const { playAllSong } = usePlayAllSong();
const { applyContentPanelAccent } = useContentPanelAccent();
const todayValue = "today";
const selectedDate = ref(todayValue);
const historyDates = ref<string[]>([]);
const historySongsCache = ref<Record<string, any[]>>({});
const historyDatesLoading = ref(false);
const todayDate = computed(() => getDailySongsDate());
const hasTodaySongs = computed(
  () => music.getDailySongs.length > 0 && music.getDailySongsDate === todayDate.value,
);
const songsLoading = ref(!hasTodaySongs.value);
const loadFailed = ref(false);

const displaySongs = computed(() => {
  if (selectedDate.value === todayValue) {
    return hasTodaySongs.value ? music.getDailySongs : [];
  }
  return historySongsCache.value[selectedDate.value] ?? [];
});

// Home's card shows one of today's songs at random; opened from it, the page shows the same one.
// A day still loading keeps the last cover.
const cardCover = inject(pageSourceKey, undefined)?.image;
const cover = ref("");
watch(
  displaySongs,
  (songs) => {
    if (!songs.length) return;
    const covers = songs.map((song) => song.album?.picUrl ?? "");
    cover.value =
      covers.find((url) => url && cardCover?.startsWith(url.replace(/^http:/, "https:"))) ??
      covers[0];
    void applyContentPanelAccent(getCoverUrl(cover.value, 256));
  },
  { immediate: true },
);

const formatHistoryDate = (date: string) => {
  const [year, month, day] = date.split("-");
  if (!year || !month || !day) return date;
  return t("home.modules.dailySongs.historyDate", {
    year,
    month: Number(month),
    day: Number(day),
  });
};

const displayDate = computed(() =>
  selectedDate.value === todayValue ? todayDate.value : selectedDate.value,
);

const displaySubtitle = computed(() => {
  if (selectedDate.value === todayValue) return t("home.modules.dailySongs.subtitle");
  return t("home.modules.dailySongs.historySubtitle", {
    date: formatHistoryDate(selectedDate.value),
  });
});

const historyDateOptions = computed(() => [
  {
    label: t("home.modules.dailySongs.today"),
    value: todayValue,
  },
  ...historyDates.value
    .filter((date) => date !== todayDate.value)
    .map((date) => ({
      label: formatHistoryDate(date),
      value: date,
    })),
]);

const extractDailySongs = (res: any) => res.data?.dailySongs ?? res.data?.songs ?? [];

// 获取每日推荐数据
const getDailySongsData = async () => {
  const dailySongsDate = getDailySongsDate();
  if (music.getDailySongs.length !== 0 && music.getDailySongsDate === dailySongsDate) {
    songsLoading.value = false;
    return;
  }

  const requestDate = selectedDate.value;
  songsLoading.value = true;
  try {
    const res = await getDailySongs();
    const dailySongs = extractDailySongs(res);
    if (!Array.isArray(dailySongs)) throw new Error("unexpected daily songs response");
    music.setDailySongs(dailySongs, dailySongsDate);
  } catch (err) {
    console.error("Daily songs acquisition failed", err);
    if (selectedDate.value === requestDate) loadFailed.value = true;
  } finally {
    if (selectedDate.value === requestDate) songsLoading.value = false;
  }
};

// 获取历史日推可用日期
const getDailySongsHistoryDates = async () => {
  historyDatesLoading.value = true;
  try {
    const res = await getDailySongsHistory();
    historyDates.value = Array.isArray(res.data?.dates) ? res.data.dates : [];
  } catch (err) {
    console.error("Daily songs history dates acquisition failed", err);
  } finally {
    historyDatesLoading.value = false;
  }
};

// 获取历史日推详情
const getDailySongsHistoryData = async (date: string) => {
  if (historySongsCache.value[date]) {
    songsLoading.value = false;
    return;
  }
  const requestDate = date;
  songsLoading.value = true;
  try {
    const res = await getDailySongsHistoryDetail(date);
    const songs = extractDailySongs(res);
    if (!Array.isArray(songs)) throw new Error("unexpected daily songs history response");
    historySongsCache.value[date] = transformSongData(songs);
  } catch (err) {
    console.error("Daily songs history acquisition failed", err);
    if (selectedDate.value === requestDate) loadFailed.value = true;
  } finally {
    if (selectedDate.value === requestDate) songsLoading.value = false;
  }
};

const handleDateChange = (date: string) => {
  selectedDate.value = date;
  loadFailed.value = false;
  if (date === todayValue) {
    getDailySongsData();
  } else {
    getDailySongsHistoryData(date);
  }
};

onMounted(() => {
  $setSiteTitle(t("home.modules.dailySongs.title"));
  getDailySongsData();
  getDailySongsHistoryDates();
});
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";
@use "@/style/detail-song-list" as song-list;

// 与 `views/PlayList/PlayListView.vue` 同一份头部布局（各详情页各带一份），改其中一页时一起看。
.dailysongs {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 10px clamp(16px, 3vw, 36px) 36px;

  .left {
    display: grid;
    grid-template-columns: minmax(176px, 278px) minmax(0, 1fr);
    align-items: center;
    gap: clamp(22px, 4vw, 38px);
    padding: 18px 2px 10px;

    .cover {
      position: relative;
      width: 100%;
      aspect-ratio: 1 / 1;
      border-radius: var(--radius-md);

      &:active {
        transform: scale(0.95);
      }

      .coverImg {
        border-radius: var(--radius-md);
        width: 100%;
        height: 100%;
        overflow: hidden;
        z-index: 1;

        :deep(img) {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
      }

      .shadow {
        position: absolute;
        inset: 10px 0 0;
        height: 100%;
        width: 100%;
        filter: blur(18px) opacity(0.28);
        transform: scale(0.92, 0.94);
        z-index: 0;
      }

      // The image under it takes the click that opens the preview.
      .date-badge {
        pointer-events: none;
        transition: opacity var(--duration-200) var(--ease-out);
      }
    }

    .meta {
      min-width: 0;

      .n-text {
        color: inherit;
      }

      .title {
        @include detail-header.title;
        margin-bottom: 12px;
      }

      .tip {
        font-size: 13px;
        color: var(--text-tertiary);
      }

      .control {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-top: 16px;

        :deep(.n-button) {
          --n-color: rgba(var(--content-panel-button-rgb, 226, 154, 128), 0.86);
          --n-color-hover: rgb(var(--content-panel-button-rgb, 226, 154, 128));
          --n-color-pressed: rgba(var(--content-panel-button-rgb, 226, 154, 128), 0.74);
          --n-color-focus: rgba(var(--content-panel-button-rgb, 226, 154, 128), 0.92);
          --n-text-color: rgb(var(--content-panel-on-button-rgb, 18, 18, 22));
          --n-text-color-hover: rgb(var(--content-panel-on-button-rgb, 18, 18, 22));
          --n-text-color-pressed: rgb(var(--content-panel-on-button-rgb, 18, 18, 22));
          --n-text-color-focus: rgb(var(--content-panel-on-button-rgb, 18, 18, 22));

          min-width: 112px;
          height: 34px;
          border: 1px solid rgba(var(--content-panel-on-button-rgb, 18, 18, 22), 0.16);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.26),
            inset 0 0 0 1px rgba(var(--content-panel-button-rgb, 226, 154, 128), 0.2),
            0 8px 18px rgba(var(--content-panel-accent-rgb, 0, 0, 0), 0.12);
          font-weight: 700;
        }

        :deep(.n-button .n-button__border),
        :deep(.n-button .n-button__state-border) {
          border-color: transparent !important;
        }

        .history-select {
          flex: 0 1 190px;
          min-width: 0;
        }
      }
    }
  }

  .right {
    min-width: 0;

    @include song-list.rows;
  }

  @media (max-width: 768px) {
    gap: 14px;
    padding: 8px 14px 28px;

    .left {
      grid-template-columns: 1fr;
      gap: 16px;
      padding: 12px 0 18px;

      .cover {
        justify-self: center;
        width: min(58vw, 260px);
      }

      .meta {
        .title {
          @include detail-header.title-compact;
        }

        .control {
          :deep(.n-button) {
            height: 38px;
          }

          .history-select {
            flex: 1;
          }
        }
      }
    }
  }

  @media (max-width: 540px) {
    .left .cover {
      width: min(64vw, 235px);
    }
  }
}

// In flight the card's own badge shows; the page's comes in once the cover has landed.
.route-surface[data-navigation-cover-hidden] .dailysongs .date-badge {
  opacity: 0;
  transition: none;
}
</style>
