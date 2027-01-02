import { onActivated, onDeactivated, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useContentPanelAccent } from "@/composables/useContentPanelAccent";
import { onPlaylistChanged, type PlaylistChange } from "@/utils/library/playlistMutations";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { fetchPlaylistDetail } from "@/utils/ncm/projectedRequest";
import { createPendingDelta, renumber, rowId, trackIdsOf } from "./playlistRows";
import { HYDRATE_CHUNK, usePlaylistTracks } from "./usePlaylistTracks";

export interface PlaylistDetail {
  id: number;
  name: string;
  coverImgUrl: string;
  creator: { nickname: string };
  description?: string;
  tags?: string[];
  createTime?: number;
  updateTime?: number;
}

/** 等网易把写入落盘。太短会拿到旧列表，太长则总数看着不对。 */
const RECONCILE_DELAY_MS = 1200;
/** 超过这个次数还对不上，更可能是我们猜错了，而不是服务端慢 —— 以服务端为准。 */
const MAX_RECONCILE_ATTEMPTS = 3;
/**
 * 回到本页时，隔多久就重新问一次服务端。等于 ncm-core 的 `TTL_LIST`：更短的话请求必中缓存，什么都
 * 不会变。
 */
const REVALIDATE_AFTER_MS = 5 * 60 * 1000;

/**
 * 一个歌单：详情、曲目，以及和服务端对账。
 *
 * 写入之后先就地改（无请求、无闪烁），再安静对账，补上只有服务端知道的插入位置和真实总数。顺序不能
 * 反：紧跟着写入拉回来的可能还是旧列表，会把刚删掉的行放回来。来龙去脉见 LESSONS 的「A playlist
 * write has to reach three layers」和「A reconcile must not be answerable from a held response」。
 */
export const usePlaylist = () => {
  const { t } = useI18n();
  const { applyContentPanelAccent } = useContentPanelAccent();
  const tracks = usePlaylistTracks();
  const pending = createPendingDelta();

  const detail = ref<PlaylistDetail | null>(null);
  const total = ref(0);
  const failed = ref(false);

  let playlistId = 0;
  /** 页面在 keep-alive 里没有被藏起来。 */
  let active = true;
  /** 上一次**向服务端问**的时刻，不是收到答案的时刻：首次激活时首屏请求还在路上。 */
  let askedAt = 0;
  let attempts = 0;
  /** 有一次对账因为页面不可见（或失败）而没做，回到本页时补上。 */
  let owed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const reconcileSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void reconcile();
    }, RECONCILE_DELAY_MS);
  };

  /** 丢掉未对完账的增删和排队中的对账：接下来是一次权威读取。 */
  const forget = () => {
    pending.clear();
    attempts = 0;
    owed = false;
    clearTimeout(timer);
    timer = undefined;
  };

  /** 重新拉取 manifest 与详情，不显示 loading、不回顶。必须 `fresh`：缓存答不了「认没认账」。 */
  const reconcile = async () => {
    if (!playlistId) return;
    if (!active) {
      owed = true;
      return;
    }
    const own = tracks.currentToken();
    attempts += 1;
    askedAt = Date.now();
    try {
      const playlist = (await fetchPlaylistDetail(playlistId, { fresh: true }))?.playlist;
      if (!playlist || !tracks.isCurrent(own)) return;
      const ids = trackIdsOf(playlist);
      if (!pending.settle(ids)) {
        // 还没落盘：保住本地这份，稍后再问。总数也不能覆盖，否则数字会跳。
        if (attempts < MAX_RECONCILE_ATTEMPTS) return reconcileSoon();
        pending.clear();
      }
      attempts = 0;
      owed = false;
      total.value = playlist.trackCount ?? ids.length;
      detail.value = playlist;
      await tracks.adopt(ids, own);
    } catch (err) {
      owed = true;
      console.error("[playlist] quiet reconcile failed", err);
    }
  };

  /** 取歌单详情 + manifest，并备好至少 `minRows` 行。 */
  const load = async (id: number, minRows = 0) => {
    const own = tracks.reset(id);
    playlistId = id;
    failed.value = false;
    detail.value = null;
    forget();
    askedAt = Date.now();
    try {
      const playlist = (await fetchPlaylistDetail(id))?.playlist;
      if (!tracks.isCurrent(own)) return;
      if (!playlist) {
        failed.value = true;
        if (active) $message.error(t("general.message.acquisitionFailed"));
        return;
      }
      total.value = playlist.trackCount;
      detail.value = playlist;
      applyContentPanelAccent(getCoverUrl(playlist.coverImgUrl, 256));
      if (active) $setSiteTitle(playlist.name + " - " + t("general.name.playlist"));
      tracks.seed(playlist);
      void tracks.hydrateUntil(Math.max(minRows, HYDRATE_CHUNK));
      // 上面那份可能来自缓存（5min TTL / 24h stale），在别处加进来的歌要再问一次才看得到。
      void reconcile();
    } catch (err) {
      if (!tracks.isCurrent(own)) return;
      failed.value = true;
      console.error(t("general.message.acquisitionFailed"), err);
      if (!active) return;
      $setSiteTitle(t("general.name.playlist"));
      $message.error(t("general.message.acquisitionFailed"));
    }
  };

  /** 只刷新详情文案（刚改完歌单信息），不动曲目。 */
  const refreshDetail = async () => {
    const own = tracks.currentToken();
    try {
      const playlist = (await fetchPlaylistDetail(playlistId, { fresh: true }))?.playlist;
      if (playlist && tracks.isCurrent(own)) detail.value = playlist;
    } catch (err) {
      console.error("[playlist] detail refresh failed", err);
    }
  };

  const onChange = (change: PlaylistChange) => {
    if (!playlistId || change.playlistId !== playlistId) return;
    if (change.kind === "meta") return void refreshDetail();

    const { added = [], addedIds = [], removedIds = [] } = change;
    attempts = 0;
    // 说不清增删了什么（例如 fm_trash）就只对账，不猜。
    if (added.length || addedIds.length || removedIds.length) {
      const newIds = [...added.map(rowId), ...addedIds];
      pending.note(newIds, removedIds);
      total.value = Math.max(0, total.value + newIds.length - removedIds.length);
      // manifest 也要改：它是总高度和后续分块的依据。
      const gone = new Set(removedIds);
      const kept = tracks.manifest.value.filter((id) => !gone.has(id));
      const present = new Set(kept);
      tracks.manifest.value = [...newIds.filter((id) => !present.has(id)), ...kept];
      tracks.rows.value = renumber(pending.apply(tracks.rows.value, added as any[]));
    }
    reconcileSoon();
  };

  let unsubscribe: (() => void) | undefined;
  onMounted(() => {
    unsubscribe = onPlaylistChanged(onChange);
  });
  onActivated(() => {
    active = true;
    // 再次进入同一个歌单不会重载（见 PlayListView 的路由 watch），所以由这里补问。
    if (!detail.value || timer) return;
    if (!owed && Date.now() - askedAt < REVALIDATE_AFTER_MS) return;
    attempts = 0;
    void reconcile();
  });
  onDeactivated(() => {
    active = false;
  });
  onUnmounted(() => {
    unsubscribe?.();
    clearTimeout(timer);
  });

  return { detail, total, failed, tracks, load, isActive: () => active };
};
