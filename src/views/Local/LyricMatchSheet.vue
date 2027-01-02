<template>
  <!-- As wide as the modal it replaced, so both keyword boxes fit on one desktop line. -->
  <GlassSheet v-model:show="show" :title="$t('local.detail.lyric.searchAmll')" :width="600">
    <div class="search-form">
      <n-input
        v-model:value="title"
        :placeholder="$t('local.detail.lyric.searchKeywordTitle')"
        clearable
        @update:value="runSoon"
      />
      <n-input
        v-model:value="artist"
        :placeholder="$t('local.detail.lyric.searchKeywordArtist')"
        clearable
        @update:value="runSoon"
      />
      <n-button strong secondary round :loading="matching" :disabled="searching" @click="autoMatch">
        {{ $t("local.detail.lyric.autoMatch") }}
      </n-button>
    </div>

    <div v-if="searching || !results.length" class="results-state">
      <n-spin v-if="searching" :size="16" />
      <n-empty v-else :description="emptyText" size="small" />
    </div>
    <!-- One match per row, stacked: the sheet scrolls them, and long names wrap. -->
    <div v-else class="results sheet-group">
      <button
        v-for="row in results"
        :key="row.id"
        type="button"
        class="sheet-row match-row"
        :disabled="importingId !== null"
        @click="take(row)"
      >
        <span class="row-label">
          <span class="match-name">{{ row.musicNames.join(" / ") }}</span>
          <span v-if="rowMeta(row)" class="match-meta">{{ rowMeta(row) }}</span>
          <span v-if="row.authorUsernames.length" class="match-meta">
            {{ $t("local.detail.lyric.contributedBy", { names: row.authorUsernames.join("、") }) }}
          </span>
        </span>
        <n-spin v-if="importingId === row.id" :size="16" />
      </button>
    </div>

    <template #footer>
      <n-text v-if="totalText" class="total" :depth="3">{{ totalText }}</n-text>
      <n-button strong secondary round @click="show = false">
        {{ $t("general.dialog.cancel") }}
      </n-button>
    </template>
  </GlassSheet>
</template>

<script setup lang="ts">
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { useI18n } from "vue-i18n";
import { getAmllLyricById, type AmllSongItem } from "@/utils/lyrics/amllTtmlApi";
import { localLyricImportText, type LocalTrack } from "@/utils/library/localLibrary";
import { useAmllSearch } from "./useAmllSearch";

/** Finds a local track's words in the AMLL library and stores the match as an import. */
const show = defineModel<boolean>("show", { required: true });
const props = defineProps<{
  track: LocalTrack;
  /** The stored lyric has changed. */
  refresh: () => Promise<void>;
}>();

const { t } = useI18n();
const { title, artist, searching, results, total, failure, runSoon, runFor, clear, abandon } =
  useAmllSearch();
const matching = ref(false);
const importingId = ref<number | null>(null);

const rowMeta = (row: AmllSongItem): string =>
  [row.artistNames.join(" / "), row.albumNames.join(" / ")].filter(Boolean).join(" · ");

const emptyText = computed(() => {
  if (failure.value === "failed") return t("local.detail.lyric.searchFailed");
  if (!title.value.trim() && !artist.value.trim()) return t("local.detail.lyric.searchPrompt");
  return t("local.detail.lyric.searchNoResults");
});

const totalText = computed(() =>
  total.value > results.value.length
    ? t("local.detail.lyric.searchTotal", { shown: results.value.length, total: total.value })
    : "",
);

watch(show, (shown) => {
  if (!shown) return;
  clear();
  void runFor(props.track);
});

const take = async (row: AmllSongItem) => {
  if (importingId.value !== null) return;
  importingId.value = row.id;
  const { key } = props.track;
  try {
    const found = await getAmllLyricById(row.id);
    if (found.result !== "ok" || !found.data.lyrics) {
      $message.error(t("local.detail.lyric.searchFailed"));
      return;
    }
    // The pane may have been handed a different track while the fetch was out.
    if (key !== props.track.key) return;
    // Stored as an import, which outranks the embedded tag and any sibling file.
    // `filename` becomes `originalName`, so the status line names the library
    // file the words came from.
    await localLyricImportText(key, found.data.lyrics, "ttml", found.data.filename);
    $message.success(t("local.detail.lyric.imported"));
    show.value = false;
    await props.refresh();
  } catch (err) {
    console.error("[LocalSong] AMLL lyric import failed:", err);
    $message.error(t("local.detail.lyric.importFailed"));
  } finally {
    importingId.value = null;
  }
};

/**
 * Re-run from the file's tags and take the answer if there is only one.
 *
 * Several hits for one title are routine — the library publishes every revision
 * as its own file — and an import outranks the embedded lyric, so guessing among
 * them could hide words that were already right. Ambiguity is handed back.
 */
const autoMatch = async () => {
  matching.value = true;
  try {
    // Someone typed while this was out; those rows are theirs.
    if (!(await runFor(props.track))) return;
    const items = results.value;
    if (failure.value === "failed") $message.error(t("local.detail.lyric.searchFailed"));
    else if (!items.length) $message.info(t("local.detail.lyric.autoMatchNone"));
    else if (items.length === 1) await take(items[0]);
    else $message.info(t("local.detail.lyric.autoMatchAmbiguous", { count: items.length }));
  } finally {
    matching.value = false;
  }
};

// The keywords and results are those of the track the sheet was opened for, and a click after the
// pane moved on would import into the wrong file. `take` guards that too, but closing is the honest
// answer rather than leaving a stale list on screen.
watch(
  () => props.track.key,
  () => {
    abandon();
    show.value = false;
  },
);
</script>

<style lang="scss" scoped>
.search-form {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;

  .n-input {
    flex: 1 1 180px;
  }
}

.results-state {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 160px;
  margin-top: 12px;
}

.results {
  margin-top: 12px;
  // No icon column: the separators start at the text.
  --sheet-row-inset: 14px;

  .match-row {
    padding-block: 10px;
  }

  .row-label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    // Titles and credits are free text (romanisations, long feat. lists, URLs): wrap, never clip.
    overflow-wrap: anywhere;
  }

  .match-name {
    font-weight: 600;
    line-height: 1.35;
  }

  .match-meta {
    font-size: 12px;
    line-height: 1.4;
    color: var(--text-secondary);
  }
}

.total {
  margin-right: auto;
  align-self: center;
  font-size: 12px;
}
</style>
