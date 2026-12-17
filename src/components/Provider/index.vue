<template>
  <!-- 全局配置组件 -->
  <n-config-provider
    :locale="zhCN"
    :date-locale="dateZhCN"
    :theme="theme"
    :theme-overrides="themeOverrides"
    :breakpoints="{
      xs: 0,
      mb: 480,
      s: 640,
      m: 1024,
      l: 1280,
      xl: 1536,
      xxl: 1920,
    }"
    abstract
    inline-theme-disabled
  >
    <n-global-style />
    <n-loading-bar-provider>
      <n-dialog-provider>
        <n-notification-provider :placement="isMobile ? 'top' : 'top-right'">
          <n-message-provider :max="3" :duration="2000" :placement="isMobile ? 'top' : 'top'">
            <slot></slot>
            <NaiveProviderContent />
            <ConfirmSheet />
          </n-message-provider>
        </n-notification-provider>
      </n-dialog-provider>
    </n-loading-bar-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import ConfirmSheet from "@/components/Common/ConfirmSheet.vue";
import { confirmApi } from "@/utils/ui/confirmSheet";
import {
  zhCN,
  dateZhCN,
  darkTheme,
  useOsTheme,
  useLoadingBar,
  useMessage,
  useNotification,
} from "naive-ui";
import { nextTick } from "vue";
import useSettingDataStore from "@/store/settingData";
import { useDspSettings } from "@/composables/useDspSettings";
import { useAudioOutputSetting } from "@/composables/useAudioOutputSetting";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { isMobileDevice, isTauri, windowManager } from "@/utils/tauri";
import themeColorData from "./themeColor.json";
import { createInterfaceTheme } from "./interfaceTheme";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { revealApp } from "@/utils/app/bootCover";
import { useRouter } from "vue-router";

const setting = useSettingDataStore();
const router = useRouter();
useDspSettings();
useAudioOutputSetting();

const { isMobile } = useResponsiveLayout();
const contrastQuery = window.matchMedia("(prefers-contrast: more)");
const increasedContrast = ref(contrastQuery.matches);
const updateContrast = (event) => (increasedContrast.value = event.matches);
// Popups take their colour from the theme, so it has to know when the material turns opaque.
const transparencyQuery = window.matchMedia("(prefers-reduced-transparency: reduce)");
const reducedTransparency = ref(transparencyQuery.matches);
const updateTransparency = (event) => (reducedTransparency.value = event.matches);
const accentColors = ref(themeColorData.red);
const interfaceTheme = computed(() =>
  createInterfaceTheme(accentColors.value, {
    dark: setting.getSiteTheme === "dark",
    mobile: isMobile.value,
    touch: isTouchOnly(),
    increasedContrast: increasedContrast.value,
    reducedTransparency: reducedTransparency.value,
  }),
);
const osThemeRef = useOsTheme();
const themeOverrides = computed(() => interfaceTheme.value.overrides);

// 明暗切换。Start in the stored theme: a null first render is naive's light theme.
const theme = ref(setting.getSiteTheme === "dark" ? darkTheme : null);
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
let themeReady = false;
let skipNextThemeWatch = false;
let initializingTheme = true;
const usesDesktopTauriShell = isTauri() && !isMobileDevice();
let nativeThemeSyncToken = 0;

const syncNativeWindowTheme = async () => {
  if (!usesDesktopTauriShell) return;

  const token = ++nativeThemeSyncToken;
  const dark = setting.getSiteTheme === "dark";
  await nextTick();
  if (token !== nativeThemeSyncToken) return;
  try {
    await windowManager.setMainWindowEffectTheme(dark);
  } catch (error) {
    console.error("[WindowEffect] Failed to apply the native main-window theme", error);
  }
};

const prefersReducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

