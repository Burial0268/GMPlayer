import { h, type Component } from "vue";
import type { DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { DeleteFour, Editor, Like, LinkTwo, Unlike } from "@icon-park/vue-next";
import { delPlayList, likePlaylist } from "@/api/playlist";
import { likeAlbum } from "@/api/album";
import { userStore, settingStore } from "@/store";
import { buildLikeMessage } from "@/utils/ui/buildLikeMessage";
import { copyNeteaseLink } from "@/utils/ui/copyText";
import { renderIcon } from "@/utils/ui/renderIcon";

/**
 * What a playlist or album right-click menu does, shared by the grid cards (`CoverLists`) and the
 * desktop sidebar so both menus behave the same. `listType` is `CoverLists`' own: "playlist",
 * "album" or "topList".
 */
export function usePlaylistActions() {
  const { t } = useI18n();
  const user = userStore();
  const setting = settingStore();

  // 判断收藏还是取消（true = 还没收藏，菜单给“收藏”）
  const isLikeOrDislike = (listType: string, id: number) => {
    if (listType === "playlist") {
      return !user.getLikedPlayListIds.has(Number(id));
    }
    if (listType === "album") {
      return !user.getUserAlbumIds.has(Number(id));
    }
    return true;
  };

  // 收藏/取消收藏
  const toChangeLike = async (listType: string, id: number) => {
    const type = isLikeOrDislike(listType, id) ? 1 : 2;
    const likeFn = listType === "playlist" ? likePlaylist : likeAlbum;
    const name = t(listType === "playlist" ? "general.name.playlist" : "general.name.album");
    const failed = buildLikeMessage(t, name, type, "failed", setting.language);
    try {
      // 两个接口都是 (id, t)，和 likeArtist 的 (t, id) 相反。
      const res = await likeFn(id, type);
      if (res.code !== 200) return void $message.error(failed);
      $message.success(buildLikeMessage(t, name, type, "success", setting.language));
      if (listType === "playlist") user.setUserPlayLists();
      else user.setUserAlbumLists();
    } catch (err) {
      $message.error(failed);
      console.error(failed, err);
    }
  };

  // 删除歌单
  const toDelPlayList = (data: { id: number; name: string }, onDeleted?: () => void) => {
    if (data.id === user.getUserPlayLists?.own[0].id) {
      $message.warning(t("menu.unableToDelete"));
      return false;
    }
    $dialog.warning({
      title: t("general.dialog.delete"),
      content: t("menu.delQuestion", {
        name: data.name,
      }),
      positiveText: t("general.dialog.delete"),
      negativeText: t("general.dialog.cancel"),
      onPositiveClick: () => {
        delPlayList(data.id).then((res) => {
          if (res.code === 200) {
            $message.success(t("general.message.deleteSuccess"));
            user.setUserPlayLists();
            onDeleted?.();
          }
        });
      },
    });
  };

  /** `onEdit` is given for a playlist of one's own, which can be deleted as well. */
  const menuOptions = (
    listType: string,
    item: { id: number; name: string },
    {
      onEdit,
      canLike,
      icon = (component) => renderIcon(h(component)),
    }: { onEdit?: () => void; canLike: boolean; icon?: (icon: Component) => () => any },
  ): DropdownOption[] => {
    // A toplist is a playlist.
    const type = listType === "album" ? "album" : "playlist";
    const name = t(`general.name.${type}`);
    const uncollected = isLikeOrDislike(listType, item.id);
    return [
      {
        key: "update",
        label: t("menu.update"),
        show: Boolean(onEdit),
        icon: icon(Editor),
        props: { onClick: onEdit },
      },
      {
        key: "del",
        label: t("menu.del"),
        show: Boolean(onEdit),
        icon: icon(DeleteFour),
        props: { onClick: () => toDelPlayList(item) },
      },
      {
        key: "like",
        label: t(uncollected ? "menu.collection" : "menu.cancelCollection", { name }),
        show: canLike,
        icon: icon(uncollected ? Like : Unlike),
        props: { onClick: () => toChangeLike(listType, item.id) },
      },
      {
        key: "copy",
        label: t("menu.copy", { name, other: t("general.name.link") }),
        icon: icon(LinkTwo),
        props: { onClick: () => copyNeteaseLink(type, item.id) },
      },
    ];
  };

  return { isLikeOrDislike, toChangeLike, toDelPlayList, menuOptions };
}
