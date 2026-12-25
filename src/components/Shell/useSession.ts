import { onBeforeUnmount, onMounted, watch } from "vue";
import { useI18n } from "vue-i18n";
import { getLoginState, refreshLogin } from "@/api/login";
import { userDailySignin, userYunbeiSign } from "@/api/user";
import { localLibraryStore, musicStore, settingStore, userStore } from "@/store";
import { isTauri } from "@/utils/tauri";

const LOGIN_REFRESH_MS = 3 * 24 * 60 * 60 * 1000;
// 与 ncm-core 对 likelist 的缓存时长一致：更短也只会打在缓存上。
const LIKE_LIST_REFRESH_MS = 2 * 60 * 1000;

const refreshLoginWhenOld = async () => {
  const last = new Date(localStorage.getItem("lastRefreshDate")).getTime();
  if (last && Date.now() - last < LOGIN_REFRESH_MS) return;
  const { code } = await refreshLogin();
  if (code !== 200) {
    console.error("刷新登录失败");
    return;
  }
  localStorage.setItem("lastRefreshDate", new Date().toLocaleDateString());
  console.log("刷新登录成功");
};

/** The account at start-up, and what is the user's own: liked songs and the local library. */
export const useSession = () => {
  const { t } = useI18n();
  const music = musicStore();
  const user = userStore();
  const setting = settingStore();

  const signIn = async () => {
    const today = new Date().toLocaleDateString();
    if (localStorage.getItem("lastSignInDate") === today) return;
    try {
      const results = await Promise.all([userDailySignin(0), userYunbeiSign()]);
      localStorage.setItem("lastSignInDate", today);
      console.log(t("general.message.signInSuccess"), ...results);
      $notification.success({
        content: t("general.message.signInSuccess"),
        meta: t("general.message.signInSuccessDesc"),
        duration: 3000,
      });
    } catch (error) {
      console.error(t("general.message.signInFailed"), error);
      $message.error(t("general.message.signInFailed"));
    }
  };
  window.$signIn = signIn;

  const checkLogin = async () => {
    try {
      const { data } = await getLoginState();
      if (data.profile && user.userLogin) {
        if (setting.autoSignIn) void signIn();
        void refreshLoginWhenOld();
        user.setUserData(data.profile);
        user.setUserOtherData();
        return;
      }
      user.userLogOut();
      if (music.getPlayListMode === "cloud") {
        $message.info(t("other.loginExpired"));
        music.setPlaylists([]);
        music.setPlayListMode("list");
      }
    } catch (err) {
      // 请求失败不等于退出登录：保留本地登录态，留在当前页，只提示。以前这里跳 /500，
      // 接口一抖整个应用就被顶掉。
      console.error(t("general.message.acquisitionFailed"), err);
      $message.error(t("general.message.acquisitionFailed"));
    }
  };

  /**
   * 本地库的来源 / 歌单 / 收藏。必须在启动时拉一次，而不是等用户打开本地页：恢复出来的播放队列里
   * 可能就有本地曲目，`getSongIsLike` 读的是这个 store，没 hydrate 的话通知栏与播放条上的心形会
   * 一律显示未收藏。三个命令都只读内存里的索引，代价可以忽略。
   */
  const loadLocalLibrary = async () => {
    const local = localLibraryStore();
    try {
      await local.hydrate();
      // A queued local row is a snapshot from when it was added, and the queue outlives a re-scan.
      // Re-reading the rows keeps a re-tagged file's title right and its cover pointing at a file
      // that still exists: covers are content-addressed, and an unreferenced one is pruned.
      const { persistData } = music;
      const refreshed = await local.refreshRows(persistData.playlists);
      if (refreshed !== persistData.playlists) persistData.playlists = refreshed;
    } catch (err) {
      console.error("hydrate local library failed", err);
    }
  };

  // 别的设备上收藏 / 取消的歌只能靠回到前台时重拉才看得到。
  const refreshLikes = () => {
    if (document.visibilityState === "visible" && user.userLogin) {
      music.refreshLikeListIfStale(LIKE_LIST_REFRESH_MS);
    }
  };

  onMounted(() => {
    void checkLogin();
    // 启动、登录、换号、退出都要重拉（退出时清空）。
    watch(
      () => (user.userLogin ? user.getUserData?.userId : null),
      () => music.setLikeList(),
      { immediate: true },
    );
    document.addEventListener("visibilitychange", refreshLikes);
    // 桌面端从托盘恢复不触发 visibilitychange（hide() 不改可见性），靠 focus 补上。
    window.addEventListener("focus", refreshLikes);
    if (isTauri()) void loadLocalLibrary();
  });
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", refreshLikes);
    window.removeEventListener("focus", refreshLikes);
  });
};
