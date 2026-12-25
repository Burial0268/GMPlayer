import { h, type Component } from "vue";
import type { DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { DeleteFour, Editor, Like, LinkTwo, Unlike } from "@icon-park/vue-next";
import { delPlayList, likePlaylist } from "@/api/playlist";
import { likeAlbum } from "@/api/album";
import { userStore, settingStore } from "@/store";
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
    const likeMsg = listType === "playlist" ? t("general.name.playlist") : t("general.name.album");
    const isThereASpace = setting.language === "zh-CN" ? "" : " ";
    const failed = `${likeMsg + isThereASpace}${
      type === 1
        ? t("menu.collection", { name: t("general.dialog.failed") })
        : t("menu.cancelCollection", { name: t("general.dialog.failed") })
    }`;
    try {
      // 两个接口都是 (id, t)。这里原先写成 likeFn(type, id)，参数反了：
      // 请求发出去的是 id=1|2、t=歌单号，收藏/取消收藏从未真正生效过。
      const res = await likeFn(id, type);
      if (res.code === 200) {
        $message.success(
          `${likeMsg + isThereASpace}${
            type === 1
              ? t("menu.collection", { name: t("general.dialog.success") })
              : t("menu.cancelCollection", { name: t("general.dialog.success") })
          }`,
        );
        if (listType === "playlist") {
          user.setUserPlayLists();
        } else {
          user.setUserAlbumLists();
        }
      } else {
        $message.error(failed);
      }
    } catch (err) {
      $message.error(failed);
      console.error(failed, err);
    }
  };

  // 删除歌单
  const toDelPlayList = (data: { id: number; name: string }) => {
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
    const type = listType === "playlist" ? "playlist" : "album";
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
