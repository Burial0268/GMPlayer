import { computed, reactive, type Component } from "vue";
import { useI18n } from "vue-i18n";
import {
  CalendarThirty,
  CloudStorage,
  FindOne,
  FolderMusic,
  HomeTwo,
  MusicList,
  RecordDisc,
  Voice,
} from "@icon-park/vue-next";
import { userStore } from "@/store";
import { isTauri } from "@/utils/tauri/core/runtime";

export type NavSection = "library" | "own" | "liked";

export type NavItem =
  | { type: "route"; key: string; to: string; icon: Component; label: string }
  | { type: "playlist"; key: string; id: number; cover: string; name: string }
  | { type: "divider" | "skeleton"; key: string }
  | { type: "section"; key: string; section: NavSection; label: string; canCreate: boolean }
  | { type: "empty"; key: string; label: string };

/** The sidebar's rows, wide and folded: folded, a section's title is a divider. */
export const useNavItems = () => {
  const { t } = useI18n();
  const user = userStore();
  const open = reactive<Record<NavSection, boolean>>({ library: true, own: true, liked: true });

  const route = (key: string, to: string, icon: Component, label: string): NavItem => ({
    type: "route",
    key,
    to,
    icon,
    label,
  });
  const playlists = (section: NavSection, list: { id: number; cover: string; name: string }[]) =>
    list.map(
      ({ id, cover, name }): NavItem => ({
        type: "playlist",
        key: `${section}-${id}`,
        id,
        cover,
        name,
      }),
    );

  const build = (folded: boolean): NavItem[] => {
    const head = (section: NavSection, label: string): NavItem =>
      folded
        ? { type: "divider", key: `divider-${section}` }
        : {
            type: "section",
            key: `section-${section}`,
            section,
            label,
            canCreate: section === "own",
          };

    const items = [
      route("home", "/", HomeTwo, t("nav.home")),
      route("discover", "/discover", FindOne, t("nav.discover")),
    ];
    // Before the login gate on purpose: an imported folder is not the account's, so requiring a
    // Netease session to reach it would be wrong — and on mobile this is the destination the bottom
    // bar falls back to when signed out.
    if (isTauri()) items.push(route("local", "/local", FolderMusic, t("sidebar.localMusic")));
    if (!user.userLogin) return items;

    items.push(route("dailySongs", "/dailySongs", CalendarThirty, t("sidebar.dailySongs")));
    items.push(head("library", t("sidebar.library")));
    if (open.library) {
      items.push(
        route("library-playlists", "/user/playlists", MusicList, t("sidebar.playlists")),
        route("library-album", "/user/album", RecordDisc, t("sidebar.albums")),
        route("library-artists", "/user/artists", Voice, t("sidebar.artists")),
        route("library-cloud", "/user/cloud", CloudStorage, t("sidebar.cloud")),
      );
    }

    const { isLoading, own, like } = user.getUserPlayLists;
    items.push(head("own", t("sidebar.myPlaylists")));
    if (open.own) {
      if (isLoading) {
        for (const n of [1, 2, 3]) items.push({ type: "skeleton", key: `own-skeleton-${n}` });
      } else if (own.length) {
        items.push(...playlists("own", own));
      } else if (!folded) {
        items.push({ type: "empty", key: "own-empty", label: t("sidebar.noPlaylists") });
      }
    }

    if (like.length) {
      items.push(head("liked", t("sidebar.likedPlaylists")));
      if (open.liked) items.push(...playlists("liked", like));
    }
    return items;
  };

  return { open, wide: computed(() => build(false)), folded: computed(() => build(true)) };
};