const runThemeTransition = (apply, targetTheme = setting.getSiteTheme) => {
  window.dispatchEvent(new Event("gmplayer-cancel-layer-motion"));
  if (!themeReady || prefersReducedMotion()) {
    apply();
    themeReady = true;
    void syncNativeWindowTheme();
    return;
  }

  const root = document.documentElement;

  if (document.startViewTransition) {
    const hasCustomOrigin = root.dataset.themeTransitionOrigin === "custom";
    const x = hasCustomOrigin
      ? Number.parseFloat(root.style.getPropertyValue("--theme-transition-x"))
      : window.innerWidth / 2;
    const y = hasCustomOrigin
      ? Number.parseFloat(root.style.getPropertyValue("--theme-transition-y"))
      : window.innerHeight / 2;
    const safeX = Number.isFinite(x) ? x : window.innerWidth / 2;
    const safeY = Number.isFinite(y) ? y : window.innerHeight / 2;
    const radius = Math.hypot(
      Math.max(safeX, window.innerWidth - safeX),
      Math.max(safeY, window.innerHeight - safeY),
    );
    const currentShellColor = getComputedStyle(root).getPropertyValue("--app-shell-bg").trim();
    const nextShellColor = targetTheme === "dark" ? "#121216" : "#f2f2f4";

    root.style.setProperty("--theme-transition-x", `${safeX}px`);
    root.style.setProperty("--theme-transition-y", `${safeY}px`);
    root.style.setProperty("--theme-transition-radius", `${radius}px`);
    root.style.setProperty(
      "--theme-transition-old-bg",
      currentShellColor || (targetTheme === "dark" ? "#f2f2f4" : "#121216"),
    );
    root.style.setProperty("--theme-transition-new-bg", nextShellColor);
    delete root.dataset.themeTransitionOrigin;
    root.classList.add("theme-view-transition");
    root.classList.add(
      targetTheme === "dark" ? "theme-transition-to-dark" : "theme-transition-to-light",
    );

    const transition = document.startViewTransition(async () => {
      apply();
      await nextTick();
    });
    // The native material is not part of the WebView snapshot. Update it in
    // parallel once the main-frame snapshots are ready so Rust never blocks
    // the transition callback and the sidebar never participates in the mask.
    void transition.ready.then(syncNativeWindowTheme, syncNativeWindowTheme);
    transition.finished.finally(() => {
      root.classList.remove(
        "theme-view-transition",
        "theme-transition-to-dark",
        "theme-transition-to-light",
      );
      root.style.removeProperty("--theme-transition-old-bg");
      root.style.removeProperty("--theme-transition-new-bg");
    });
    return;
  }

  root.classList.add("theme-transitioning");
  requestAnimationFrame(() => {
    apply();
    void syncNativeWindowTheme();
    window.setTimeout(() => {
      root.classList.remove("theme-transitioning");
    }, 260);
  });
};

const applyTheme = () => {
  document.documentElement.dataset.theme = setting.getSiteTheme;
  document.documentElement.style.colorScheme = setting.getSiteTheme;
  // Android paints the window and WebView with this before the next launch's first frame.
  window.AndroidTheme?.set(setting.getSiteTheme === "dark");

  if (setting.getSiteTheme === "light") {
    theme.value = null;
    themeColorMeta?.setAttribute("content", "#f2f2f4");
    setCssVariable("--message-bg", "rgba(255, 255, 255, 0.72)");
    setCssVariable("--message-border", "rgba(0, 0, 0, 0.06)");
    setCssVariable("--acrylic-bg", "rgba(255, 255, 255, 0.45)");
    setCssVariable("--acrylic-border", "rgba(0, 0, 0, 0.04)");
    setCssVariable("--app-shell-bg", "#f2f2f4");
    setCssVariable("--app-shell-rgb", "242, 242, 244");
    setCssVariable("--layout-bg", "#f2f2f4");
    setCssVariable("--content-panel-bg", "#fff");
    setCssVariable("--content-panel-border-base", "rgba(0, 0, 0, 0.12)");
    setCssVariable("--content-panel-edge-shadow", "rgba(0, 0, 0, 0.08)");
    setCssVariable("--content-panel-gradient-overlay", "rgba(255, 255, 255, 0.86)");
    setCssVariable("--content-panel-hero-wash-opacity", "0.16");
    setCssVariable("--content-panel-mid-wash-opacity", "0.075");
    setCssVariable("--content-panel-side-wash-opacity", "0.045");
    setCssVariable("--content-panel-wash-opacity", "0.04");
    setCssVariable(
      "--content-panel-shadow",
      "inset 0 1px 0 rgba(255, 255, 255, 0.72), inset 1px 0 0 rgba(255, 255, 255, 0.28)",
    );
  } else if (setting.getSiteTheme === "dark") {
    theme.value = darkTheme;
    themeColorMeta?.setAttribute("content", "#121216");
    setCssVariable("--message-bg", "rgba(48, 48, 51, 0.72)");
    setCssVariable("--message-border", "rgba(255, 255, 255, 0.08)");
    setCssVariable("--acrylic-bg", "rgba(24, 24, 28, 0.45)");
    setCssVariable("--acrylic-border", "rgba(255, 255, 255, 0.04)");
    setCssVariable("--app-shell-bg", "#121216");
    setCssVariable("--app-shell-rgb", "18, 18, 22");
    setCssVariable("--layout-bg", "#121216");
    setCssVariable("--content-panel-bg", "#18181c");
    setCssVariable("--content-panel-border-base", "rgba(255, 255, 255, 0.14)");
    setCssVariable("--content-panel-edge-shadow", "rgba(0, 0, 0, 0.42)");
    setCssVariable("--content-panel-gradient-overlay", "rgba(24, 24, 28, 0.62)");
    setCssVariable("--content-panel-hero-wash-opacity", "0.42");
    setCssVariable("--content-panel-mid-wash-opacity", "0.18");
    setCssVariable("--content-panel-side-wash-opacity", "0.22");
    setCssVariable("--content-panel-wash-opacity", "0.24");
    setCssVariable(
      "--content-panel-shadow",
      "inset 0 1px 0 rgba(255, 255, 255, 0.08), inset 1px 0 0 rgba(255, 255, 255, 0.035)",
    );
  }
};

