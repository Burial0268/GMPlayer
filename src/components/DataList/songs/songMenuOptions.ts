import { h, type Component } from "vue";
import { NIcon, type DropdownOption } from "naive-ui";
import type { ComposerTranslation } from "vue-i18n";
import {
  AddMusic,
  Comments,
  DeleteFour,
  DownloadFour,
  FileMusic,
  LinkTwo,
  ListAdd,
  PlayOne,
  RecordDisc,
  Search,
  Video,
  Voice,
} from "@icon-park/vue-next";
import type { SongData } from "@/store/musicTypes";

export interface SongMenuActions {
  play: () => void;
  playNext: () => void;
  requestSong: () => void;
  addToPlaylist: () => void;
  download: () => void;
  addToLocalPlaylist: (playlistId: string) => void;
  removeFromPlaylist: () => void;
  reveal: () => void;
  openSong: () => void;
  openComments: () => void;
  openVideo: () => void;
  search: () => void;
  openArtist: (id: number) => void;
  openAlbum: () => void;
  matchCloud: () => void;
  deleteCloud: () => void;
  copyId: () => void;
  copyLink: () => void;
  copyPath: () => void;
}

export interface SongMenuContext {
  t: ComposerTranslation;
  song: SongData;
  /** What the list lets its rows do (`utils/library/playlistSource`), or nothing particular. */
  capabilities: Record<string, any> | null;
  canPlayNext: boolean;
  multiRoom: boolean;
  canRequest: boolean;
  loggedIn: boolean;
  /** The cloud disk's own page. */
  inCloud: boolean;
  localPlaylists: { id: string; name: string }[];
  actions: SongMenuActions;
}

const icon =
  (component: Component, theme: "filled" | "outline" = "filled") =>
  () =>
    h(
      NIcon,
      { depth: 2, style: { transform: "translateX(2px)" } },
      { default: () => h(component, { theme }) },
    );

const item = (
  key: string,
  label: string,
  itemIcon: DropdownOption["icon"],
  onClick: () => void,
  show = true,
): DropdownOption => ({ key, label, icon: itemIcon, show, props: { onClick } });

const playbackItems = ({
  t,
  canPlayNext,
  actions,
  multiRoom,
  canRequest,
  song,
}: SongMenuContext) => {
  if (multiRoom) {
    return [
      item(
        "requestSong",
        t("other.listenTogether.addToRoom"),
        icon(AddMusic),
        actions.requestSong,
        canRequest && !song.local?.uri && song.id > 0,
      ),
    ];
  }
  return [
    item("play", t("menu.play"), icon(PlayOne), actions.play),
    item("nextPlay", t("menu.nextPlay"), icon(AddMusic), actions.playNext, canPlayNext),
  ];
};

const libraryItems = (context: SongMenuContext): DropdownOption[] => {
  const { t, song, capabilities, loggedIn, localPlaylists, actions } = context;
  const local = song.local?.uri;
  const allows = (key: string) => (capabilities ? Boolean(capabilities[key]) : !local);
  return [
    item(
      "add",
      t("menu.add"),
      icon(ListAdd),
      actions.addToPlaylist,
      loggedIn && !local && allows("addToNetease"),
    ),
    item(
      "download",
      t("menu.download"),
      icon(DownloadFour),
      actions.download,
      !local && allows("download"),
    ),
    // The only list a local file can go into. A submenu: the playlists are already in memory.
    {
      key: "addLocal",
      label: t("local.addToLocalPlaylist"),
      icon: icon(ListAdd),
      show: Boolean(local && localPlaylists.length),
      children: localPlaylists.map(({ id, name }) => ({
        key: `addLocal-${id}`,
        label: name,
        props: { onClick: () => actions.addToLocalPlaylist(id) },
      })),
    },
    // An automatic collection comes from the files on disk: nothing to remove a track from.
    item(
      "removeLocal",
      t("local.removeFromPlaylist"),
      icon(DeleteFour),
      actions.removeFromPlaylist,
      Boolean(local) && allows("remove") && allows("reorder"),
    ),
    // An Android document has no path to show.
    item(
      "reveal",
      t("menu.revealInFolder"),
      icon(FileMusic, "outline"),
      actions.reveal,
      Boolean(local) && !String(local).startsWith("content://"),
    ),
  ];
};

const discoverItems = ({ t, song, capabilities, actions }: SongMenuContext): DropdownOption[] => {
  const local = song.local?.uri;
  const items = [
    item("songDetail", t("menu.songDetail"), icon(FileMusic, "outline"), actions.openSong),
    item(
      "comment",
      t("menu.comment"),
      icon(Comments, "outline"),
      actions.openComments,
      !local && (capabilities ? Boolean(capabilities.comment) : true),
    ),
    item(
      "mv",
      t("menu.mv"),
      icon(Video, "outline"),
      actions.openVideo,
      !local && Boolean(song.mv && song.mv !== 0),
    ),
    item("search", t("menu.search"), icon(Search, "outline"), actions.search),
  ];
  // A local track's artist and album ids are placeholders with no page behind them.
  if (local) return items;
  for (const artist of song.artist ?? []) {
    if (!(Number(artist?.id) > 0)) continue;
    items.push(
      item(`artist-${artist.id}`, artist.name, icon(Voice), () => actions.openArtist(artist.id)),
    );
  }
  if (Number(song.album?.id) > 0) {
    items.push(item("album", song.album.name, icon(RecordDisc), actions.openAlbum));
  }
  return items;
};

const cloudItems = ({ t, inCloud, actions }: SongMenuContext) => [
  item("match", t("menu.match"), icon(FileMusic), actions.matchCloud, inCloud),
  item("delete", t("menu.delete"), icon(DeleteFour), actions.deleteCloud, inCloud),
];

const copyItems = ({ t, song, actions }: SongMenuContext) => {
  const local = Boolean(song.local?.uri);
  const name = t("general.name.song");
  const link = t("menu.copy", { name, other: t("general.name.link") });
  return [
    item(
      "copyId",
      t("menu.copy", { name, other: "ID" }),
      icon(FileMusic, "outline"),
      actions.copyId,
      !local,
    ),
    item("copy", link, icon(LinkTwo), actions.copyLink, !local),
    item("copyPath", t("menu.copyPath"), icon(LinkTwo), actions.copyPath, local),
  ];
};

/**
 * A song's menu: groups on the first level, so that it fits a small window.
 *
 * A local file has no Netease identity (its id is a hash of its path), so whatever would send that
 * id to the API is left out for it.
 */
export const songMenuOptions = (context: SongMenuContext): DropdownOption[] => {
  const { t } = context;
  const group = (
    key: string,
    label: string,
    groupIcon: DropdownOption["icon"],
    children: DropdownOption[],
  ) => ({ key, label, icon: groupIcon, children });
  return [
    group("playback", t("menu.playback"), icon(PlayOne), playbackItems(context)),
    group("libraryActions", t("menu.libraryActions"), icon(ListAdd), libraryItems(context)),
    group(
      "discoverActions",
      t("menu.discoverActions"),
      icon(Comments, "outline"),
      discoverItems(context),
    ),
    group("cloudActions", t("menu.cloudActions"), icon(FileMusic), cloudItems(context)),
    group("copyActions", t("menu.copyActions"), icon(LinkTwo), copyItems(context)),
  ].filter(({ children }) => children.some((child) => child.show !== false));
};
