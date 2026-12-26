import { tGlobal } from "@/locale";

const messages = () => (typeof $message === "undefined" ? null : $message);

/** Web build: tells of a new version of the site, once it downloads and once it is in place. */
export const announceSiteUpdates = (): void => {
  if (!("serviceWorker" in navigator)) return;
  const { serviceWorker } = navigator;
  // 首次安装也会触发下面两个事件（clientsClaim 会接管页面），那不是「更新」。
  // 只有页面加载时已经被某个 SW 控制，之后的事件才说明换了新版本。
  if (!serviceWorker.controller) return;
  let downloading: { destroy: () => void } | null = null;

  // `updatefound` 在 registration 上，不在 navigator.serviceWorker 上。
  void serviceWorker.ready.then((registration) => {
    registration.addEventListener("updatefound", () => {
      console.info("发现站点更新，正在下载新版本");
      downloading =
        messages()?.loading(tGlobal("runtime.siteUpdating"), { closable: true, duration: 0 }) ??
        null;
    });
  });
  serviceWorker.addEventListener("controllerchange", () => {
    console.info("站点已更新，刷新后生效");
    downloading?.destroy();
    messages()?.info(tGlobal("runtime.siteUpdated"), { closable: true, duration: 0 });
  });
};
