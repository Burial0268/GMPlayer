<template>
  <!-- Right-click, long press and the row's ⋯ share one menu: a dropdown at the pointer, or a tray
       for touch and ⋯, with the same options either way. -->
  <ActionMenu
    v-model:show="show"
    manual
    :sheet="asSheet"
    :menu-props="menuProps"
    placement="bottom-start"
    size="large"
    :flip="true"
    :scrollable="true"
    :z-index="Z_CONTEXT_MENU"
    to="body"
    :x="x"
    :y="y"
    :options="options"
    :on-clickoutside="close"
    @select="close"
  >
    <template v-if="sheetSong" #header>
      <div class="sheet-song">
        <img class="sheet-cover" :src="coverUrl(sheetSong.album?.picUrl, 128)" alt="" />
        <div class="sheet-song-text">
          <div class="sheet-song-name text-hidden">{{ sheetSong.name }}</div>
          <div class="sheet-song-artists text-hidden">
            {{ (sheetSong.artist ?? []).map((artist) => artist?.name).join(" / ") }}
          </div>
        </div>
      </div>
    </template>
  </ActionMenu>
  <!-- Each is loaded, and exists, only from its first opening. -->
  <component :is="CloudMatchComponent" v-if="CloudMatchComponent" ref="cloudMatchRef" />
  <component :is="AddPlaylistComponent" v-if="AddPlaylistComponent" ref="addPlaylistRef" />
  <component :is="DownloadSongComponent" v-if="DownloadSongComponent" ref="downloadSongRef" />
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import type { DropdownOption } from "naive-ui";
import type { SongData } from "@/store/musicTypes";
import { setCloudDel } from "@/api/user";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { useLazyModal } from "@/composables/useLazyModal";
import { listenTogetherStore, localLibraryStore, musicStore, userStore } from "@/store";
import { revealInFileManager } from "@/utils/app/openLink";
import { localPlaylistAddTracks } from "@/utils/library/localLibrary";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { copyNeteaseLink, copyText } from "@/utils/ui/copyText";
import { Z_CONTEXT_MENU } from "@/utils/ui/layers";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import { songMenuOptions, type SongMenuActions } from "./songMenuOptions";
import { usePointerMenu } from "./usePointerMenu";
import { useSongLinks } from "./useSongLinks";

const { list, capabilities } = defineProps<{
  /** The list's root: a page opened from the menu grows out of the song's row in it. */
  list: () => HTMLElement | null;
  capabilities: Record<string, any> | null;
}>();
const emit = defineEmits<{
  play: [song: SongData];
  /** Take the song out of the local playlist shown. */
  remove: [song: SongData];
  /** The song is gone from the cloud disk. */
  "cloud-deleted": [song: SongData];
}>();

const { t } = useI18n();
const router = useRouter();
const music = musicStore();
const room = listenTogetherStore();
const user = userStore();
const localLibrary = localLibraryStore();
const { navigation, openSong, openAlbum, openVideo } = useSongLinks(() => list());

const {
  component: AddPlaylistComponent,
  instance: addPlaylistRef,
  open: withAddPlaylist,
} = useLazyModal<{ openAddToPlaylist: (id: SongData["id"]) => void }>(
  () => import("@/components/DataModal/AddPlaylist.vue"),
);
const {
  component: DownloadSongComponent,
  instance: downloadSongRef,
  open: withDownloadSong,
} = useLazyModal<{ openDownloadModal: (song: SongData) => void }>(
  () => import("@/components/DataModal/DownloadSong.vue"),
);
const {
  component: CloudMatchComponent,
  instance: cloudMatchRef,
  open: withCloudMatch,
} = useLazyModal<{ openCloudMatch: (song: SongData) => void }>(
  () => import("@/components/DataModal/CloudMatch.vue"),
);