const changeTheme = () => {
  runThemeTransition(applyTheme);
};

// The Nav's theme button: `nextMode` is light, dark or system.
const setSiteThemeWithTransition = (nextMode) => {
  if (nextMode === setting.themeMode) return;
  const nextTheme = nextMode === "system" ? (osThemeRef.value ?? setting.theme) : nextMode;
  if (nextTheme === setting.getSiteTheme) {
    // Only the mode changes: nothing to animate, so drop the origin the button left.
    delete document.documentElement.dataset.themeTransitionOrigin;
    setting.setSiteTheme(nextMode);
    return;
  }
  skipNextThemeWatch = true;
  runThemeTransition(() => {
    setting.setSiteTheme(nextMode);
    setting.theme = nextTheme;
    applyTheme();
  }, nextTheme);
};

window.$setSiteThemeWithTransition = setSiteThemeWithTransition;

// 根据系统决定明暗切换
const osThemeChange = (val) => {
  // null is "not reported yet", not light.
  if (!val) return;
  if (setting.themeMode === "system" || setting.themeAuto) {
    setting.themeMode = "system";
    setting.themeAuto = true;
    setting.theme = val === "dark" ? "dark" : "light";
  }
};

const applyThemeMode = (mode) => {
  if (mode === "system") {
    setting.themeAuto = true;
    // Until the WebView reports a scheme, keep the theme resolved last session.
    if (osThemeRef.value) setting.theme = osThemeRef.value === "dark" ? "dark" : "light";
  } else {
    setting.themeAuto = false;
    setting.theme = mode === "dark" ? "dark" : "light";
  }
};

// 配置主题色
const changeThemeColor = (val) => {
  let color = null;
  if (val !== "custom") {
    color = themeColorData[val];
    console.log("当前主题色：" + val, color);
    setting.themeData = color;
  } else {
    color = setting.themeData;
    console.log("当前主题色为自定义：" + val, color);
  }
  accentColors.value = color;
};

// 修改全局颜色
const setCssVariable = (name, value) => {
  document.documentElement.style.setProperty(name, value);
  // document.body.style.setProperty(name, value);
};

watch(
  interfaceTheme,
  ({ variables }) => {
    for (const [name, value] of Object.entries(variables)) setCssVariable(name, value);
  },
  { immediate: true },
);

// 挂载 naive 组件的方法
const setupNaiveTools = () => {
  window.$loadingBar = useLoadingBar(); // 进度条
  window.$notification = useNotification(); // 通知
  window.$message = useMessage(); // 信息
  // 确认框统一走 GlassSheet（ConfirmSheet），与其他面板同一种外观。
  window.$dialog = confirmApi;
};

const NaiveProviderContent = defineComponent({
  setup() {
    setupNaiveTools();
  },
  render() {},
});

// 监听明暗变化
watch(
  () => setting.getSiteTheme,
  () => {
    if (initializingTheme) {
      skipNextThemeWatch = false;
      return;
    }
    if (skipNextThemeWatch) {
      skipNextThemeWatch = false;
      return;
    }
    changeTheme();
  },
);

// 监听系统明暗变化
watch(
  () => osThemeRef.value,
  (val) => {
    logNative(
      "info",
      `[theme] OS scheme now ${val}${initializingTheme ? " (during startup)" : ""}`,
    );
    osThemeChange(val);
  },
);

