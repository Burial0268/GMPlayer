import { createRouter, createWebHistory } from "vue-router";
import type { RouteLocationRaw, RouteRecordNormalized } from "vue-router";
import routes from "./routes";
import { getLoginState } from "@/api/login";
import { userStore } from "@/store";
import { tGlobal } from "@/locale";
import { installLayerNavigation, libraryRoute } from "@/utils/navigation";
import type { RootEntry } from "@/utils/navigation/layers";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";
import { whenIdle } from "@/utils/ui/whenIdle";

declare module "vue-router" {
  interface RouteMeta {
    title?: string;
    needLogin?: boolean;
    hideLoadingBar?: boolean;
    navigationRoot?: RootEntry;
    navigationFallback?: RootEntry;
    navigationLabel?: string;
    navigationDetail?: "album" | "playlist" | "artist" | "song";
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

installLayerNavigation(router);

const preload = ({ components }: RouteRecordNormalized) => {
  const load = components?.default;
  if (typeof load === "function") (load as () => unknown)();
};

// The code of the pages a card or a row opens, and of a phone's main tabs, ahead of the first one.
void router.isReady().then(() =>
  whenIdle(() => {
    const phone = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches;
    for (const record of router.getRoutes()) {
      const { meta, path, redirect } = record;
      if (meta.navigationDetail) preload(record);
      if (!phone || !meta.navigationRoot) continue;
      if (meta.navigationRoot === "library" && path !== libraryRoute()) continue;
      // With the page inside it that it opens on.
      router.resolve(typeof redirect === "string" ? redirect : path).matched.forEach(preload);
    }
  }),
);

let routeLoadingBarActive = false;

// 路由守卫
router.beforeEach(async (to, from): Promise<RouteLocationRaw | void> => {
  if (to.fullPath === from.fullPath) return;
  const user = userStore();
  const showLoadingBar =
    !to.meta.hideLoadingBar &&
    (to.meta.needLogin || !window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches);

  // 开始进度条
  routeLoadingBarActive = showLoadingBar;
  if (showLoadingBar && typeof $loadingBar !== "undefined") $loadingBar.start();

  // 判断是否需要登录
  if (to.meta.needLogin) {
    if (!user.userLogin) {
      // A back or forward is already on the page's entry. Left there, it would send every later back
      // to the login page again.
      const replace = router.options.history.location === to.fullPath;
      return { ...redirectToLogin(to.fullPath), replace };
    }
    // Logged in locally: open the page now (its skeleton covers the load) and verify behind it,
    // instead of holding the navigation for a round trip.
    void verifyLogin();
    return;
  }

  if (!Object.keys(user.getUserOtherData).length) user.setUserOtherData();
});

/** Login sends the user on to where they were going (`useLoginSession` reads it). */
function redirectToLogin(target: string) {
  const user = userStore();
  const hasCookie = Boolean(user.cookie || localStorage.getItem("cookie"));
  $message.error(tGlobal(hasCookie ? "runtime.loginExpired" : "runtime.needLogin"));
  user.userLogOut();
  return { path: "/login", query: { redirect: target } };
}

let verifyLoginPromise: Promise<void> | null = null;

function verifyLogin(): Promise<void> {
  if (verifyLoginPromise) return verifyLoginPromise;
  const user = userStore();
  const cookie = user.cookie;
  const task = (async () => {
    try {
      const res = await getLoginState();
      // The user logged out or switched accounts while this check was in flight.
      if (!user.userLogin || user.cookie !== cookie) return;
      if (res.data?.profile) {
        user.setUserData(res.data.profile);
        if (!Object.keys(user.getUserOtherData).length) user.setUserOtherData();
        return;
      }
      const current = router.currentRoute.value;
      const target = redirectToLogin(current.fullPath);
      // Only leave a page that needs the session; the user may have moved on already.
      if (current.meta.needLogin) await router.replace(target);
    } catch (err) {
      if (!user.userLogin || user.cookie !== cookie) return;
      // 查不到登录状态不等于没登录：本地有登录态就留在页面上，页面自己的请求会报错。
      $message.error(tGlobal("runtime.requestError"));
      console.error("请求发生错误", err);
    } finally {
      if (verifyLoginPromise === task) verifyLoginPromise = null;
    }
  })();
  verifyLoginPromise = task;
  return task;
}

router.afterEach(() => {
  if (routeLoadingBarActive && typeof $loadingBar !== "undefined") $loadingBar.finish();
  routeLoadingBarActive = false;
});

export default router;