const MENU_CLASS = "data-list-context-dropdown";
const menuProps = () => ({ class: MENU_CLASS });
const { show, x, y, open: openAt, close } = usePointerMenu(MENU_CLASS);
const options = shallowRef<DropdownOption[] | null>(null);
/** Tray or dropdown for this opening; the song the tray's header shows. */
const asSheet = ref(false);
const sheetSong = shallowRef<SongData | null>(null);

watch(() => router.currentRoute.value.fullPath, close);

/** Rust owns local playlists and answers with what is there, so there is nothing to reconcile. */
const addToLocalPlaylist = async (playlistId: string, song: SongData) => {
  try {
    const added = await localPlaylistAddTracks(playlistId, [song.local!.uri]);
    await localLibrary.refreshPlaylists();
    $message.success(t("local.added", { count: added }));
  } catch (err) {
    $message.error(String(err));
  }
};

const reveal = async (song: SongData) => {
  try {
    await revealInFileManager(song.local!.uri);
  } catch (err) {
    console.error("reveal local file failed", err);
    $message.error(t("general.message.notSupported"));
  }
};

const deleteFromCloud = async (song: SongData) => {
  const { code } = await setCloudDel(song.id);
  if (code !== 200) {
    $message.error(t("general.message.deleteFailure"));
    return;
  }
  $message.success(t("general.message.deleteSuccess"));
  emit("cloud-deleted", song);
};

const confirmCloudDelete = (song: SongData) => {
  $dialog.warning({
    title: t("general.dialog.delete"),
    content: t("menu.deleteQuestion", { name: song.name }),
    positiveText: t("general.dialog.delete"),
    negativeText: t("general.dialog.cancel"),
    // Not returned: the dialog closes at once, without waiting for the answer.
    onPositiveClick: () => void deleteFromCloud(song),
  });
};

const download = (song: SongData) => withDownloadSong((modal) => modal.openDownloadModal(song));

const actionsFor = (song: SongData): SongMenuActions => ({
  play: () => emit("play", song),
  playNext: () => music.addSongToNext(song),
  requestSong: () => void room.requestMultiSong(song.id),
  addToPlaylist: () => void withAddPlaylist((modal) => modal.openAddToPlaylist(song.id)),
  download: () => void download(song),
  addToLocalPlaylist: (playlistId) => void addToLocalPlaylist(playlistId, song),
  removeFromPlaylist: () => emit("remove", song),
  reveal: () => void reveal(song),
  openSong: () => openSong(song),
  openComments: () => navigation.openPage(`/comment?id=${song.id}`),
  openVideo: () => openVideo(song),
  search: () => router.push({ path: "/search/songs", query: { keywords: song.name, page: 1 } }),
  openArtist: (id) => navigation.openPage(`/artist/songs?id=${id}`),
  openAlbum: () => openAlbum(song),
  matchCloud: () => void withCloudMatch((modal) => modal.openCloudMatch(song)),
  deleteCloud: () => confirmCloudDelete(song),
  copyId: () => void copyText(song.id),
  copyLink: () => void copyNeteaseLink("song", song.id),
  copyPath: () => void copyText(song.local!.uri),
});

/** `event` for a right-click or a long press; without one (the row's ⋯) it is a tray. */
const open = (event: MouseEvent | null, song: SongData) => {
  event?.preventDefault();
  const sheet = !event || isTouchContextMenu(event);
  void openAt(sheet ? null : event, () => {
    options.value = songMenuOptions({
      t,
      song,
      capabilities,
      multiRoom: room.isMultiRoom,
      canRequest: !!(
        room.multi?.status.canAdd &&
        !room.multi.busy &&
        room.multi.status.addAfter <= Date.now()
      ),
      canPlayNext: !(music.getPersonalFmMode || music.getPlaySongData?.id === song.id),
      loggedIn: Boolean(user.userLogin),
      inCloud: router.currentRoute.value.name === "user-cloud",
      localPlaylists: localLibrary.playlists,
      actions: actionsFor(song),
    });
    asSheet.value = sheet;
    if (sheet) sheetSong.value = song;
  });
};

defineExpose({ open, download });
</script>
