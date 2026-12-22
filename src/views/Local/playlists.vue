<template>
  <div class="local-playlists">
    <div class="toolbar">
      <n-button strong secondary round type="primary" @click="createShow = true">
        <template #icon>
          <n-icon :component="Plus" />
        </template>
        {{ $t("local.createPlaylist") }}
      </n-button>
      <n-button strong secondary round @click="openFavourites">
        <template #icon>
          <n-icon :component="Like" />
        </template>
        {{ $t("local.favourites") }}
      </n-button>
      <n-button v-if="!isMobilePlatform" strong secondary round @click="importM3u">
        <template #icon>
          <n-icon :component="FolderOpen" />
        </template>
        {{ $t("local.importM3u") }}
      </n-button>
    </div>

    <n-empty v-if="!local.playlists.length" :description="$t('local.noPlaylists')" size="large" />
    <n-list v-else class="playlist-list" hoverable clickable>
      <n-list-item
        v-for="playlist in local.playlists"
        :key="playlist.id"
        :data-navigation-identity="`local-playlist:${playlist.id}`"
        @click="open(playlist, $event)"
      >
        <template #prefix>
          <div class="badge">
            <n-icon :size="22" :component="MusicList" />
          </div>
        </template>
        <n-thing :title="playlist.name">
          <template #description>
            <n-text :depth="3">
              {{ $t("local.trackCount", { count: playlist.tracks.length }) }}
              <template v-if="playlist.importedFrom"> · {{ $t("local.imported") }}</template>
            </n-text>
          </template>
        </n-thing>
        <template #suffix>
          <n-space :size="4" :wrap="false">
            <HintTooltip :label="$t('local.addSongsToPlaylist')">
              <n-button
                quaternary
                circle
                :disabled="local.scan.active"
                :aria-label="$t('local.addSongsToPlaylist')"
                @click.stop="addSongs(playlist)"
              >
                <template #icon>
                  <n-icon :component="Plus" />
                </template>
              </n-button>
            </HintTooltip>
            <HintTooltip :label="$t('menu.del')">
              <n-button
                quaternary
                circle
                :aria-label="$t('menu.del')"
                @click.stop="confirmDelete(playlist)"
              >
                <template #icon>
                  <n-icon :component="DeleteFour" />
                </template>
              </n-button>
            </HintTooltip>
          </n-space>
        </template>
      </n-list-item>
    </n-list>

    <GlassSheet v-model:show="createShow" :title="$t('local.createPlaylist')" :width="400">
      <n-input
        v-model:value="newName"
        clearable
        :placeholder="$t('local.playlistNamePlaceholder')"
        @keyup.enter="create"
      />
      <template #footer>
        <n-button strong secondary round @click="createShow = false">
          {{ $t("general.dialog.cancel") }}
        </n-button>
        <n-button strong secondary round type="primary" :disabled="!newName.trim()" @click="create">
          {{ $t("general.dialog.confirm") }}
        </n-button>
      </template>
    </GlassSheet>
  </div>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { DeleteFour, FolderOpen, Like, MusicList, Plus } from "@icon-park/vue-next";
import { useLayerNavigation } from "@/utils/navigation";
import { useI18n } from "vue-i18n";
import { useLocalLibraryStore } from "@/store";
import {
  localPlaylistCreate,
  localPlaylistDelete,
  localPlaylistImportM3u,
  type LocalPlaylist,
} from "@/utils/library/localLibrary";
import { refToQuery } from "@/utils/library/playlistSource";
import { isMobile } from "@/utils/tauri/platform/mobile";

const { t } = useI18n();
const navigation = useLayerNavigation();
const local = useLocalLibraryStore();

const createShow = ref(false);
const newName = ref("");
/**
 * Import reads a file the user picks from anywhere on disk, which SAF cannot
 * express: a per-file grant cannot see the parent directory a playlist's
 * relative entries point at, so the import would match nothing. Hidden rather
 * than left to fail with an error nobody can act on.
 */
const isMobilePlatform = ref(false);

const open = (playlist: LocalPlaylist, origin: Event) => {
  navigation.openPage(
    {
      path: "/local/playlist",
      query: refToQuery({ kind: "local-playlist", id: playlist.id }),
    },
    { origin, kind: "card", identity: `local-playlist:${playlist.id}` },
  );
};

const openFavourites = (origin: Event) => {
  navigation.openPage(
    { path: "/local/playlist", query: refToQuery({ kind: "local-favourites" }) },
    { origin },
  );
};

const create = async () => {
  const name = newName.value.trim();
  if (!name) return;
  try {
    await localPlaylistCreate(name);
    await local.refreshPlaylists();
    newName.value = "";
    createShow.value = false;
  } catch (err) {
    $message.error(String(err));
  }
};

/**
 * Pick individual audio files straight into `playlist`.
 *
 * One dialog, not two steps: importing a folder and then hunting the songs down
 * in the library is the flow this replaces. The files are indexed (so they get
 * tags, a cover and a stable id) *and* appended, in one command — see
 * `local_source_add_files`.
 */
const addSongs = async (playlist: LocalPlaylist) => {
  try {
    const summary = await local.importFiles(playlist.id);
    if (!summary) return;
    $message.success(
      t("local.scanDone", {
        added: summary.added,
        updated: summary.updated,
        removed: summary.removed,
        failed: summary.failed,
      }),
    );
  } catch (err) {
    $message.error(String(err));
  }
};

const importM3u = async () => {
  try {
    const result = await localPlaylistImportM3u();
    // `null` means the picker was dismissed.
    if (!result) return;
    await local.refreshPlaylists();
    // The missing count is reported rather than hidden: an import that silently
    // drops half a playlist looks like a parsing bug, and the usual cause is
    // simply that those files are not in the library yet.
    if (result.missing > 0) {
      $message.warning(
        t("local.importedPartial", { matched: result.matched, missing: result.missing }),
      );
    } else {
      $message.success(t("local.importedAll", { matched: result.matched }));
    }
  } catch (err) {
    $message.error(String(err));
  }
};

const confirmDelete = (playlist: LocalPlaylist) => {
  $dialog.warning({
    title: t("general.dialog.delete"),
    content: t("local.deletePlaylistQuestion", { name: playlist.name }),
    positiveText: t("general.dialog.delete"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: async () => {
      await localPlaylistDelete(playlist.id);
      await local.refreshPlaylists();
    },
  });
};

onMounted(async () => {
  $setSiteTitle(t("sidebar.localMusic") + " - " + t("local.tab.playlists"));
  isMobilePlatform.value = await isMobile();
  local.refreshPlaylists();
});
</script>

<style lang="scss" scoped>
.local-playlists {
  .toolbar {
    display: flex;
    gap: 10px;
    margin-bottom: 16px;
    flex-wrap: wrap;
  }
  .playlist-list {
    background-color: transparent;
    .badge {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      flex-shrink: 0;
      border-radius: var(--radius-sm);
      background-color: color-mix(in srgb, var(--main-color) 14%, transparent);
      color: var(--main-color);
    }

    :deep(.n-list-item__main) {
      min-width: 0;
    }

    :deep(.n-thing-header__title) {
      font-size: 15px;
      font-weight: 600;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }

    :deep(.n-thing-main__description) {
      margin-top: 2px;
      font-size: 13px;
      line-height: 1.4;
    }

    @media (max-width: 768px) {
      :deep(.n-list-item) {
        padding: 12px 4px;
      }

      :deep(.n-list-item__prefix) {
        margin-right: 12px;
      }

      :deep(.n-list-item__suffix) {
        margin-left: 8px;
      }
    }
  }
}
</style>