watch(
  () => setting.themeMode,
  (val) => {
    applyThemeMode(val);
  },
);

watch(
  () => setting.themeAuto,
  (val) => {
    if (val) {
      setting.themeMode = "system";
      osThemeChange(osThemeRef.value);
    } else if (setting.themeMode === "system") {
      setting.themeMode = setting.theme;
    }
  },
);

// 监听主题色变化
watch(
  () => setting.themeType,
  (val) => changeThemeColor(val),
);
watch(
  () => setting.themeData,
  (val) => changeThemeColor(val.label),
);

// In setup, not onMounted: a parent's onMounted runs after all its children have mounted, and
// the shell layers draw var(--app-shell-bg, #fff) with a background-color transition, so a
// style computed before this faded the shell in from white.
logNative(
  "info",
  `[theme] start mode=${setting.themeMode} os=${osThemeRef.value} stored=${setting.theme}`,
);
applyThemeMode(setting.themeMode ?? (setting.themeAuto ? "system" : setting.theme));
applyTheme();
changeThemeColor(setting.themeType);

onMounted(async () => {
  contrastQuery.addEventListener("change", updateContrast);
  transparencyQuery.addEventListener("change", updateTransparency);
  try {
    await syncNativeWindowTheme();
    themeReady = true;
  } finally {
    // Desktop shows the window inside syncNativeWindowTheme, so the fade starts once it is seen,
    // and over the first route rather than an empty shell.
    void router
      .isReady()
      .catch(() => {})
      .then(revealApp);
    await nextTick();
    initializingTheme = false;
  }
});

onBeforeUnmount(() => {
  contrastQuery.removeEventListener("change", updateContrast);
  transparencyQuery.removeEventListener("change", updateTransparency);
  if (window.$setSiteThemeWithTransition === setSiteThemeWithTransition) {
    delete window.$setSiteThemeWithTransition;
  }
});
</script>

<style lang="scss">
@media (prefers-reduced-motion: no-preference) {
  html.theme-view-transition *,
  html.theme-view-transition *::before,
  html.theme-view-transition *::after {
    transition: none !important;
    animation: none !important;
  }

  html.theme-transitioning,
  html.theme-transitioning body,
  html.theme-transitioning #app,
  html.theme-transitioning .n-card,
  html.theme-transitioning .n-layout,
  html.theme-transitioning .n-layout-sider,
  html.theme-transitioning .n-layout-header,
  html.theme-transitioning .n-button,
  html.theme-transitioning .n-input,
  html.theme-transitioning .n-select,
  html.theme-transitioning .n-modal,
  html.theme-transitioning .n-drawer,
  html.theme-transitioning .n-popover {
    transition:
      background-color 240ms cubic-bezier(0.22, 1, 0.36, 1),
      border-color 240ms cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 240ms cubic-bezier(0.22, 1, 0.36, 1),
      color 180ms cubic-bezier(0.22, 1, 0.36, 1) !important;
  }

  html.theme-view-transition::view-transition-old(root),
  html.theme-view-transition::view-transition-new(root) {
    animation: none;
    mix-blend-mode: normal;
  }

  html.theme-view-transition::view-transition-old(root) {
    background-color: var(--theme-transition-old-bg);
  }

  html.theme-view-transition::view-transition-new(root) {
    background-color: var(--theme-transition-new-bg);
  }

  html.theme-transition-to-dark::view-transition-old(root) {
    z-index: 1;
  }

  html.theme-transition-to-dark::view-transition-new(root) {
    z-index: 2;
    animation: theme-circle-reveal 480ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }

  html.theme-transition-to-light::view-transition-old(root) {
    z-index: 2;
    animation: theme-circle-conceal 460ms cubic-bezier(0.4, 0, 0.2, 1) both;
  }

  html.theme-transition-to-light::view-transition-new(root) {
    z-index: 1;
  }
}

@keyframes theme-circle-conceal {
  from {
    clip-path: circle(
      var(--theme-transition-radius) at var(--theme-transition-x) var(--theme-transition-y)
    );
  }

  to {
    clip-path: circle(0 at var(--theme-transition-x) var(--theme-transition-y));
  }
}

@keyframes theme-circle-reveal {
  from {
    clip-path: circle(0 at var(--theme-transition-x) var(--theme-transition-y));
  }

  to {
    clip-path: circle(
      var(--theme-transition-radius) at var(--theme-transition-x) var(--theme-transition-y)
    );
  }
}
</style>
