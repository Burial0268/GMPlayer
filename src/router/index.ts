import { createRouter, createWebHistory } from "vue-router";
import type { RouteLocationRaw } from "vue-router";
import routes from "./routes";
import { getLoginState } from "@/api/login";
import { userStore } from "@/store";
import getLanguageData from "@/utils/app/languageData";
import { installLayerNavigation } from "@/utils/navigation";
import type { RootEntry } from "@/utils/navigation/layers";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";

declare module "vue-router" {
  interface RouteMeta {
    title?: string;
    needLogin?: boolean;
    hideLoadingBar?: boolean;
    navigationRoot?: RootEntry;
    navigationFallback?: RootEntry;
    navigationLabel?: string;
    navigationDetail?: "album" | "playlist" | "artist";
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

installLayerNavigation(router);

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
    if (!user.userLogin) return redirectToLogin(to.fullPath);
    // Logged in locally: open the page now (its skeleton covers the load) and verify behind it,
    // instead of holding the navigation for a round trip.
    void verifyLogin();
    return;
  }

  if (!Object.keys(user.getUserOtherData).length) user.setUserOtherData();
});

/** Login sends the user on to where they were going (`LoginView` reads it). */
function redirectToLogin(target: string): RouteLocationRaw {
  $message.error(getLanguageData(localStorage.getItem("cookie") ? "loginExpired" : "needLogin"));
  userStore().userLogOut();
  return { path: "/login", query: { redirect: target } };
}

async function verifyLogin(): Promise<void> {
  const user = userStore();
  try {
    const res = await getLoginState();
    if (res.data?.profile && user.userLogin) {
      user.setUserData(res.data.profile);
      if (!Object.keys(user.getUserOtherData).length) user.setUserOtherData();
      return;
    }
    const current = router.currentRoute.value;
    const target = redirectToLogin(current.fullPath);
    // Only leave a page that needs the session; the user may have moved on already.
    if (current.meta.needLogin) await router.replace(target);
  } catch (err) {
    // 查不到登录状态不等于没登录：本地有登录态就留在页面上，页面自己的请求会报错。
    $message.error(getLanguageData("requestError"));
    console.error("请求发生错误", err);
  }
}

router.afterEach(() => {
  if (routeLoadingBarActive && typeof $loadingBar !== "undefined") $loadingBar.finish();
  routeLoadingBarActive = false;
});

export default router;
