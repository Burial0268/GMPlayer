import { computed, h, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { NIcon, type DropdownOption } from "naive-ui";
import {
  ClosedCaptionRound,
  DownloadRound,
  PictureInPictureAltRound,
  PeopleRound,
  PlaylistAddRound,
  SubtitlesRound,
} from "@vicons/material";
import { musicStore, settingStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { downloadAvailable } from "@/utils/library/download";
import { isLocalSong } from "@/utils/library/localLibrary";
import { openListenTogether } from "@/components/ListenTogether/panel";
import { useLazyModal } from "@/composables/useLazyModal";
import { emit, isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import type { SongData } from "@/store/musicTypes";

const toggleMiniPlayer = async () => {
  const state = await windowManager.getWindowState("mini-player");
  if (state?.exists) windowManager.toggleWindow("mini-player");
  else windowManager.createWindow("mini-player");
};

const toggleDesktopLyrics = async () => {
  const state = await windowManager.getWindowState("desktop-lyrics");
  if (!state?.exists) windowManager.createWindow("desktop-lyrics");
  else if (state.visible) await emit("desktop-lyrics-unlock");
  else windowManager.showWindow("desktop-lyrics");
};

/**
 * The desktop big player's "more" menu: the playing song's own items — add to a playlist and
 * download, as in the mobile sheet (`MobilePlayerMenu`) — and, in the app, its other windows.
 *
 * Bind the sheets in the template, as DataLists does (`defineAsyncComponent`
 * gives no moment at which the instance exists to call into):
 * `<component :is="AddPlaylistSheet" v-if="AddPlaylistSheet" ref="addPlaylistSheetRef" />`
 * `<component :is="DownloadSheet" v-if="DownloadSheet" ref="downloadSheetRef" />`
 */
export const usePlayingSongMenu = () => {
  const { t } = useI18n();
  const music = musicStore();
  const setting = settingStore();
  const navigation = useLayerNavigation();

  const addPlaylist = useLazyModal<{ openAddToPlaylist: (id: SongData["id"]) => void }>(
    () => import("@/components/DataModal/AddPlaylist.vue"),
  );
  const download = useLazyModal<{ openDownloadModal: (song: SongData) => void }>(
    () => import("@/components/DataModal/DownloadSong.vue"),
  );

  const icon = (component: Component) => () =>
    h(NIcon, { size: 18 }, { default: () => h(component) });

  // A local track has no Netease id: nothing to add to a playlist or download.
  const songOptions = computed<DropdownOption[]>(() => {
    const song = music.getPlaySongData;
    const options: DropdownOption[] = [
      { label: t("setting.listenTogether"), key: "together", icon: icon(PeopleRound) },
    ];
    if (!song || isLocalSong(song)) return options;
    options.unshift({ label: t("menu.add"), key: "addToPlaylist", icon: icon(PlaylistAddRound) });
    if (downloadAvailable()) {
      options.push({ label: t("menu.download"), key: "download", icon: icon(DownloadRound) });
    }
    return options;
  });

  const windowOptions = computed<DropdownOption[]>(() => {
    if (!isTauri()) return [];
    const options: DropdownOption[] = [
      { label: t("setting.miniPlayer"), key: "miniPlayer", icon: icon(PictureInPictureAltRound) },
      { label: t("setting.desktopLyrics"), key: "desktopLyrics", icon: icon(SubtitlesRound) },
    ];
    if (setting.taskbarLyrics && isWindowsTauri()) {
      options.push({
        label: t("setting.taskbarLyrics"),
        key: "taskbarLyrics",
        icon: icon(ClosedCaptionRound),
      });
    }
    return options;
  });

  // The divider only when both sides have items.
  const options = computed<DropdownOption[]>(() =>
    songOptions.value.length && windowOptions.value.length
      ? [
          ...songOptions.value,
          { type: "divider", key: "song-options-divider" },
          ...windowOptions.value,
        ]
      : [...songOptions.value, ...windowOptions.value],
  );

  const select = (key: string | number) => {
    const song = music.getPlaySongData;
    if (key === "miniPlayer") void toggleMiniPlayer();
    else if (key === "desktopLyrics") void toggleDesktopLyrics();
    else if (key === "taskbarLyrics") void windowManager.openTaskbarLyrics();
    else if (key === "together") void openListenTogether();
    else if (!song) return;
    else if (key === "addToPlaylist")
      void addPlaylist.open((sheet) => sheet.openAddToPlaylist(song.id));
    else if (key === "download") void download.open((sheet) => sheet.openDownloadModal(song));
  };

  /**
   * The playing track's detail page: `/local/song` by locator for a local file (its negative id
   * means nothing to `/song`), `/song` otherwise.
   */
  const openSongDetail = () => {
    const song = music.getPlaySongData;
    if (!song) return;
    if (isLocalSong(song)) {
      navigation.openPage(
        { path: "/local/song", query: { key: String(song.local!.uri) } },
        { reuse: true },
      );
    } else {
      navigation.openPage({ path: "/song", query: { id: song.id } }, { reuse: true });
    }
  };

  /**
   * An artist link in the player's metadata. A local track's artist comes from its tags and has
   * no Netease id (`localTrackToSongData` gives 0), so it opens the track's local detail page
   * instead of an `/artist?id=0` that loads nothing.
   */
  const openArtist = (artist: { id?: number | string }) => {
    if (isLocalSong(music.getPlaySongData)) {
      openSongDetail();
      return;
    }
    const id = Number(artist?.id);
    if (Number.isFinite(id) && id > 0) navigation.openPage({ path: "/artist", query: { id } });
  };

  return {
    AddPlaylistSheet: addPlaylist.component,
    addPlaylistSheetRef: addPlaylist.instance,
    DownloadSheet: download.component,
    downloadSheetRef: download.instance,
    options,
    select,
    openSongDetail,
    openArtist,
  };
};
