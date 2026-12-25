// Lyric word segmentation (patches Intl.Segmenter; see the module).
import "@/utils/lyrics/segmenter";
import { createApp, watch } from "vue";
import { createPinia } from "pinia";
import { tGlobal, useI18n } from "@/locale";
import { useSafeAreaVars } from "./composables/useSafeAreaVars";
import piniaPluginPersistedstate from "pinia-plugin-persistedstate";

import App from "@/App.vue";
import router from "@/router/index";
import { audioPreheat } from "@/utils/tauri/audio/bridge";
import { isTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import {
  installPlaybackEngine,
  persistPlaybackNow,
  syncNativeResolverConfig,
} from "@/utils/AudioContext";
import { downloadSyncResolverConfig } from "@/utils/library/download";
import { installTauriPinia, startTauriPiniaStores } from "@/utils/tauri/store/piniaPersistence";
import useSettingDataStore, { repairSettingData } from "@/store/settingData";
import useSiteDataStore, { repairSiteData } from "@/store/siteData";
import useUserDataStore from "@/store/userData";
import { loadMusicPersist } from "@/store/musicPersistedData";
import { installExternalLinkInterceptor } from "@/utils/app/openLink";
import { installImageFallbackInterceptor } from "@/utils/ui/imageFallback";
import { installPointerFocusRelease } from "@/utils/ui/pointerFocus";
import { onNcmTransportChange, setNcmTransport, setNcmCookieSource } from "@/utils/ncm/request";
import { markBoot, revealApp } from "@/utils/app/bootCover";

// 全局样式
import "@/style/platform/native-effect.scss";
import "@/style/global.scss";
import "@/style/platform/webkit.scss";
import "@/style/animate.scss";

if ("serviceWorker" in navigator) {
  let pwaMessage: { destroy: () => void } | null = null;
  // 首次安装也会触发下面两个事件（clientsClaim 会接管页面），那不是「更新」。
  // 只有页面加载时已经被某个 SW 控制，之后的事件才说明换了新版本。
  const hadController = Boolean(navigator.serviceWorker.controller);

  // 检测到更新提醒。`updatefound` 在 registration 上，不在 navigator.serviceWorker 上。
  void navigator.serviceWorker.ready.then((registration) => {
    registration.addEventListener("updatefound", () => {
      if (!hadController) return;
      console.info("发现站点更新，正在下载新版本");
      if (typeof $message !== "undefined") {
        pwaMessage = $message.loading(tGlobal("runtime.siteUpdating"), {
          closable: true,
          duration: 0,
        });
      }
    });
  });

  // 更新完成提醒
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return;
    console.info("站点已更新，刷新后生效");
    if (pwaMessage) pwaMessage?.destroy();
    if (typeof $message !== "undefined") {
      $message.info(tGlobal("runtime.siteUpdated"), {
        closable: true,
        duration: 0,
      });
    }
  });
}

/**
 * 启动流程之所以是异步的：Tauri 的 store 后端要经过一次 IPC 才能拿到状态，
 * 而 useI18n() 会同步读 settingData.language、主题也在挂载时就要读到位。
 * 先把托管的 store hydrate 完再挂载，挂载后就不会有状态跳变。
 * Web 环境下 installTauriPinia 直接返回 false，await 只多花一个微任务。
 */
