<template>
  <DetailPage
    :kind="$t('general.name.playlist')"
    :title="$t('home.modules.dailySongs.title')"
    :cover="getCoverUrl(cover, 512)"
    :cover-preview="getCoverUrl(cover, 1024)"
    :description="displaySubtitle"
  >
    <template #badge><DailyDateBadge class="date-badge" :date="displayDate" /></template>
    <template #creator>{{ formatHistoryDate(displayDate) }}</template>
    <template #actions>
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
        :theme-overrides="selectTheme"
        filterable
        :aria-label="$t('home.modules.dailySongs.historySelect')"
        :placeholder="$t('home.modules.dailySongs.historySelect')"
        :loading="historyDatesLoading"
        :disabled="songsLoading"
        :options="historyDateOptions"
        @update:value="handleDateChange"
      />
    </template>
    <div v-content-intro class="tracks">
      <PageLoadState v-if="loadFailed" error @retry="handleDateChange(selectedDate)" />
      <DataLists v-else :listData="displaySongs" :loading="songsLoading" />
    </div>
  </DetailPage>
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
import type { SelectProps } from "naive-ui";
import { useI18n } from "vue-i18n";
import DataLists from "@/components/DataList/DataLists.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import DetailPage from "@/components/Navigation/DetailPage.vue";
import DailyDateBadge from "@/components/Personalized/DailyDateBadge.vue";

// One of the header's buttons beside play (`.detail-actions`), not a form field.
const TINT = "rgba(var(--action), var(--tint))";
const RING = "0 0 0 2px rgba(var(--action), 0.4)";
const NO_BORDER = "1px solid transparent";
const selectTheme: SelectProps["themeOverrides"] = {
  peers: {
    InternalSelection: {
      heightMedium: "var(--action-size)",
      color: TINT,
      colorActive: TINT,
      colorDisabled: TINT,
      border: NO_BORDER,
      borderHover: "1px solid rgba(var(--action), 0.4)",
      borderActive: NO_BORDER,
      borderFocus: NO_BORDER,
      boxShadowActive: RING,
      boxShadowFocus: RING,
    },
  },
};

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
@use "@/style/detail-song-list" as song-list;

.tracks {
  min-width: 0;
  @include song-list.rows;
}

.history-select {
  flex: 0 1 160px;
  min-width: 0;
}

// The image under it takes the click that opens the preview.
.date-badge {
  pointer-events: none;
  transition: opacity var(--duration-200) var(--ease-out);
}

// In flight the card's own badge shows; the page's comes in once the cover has landed.
.route-surface[data-navigation-cover-hidden] .date-badge {
  opacity: 0;
  transition: none;
}
</style>
