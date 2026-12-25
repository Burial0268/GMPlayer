<template>
  <div class="lyric-pane">
    <div class="status">
      <n-tag round :bordered="false" :type="sourceTagType">{{ sourceLabel }}</n-tag>
      <n-text v-if="detail.lyric.imported" class="origin" :depth="3">
        {{ detail.lyric.imported.originalName || detail.lyric.imported.file }}
      </n-text>
      <n-text v-else-if="detail.lyric.hasSidecar" class="origin" :depth="3">
        {{ $t("local.detail.lyric.sidecarFound") }}
      </n-text>
    </div>

    <n-space class="actions">
      <n-button strong secondary round type="primary" @click="searchShow = true">
        <template #icon>
          <n-icon :component="Search" />
        </template>
        {{ $t("local.detail.lyric.searchAmll") }}
      </n-button>
      <n-button v-if="canPickFile" strong secondary round :loading="busy" @click="importFile">
        <template #icon>
          <n-icon :component="FolderOpen" />
        </template>
        {{ $t("local.detail.lyric.importFile") }}
      </n-button>
      <n-button strong secondary round @click="pasteShow = true">
        <template #icon>
          <n-icon :component="Clipboard" />
        </template>
        {{ $t("local.detail.lyric.paste") }}
      </n-button>
      <n-button
        strong
        secondary
        round
        :disabled="!detail.lyric.imported || busy"
        @click="clearImport"
      >
        <template #icon>
          <n-icon :component="Delete" />
        </template>
        {{ $t("local.detail.lyric.clear") }}
      </n-button>
    </n-space>

    <n-text class="formats" :depth="3">{{ $t("local.detail.lyric.formats") }}</n-text>

    <div class="preview">
      <n-spin v-if="loading" :size="16" />
      <n-empty v-else-if="!preview" :description="$t('local.detail.lyric.none')" size="small" />
      <n-scrollbar v-else class="scroll">
        <pre class="text">{{ preview }}</pre>
      </n-scrollbar>
    </div>

    <GlassSheet v-model:show="pasteShow" :title="$t('local.detail.lyric.paste')">
      <n-input
        v-model:value="pasteText"
        type="textarea"
        :rows="12"
        :placeholder="$t('local.detail.lyric.pastePlaceholder')"
      />
      <template #footer>
        <n-button strong secondary round @click="pasteShow = false">
          {{ $t("general.dialog.cancel") }}
        </n-button>
        <n-button
          strong
          secondary
          round
          type="primary"
          :disabled="!pasteText.trim()"
          :loading="busy"
          @click="importText"
        >
          {{ $t("local.detail.lyric.importPasted") }}
        </n-button>
      </template>
    </GlassSheet>

    <LyricMatchSheet v-model:show="searchShow" :track="detail.view" :refresh="refresh" />
  </div>
</template>

<script setup lang="ts">
import GlassSheet from "@/components/Common/GlassSheet.vue";
import LyricMatchSheet from "./LyricMatchSheet.vue";
import { Clipboard, Delete, FolderOpen, Search } from "@icon-park/vue-next";
import { useI18n } from "vue-i18n";
import {
  localLyricClear,
  localLyricFor,
  localLyricImportFile,
  localLyricImportText,
  type LocalLyric,
  type LocalTrackDetail,
} from "@/utils/library/localLibrary";
import { isIos } from "@/utils/app/platform";
import { isTauri } from "@/utils/tauri/core/runtime";

/**
 * The lyric pane: where this track's words come from, and how to replace them.
 *
 * Two import routes, because the platforms differ in what they can offer. A file
 * picker is the obvious one; pasting is not a fallback — it is the better path
 * when the lyric came from a web page, and it is the only one that works
 * everywhere. What gets stored is the text either way, under `$APPDATA`, so
 * nothing is ever written next to the user's music.
 *
 * An import outranks the file's own embedded tag and any sibling `.lrc`, which is
 * the order the backend resolves in: a person who went and found a lyric did so
 * *because* what the file carried was wrong or missing.
 */
const props = defineProps<{ detail: LocalTrackDetail }>();
const emit = defineEmits<{ updated: [] }>();

const { t } = useI18n();

const preview = ref("");
const loading = ref(false);
const busy = ref(false);
const pasteShow = ref(false);
const pasteText = ref("");
const resolved = ref<LocalLyric | null>(null);
const searchShow = ref(false);

/**
 * Whether a native file picker is reachable.
 *
 * Desktop opens the dialog plugin; Android goes through SAF, both from Rust. iOS
 * has neither wired, so the button is hidden rather than left to fail — the paste
 * route works there.
 */
const canPickFile = computed(() => isTauri() && !isIos);

const sourceLabel = computed(() => {
  switch (resolved.value?.source) {
    case "imported":
      return t("local.detail.lyric.fromImport");
    case "embedded":
      return t("local.detail.lyric.fromEmbedded");
    case "sidecar":
      return t("local.detail.lyric.fromSidecar");
    default:
      return t("local.detail.lyric.none");
  }
});

const sourceTagType = computed(() => (resolved.value ? "success" : "default"));

const load = async () => {
  loading.value = true;
  const key = props.detail.view.key;
  try {
    const lyric = await localLyricFor(key);
    // The pane may have been handed a different track while this was in flight.
    if (key !== props.detail.view.key) return;
    resolved.value = lyric;
    preview.value = lyric?.text?.trim() ?? "";
  } catch (err) {
    console.error("[LocalSong] could not read the lyric:", err);
    resolved.value = null;
    preview.value = "";
  } finally {
    if (key === props.detail.view.key) loading.value = false;
  }
};

const refresh = async () => {
  await load();
  emit("updated");
};

/** Runs one change of the stored lyric; `false` from it is a cancelled picker, not a failure. */
const change = async (save: () => Promise<boolean>, said = "local.detail.lyric.imported") => {
  busy.value = true;
  try {
    if (!(await save())) return;
    $message.success(t(said));
    await refresh();
  } catch (err) {
    console.error("[LocalSong] could not change the lyric:", err);
    $message.error(t("local.detail.lyric.importFailed"));
  } finally {
    busy.value = false;
  }
};

const importFile = () =>
  change(async () => Boolean(await localLyricImportFile(props.detail.view.key)));

const importText = () =>
  change(async () => {
    // No extension to go on: the backend recognises TTML by its first character
    // and the frontend detects the word-timed dialect from the content, so a
    // paste needs no format question asked of the user.
    await localLyricImportText(props.detail.view.key, pasteText.value.trim());
    pasteShow.value = false;
    pasteText.value = "";
    return true;
  });

const clearImport = () =>
  change(async () => {
    await localLyricClear(props.detail.view.key);
    return true;
  }, "local.detail.lyric.cleared");

watch(() => props.detail.view.key, load, { immediate: true });
</script>

<style lang="scss" scoped>
.lyric-pane {
  display: flex;
  flex-direction: column;
  max-width: 760px;

  .status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    margin-bottom: 12px;
    min-width: 0;

    .origin {
      min-width: 0;
      max-width: 100%;
      font-size: 12px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .formats {
    margin-top: 10px;
    font-size: 12px;
  }

  .preview {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 120px;
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background-color: color-mix(in srgb, var(--n-text-color) 4%, transparent);

    .scroll {
      max-height: 320px;
      width: 100%;
    }

    .text {
      margin: 0;
      font-family: inherit;
      font-size: 13px;
      line-height: 1.7;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      // 歌词是这一页唯一值得复制走的内容。
      -webkit-user-select: text;
      user-select: text;
    }
  }
}
</style>