async function bootstrap() {
  markBoot("script");
  installPlaybackEngine();
  const pinia = createPinia();
  pinia.use(piniaPluginPersistedstate);
  // 播放队列存在 IndexedDB（只有异步接口），必须在任何 store 实例化之前预载，
  // 也就早于下面 `.use(router)` 触发的首次导航和守卫。见 store/musicPersistedData。
  await Promise.all([installTauriPinia(pinia), loadMusicPersist()]);
  markBoot("persist");

  // 顺序是硬约束：pinia.use() 在 `app.use(pinia)` 之前只是把插件挂进
  // toBeInstalled 队列（pinia 源码里 `use()` 判的是 `this._a`），要等安装到
  // app 上才真正生效。在这之前实例化 store，persistedstate 不会 hydrate、
  // $tauri 也不会注入——store 会静悄悄停在默认值上。
  // router 不在这里装：`.use(router)` 会立刻触发首次导航和路由守卫，而需要登录的路由
  // （/user/*、日推）在守卫里就请求 /login/status。那一刻下面的内嵌链路和 cookie 来源
  // 还没设置，请求走 remote、不带 cookie，Netease 答「无 profile」，守卫就把用户登出并
  // 清掉 cookie——Tauri 上停在这些页面刷新，每次都掉登录。见下方 `app.use(router)`。
  const app = createApp(App).use(pinia);

  // 持久化层出任何问题都不能让页面白屏。走到这里 persistedstate 已经
  // hydrate 完了（localStorage 那份是同步的），Tauri 层失败只是少了落盘和
  // 跨窗口同步——Web 上更是整段都不该存在。
  try {
    const settingData = useSettingDataStore(pinia);
    const siteData = useSiteDataStore(pinia);
    await startTauriPiniaStores([
      // onHydrated 是版本修复步：Tauri store 文件可能是旧版本写的，而它的
      // $patch 发生在 persistedstate 的 afterHydrate 之后。回调幂等。
      { store: settingData, onHydrated: () => repairSettingData(settingData) },
      { store: siteData, onHydrated: () => repairSiteData(siteData) },
      useUserDataStore(pinia),
    ]);
  } catch (err) {
    console.error("[main] persistence bootstrap failed", err);
  }
  markBoot("stores");

  // NCM 接口链路：必须在 hydrate 之后才知道用户选的是哪条，之后跟随设置变化。
  // Web 环境下 setNcmTransport 自己会退回 remote，不需要在这里分支。
  {
    const settingData = useSettingDataStore(pinia);
    // 内嵌链路必须显式带 cookie（远端链路靠 withCredentials）。store 才是权威副本：
    // 桌面端 userData 落在 Tauri store 文件里，hydrate 只会填回 store，不会重写
    // localStorage 里那个独立的 "cookie" 键——照着 localStorage 读会在已登录的情况下
    // 读到空，而缺 cookie 的 /song/url/v1 不报错，只是安静地返回 30 秒试听片段。
    setNcmCookieSource(() => useUserDataStore(pinia).cookie ?? "");
    setNcmTransport(settingData.ncmTransport);
    // 下载队列活在 Rust 里，所以它拿不到 store——凭据必须推给它。用 watch 而不是
    // 只在启动时推一次：队列会比开启它的那个页面活得更久（Android 上 WebView 被系统
    // 回收是常态），而它没法在需要的时候回头问页面要 cookie。
    if (isTauri()) {
      const userData = useUserDataStore(pinia);
      const pushDownloadConfig = (context: string) => {
        void downloadSyncResolverConfig().catch((err) => {
          console.warn(`[main] could not push download ${context}`, err);
        });
      };
      // 原生播放源解析、下载队列与听歌上报跟随同一条链路；配置是推送式的（planner
      // 与下载队列在 WebView 冻结时仍在运行），设置切换或本地链路异常降级后都要重推。
      onNcmTransportChange(() => {
        syncNativeResolverConfig({ force: true });
        pushDownloadConfig("transport");
      });
      watch(
        () => userData.cookie,
        () => {
          pushDownloadConfig("credentials");
        },
        { immediate: true },
      );
      // 原生解析器、听歌上报、一起听保活与通知栏红心都从 Rust 里的 resolver config 读凭据和音质：
      // 登录后、退出时或切音质/解锁开关后必须立即重推，不能等到下一次 JS 主动切歌。
      watch(
        () => [
          userData.cookie,
          userData.userLogin,
          userData.userData?.userId,
          settingData.songLevel,
          settingData.useUnmServer,
        ],
        () => {
          syncNativeResolverConfig();
        },
        { immediate: true },
      );
      // 音频缓存上限同样活在 Rust 里：启动时推一次，之后跟随设置变化。
      watch(
        () => settingData.audioCacheBudget,
        (bytes) => {
          void import("@/utils/tauri/storage").then((m) =>
            m.storageSetAudioBudget(bytes).catch((err) => {
              console.warn("[main] could not push the audio cache budget", err);
            }),
          );
        },
        { immediate: true },
      );
    }
    watch(
      () => settingData.ncmTransport,
      (mode) => {
        setNcmTransport(mode);
      },
    );
  }

  // 国际化（读 settingData.language，必须在 hydrate 之后）
  useI18n(app);

  useSafeAreaVars();

  // 外链统一出口：Tauri 交给系统浏览器，Web 走新标签页
  installExternalLinkInterceptor();
  installImageFallbackInterceptor();
  installPointerFocusRelease();

  // 链路与 cookie 都就位之后才装 router（首次导航的守卫会用到它们，见上方）。
  app.use(router);
  app.mount("#app");
  markBoot("mount");

  if (isTauri()) {
    // AppHandle::exit gives the page no pagehide; Rust asks for this instead.
    void windowManager.onExitFlushRequested(persistPlaybackNow);
    void audioPreheat().catch((err) => {
      console.warn("[main] native audio preheat failed", err);
    });
  }
}

bootstrap().catch((err) => {
  console.error("[main] bootstrap failed", err);
  // Whatever did mount is more use than a cover that never lifts.
  revealApp();
});
