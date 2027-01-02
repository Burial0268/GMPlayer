import { darkTheme, useOsTheme } from "naive-ui";
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import useSettingDataStore from "@/store/settingData";
import { isMobileDevice, isTauri, windowManager } from "@/utils/tauri";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { setRootVariables, shellColors, type SiteTheme } from "./shellColors";
import { announceTheme } from "./themeNotice";
import { runThemeTransition } from "./themeTransition";

type ThemeMode = SiteTheme | "system";

/** Light or dark: from the setting, the system or the Nav's button, on the page and the window. */
export function useSiteTheme() {
  const setting = useSettingDataStore();
  const osTheme = useOsTheme();
  // Start in the stored theme: a null first render is naive's light theme.
  const theme = ref(setting.getSiteTheme === "dark" ? darkTheme : null);
  const colorMeta = document.querySelector('meta[name="theme-color"]');
  const hasNativeWindow = isTauri() && !isMobileDevice();
  let windowSync = 0;
  // Before the first theme is up there is nothing to animate from.
  let ready = false;
  let initializing = true;
  let skipNextWatch = false;

  const syncWindow = async () => {
    if (!hasNativeWindow) return;
    const mine = ++windowSync;
    const dark = setting.getSiteTheme === "dark";
    await nextTick();
    if (mine !== windowSync) return;
    try {
      await windowManager.setMainWindowEffectTheme(dark);
    } catch (error) {
      console.error("[WindowEffect] Failed to apply the native main-window theme", error);
    }
  };

  const apply = () => {
    const site: SiteTheme = setting.getSiteTheme;
    document.documentElement.dataset.theme = site;
    document.documentElement.style.colorScheme = site;
    // Android paints the window and WebView with this before the next launch's first frame.
    window.AndroidTheme?.set(site === "dark");
    theme.value = site === "dark" ? darkTheme : null;
    colorMeta?.setAttribute("content", shellColors[site]["--app-shell-bg"]);
    setRootVariables(shellColors[site]);
  };

  const change = (target: SiteTheme, applyChange = apply) => {
    runThemeTransition({ apply: applyChange, target, animated: ready, syncWindow });
    ready = true;
  };

  const choose = (mode: ThemeMode) => {
    setting.setSiteTheme(mode);
    announceTheme(mode);
  };

  // The Nav's theme button.
  const setWithTransition = (mode: ThemeMode) => {
    if (mode === setting.themeMode) return;
    const next = mode === "system" ? (osTheme.value ?? setting.theme) : mode;
    if (next === setting.getSiteTheme) {
      // Only the mode changes: nothing to animate, so drop the origin the button left.
      delete document.documentElement.dataset.themeTransitionOrigin;
      choose(mode);
      return;
    }
    skipNextWatch = true;
    change(next, () => {
      choose(mode);
      setting.theme = next;
      apply();
    });
  };
  window.$setSiteThemeWithTransition = setWithTransition;

  const followSystem = () => {
    const reported = osTheme.value;
    // null is "not reported yet", not light.
    if (!reported || (setting.themeMode !== "system" && !setting.themeAuto)) return;
    setting.themeMode = "system";
    setting.themeAuto = true;
    setting.theme = reported === "dark" ? "dark" : "light";
  };

  const applyMode = (mode: ThemeMode) => {
    setting.themeAuto = mode === "system";
    // Until the WebView reports a scheme, keep the theme resolved last session.
    const next = mode === "system" ? osTheme.value : mode;
    if (next) setting.theme = next === "dark" ? "dark" : "light";
  };

  watch(
    () => setting.getSiteTheme,
    (target) => {
      const skipped = initializing || skipNextWatch;
      skipNextWatch = false;
      if (!skipped) change(target);
    },
  );
  watch(osTheme, (reported) => {
    logNative(
      "info",
      `[theme] OS scheme now ${reported}${initializing ? " (during startup)" : ""}`,
    );
    followSystem();
  });
  watch(() => setting.themeMode, applyMode);
  watch(
    () => setting.themeAuto,
    (auto) => {
      if (auto) {
        setting.themeMode = "system";
        followSystem();
      } else if (setting.themeMode === "system") {
        setting.themeMode = setting.theme;
      }
    },
  );

  // In setup, not onMounted: a parent's onMounted runs after all its children have mounted, and
  // the shell layers draw var(--app-shell-bg, #fff) with a background-color transition, so a
  // style computed before this faded the shell in from white.
  logNative(
    "info",
    `[theme] start mode=${setting.themeMode} os=${osTheme.value} stored=${setting.theme}`,
  );
  applyMode(setting.themeMode ?? (setting.themeAuto ? "system" : setting.theme));
  apply();

  onBeforeUnmount(() => {
    if (window.$setSiteThemeWithTransition === setWithTransition)
      delete window.$setSiteThemeWithTransition;
  });

  return {
    theme,
    /** Once mounted. `shown` runs as soon as the window has its theme, however that went. */
    start: async (shown: () => void) => {
      try {
        await syncWindow();
        ready = true;
      } finally {
        shown();
        await nextTick();
        initializing = false;
      }
    },
  };
}
