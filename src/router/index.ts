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
    try {
      const res = await getLoginState();
      if (res.data?.profile && user.userLogin) {
        user.setUserData(res.data.profile);
        if (!Object.keys(user.getUserOtherData).length) {
          user.setUserOtherData();
        }
        return;
      }

      $message.error(
        getLanguageData(localStorage.getItem("cookie") ? "loginExpired" : "needLogin"),
      );
      user.userLogOut();
      // Login sends the user on to where they were going (`LoginView` reads it).
      return { path: "/login", query: { redirect: to.fullPath } };
    } catch (err) {
      $message.error(getLanguageData("requestError"));
      console.error("请求发生错误", err);
      // 查不到登录状态不等于没登录：本地有登录态就放行（页面自己的请求会报错），
      // 没有才去登录页。以前一律跳 /500，网络一抖就进不了「我的」。
      if (user.userLogin) return;
      return { path: "/login", query: { redirect: to.fullPath } };
    }
  }

  if (!Object.keys(user.getUserOtherData).length) user.setUserOtherData();
});

router.afterEach(() => {
  if (routeLoadingBarActive && typeof $loadingBar !== "undefined") $loadingBar.finish();
  routeLoadingBarActive = false;
});

export default router;
