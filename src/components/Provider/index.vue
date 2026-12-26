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
    :style-mount-target="styleTarget"
    abstract
    inline-theme-disabled
  >
    <n-global-style />
    <n-loading-bar-provider>
      <n-notification-provider :placement="isMobile ? 'top' : 'top-right'">
        <n-message-provider :max="3" :duration="2000" placement="top">
          <slot></slot>
          <NaiveProviderContent />
          <ConfirmSheet />
        </n-message-provider>
      </n-notification-provider>
    </n-loading-bar-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import ConfirmSheet from "@/components/Common/ConfirmSheet.vue";
import { confirmApi } from "@/utils/ui/confirmSheet";
import { zhCN, dateZhCN, useLoadingBar, useMessage, useNotification } from "naive-ui";
import useSettingDataStore from "@/store/settingData";
import { useDspSettings } from "@/composables/useDspSettings";
import { useAudioOutputSetting } from "@/composables/useAudioOutputSetting";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import themeColorData from "./themeColor.json";
import { createInterfaceTheme } from "./interfaceTheme";
import { setRootVariables } from "./shellColors";
import { styleTarget } from "./styleTarget";
import { useSiteTheme } from "./useSiteTheme";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { revealApp } from "@/utils/app/bootCover";
import { useRouter } from "vue-router";

const setting = useSettingDataStore();
const router = useRouter();
useDspSettings();
useAudioOutputSetting();
const { isMobile } = useResponsiveLayout();

const contrastQuery = window.matchMedia("(prefers-contrast: more)");
const increasedContrast = ref(contrastQuery.matches);
const updateContrast = (event: MediaQueryListEvent) => (increasedContrast.value = event.matches);
// Popups take their colour from the theme, so it has to know when the material turns opaque.
const transparencyQuery = window.matchMedia("(prefers-reduced-transparency: reduce)");
const reducedTransparency = ref(transparencyQuery.matches);
const updateTransparency = (event: MediaQueryListEvent) =>
  (reducedTransparency.value = event.matches);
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
const themeOverrides = computed(() => interfaceTheme.value.overrides);
watch(interfaceTheme, ({ variables }) => setRootVariables(variables), { immediate: true });

const { theme, start } = useSiteTheme();

// 主题色
const changeThemeColor = (name: string) => {
  const colors = name === "custom" ? setting.themeData : themeColorData[name];
  setting.themeData = colors;
  accentColors.value = colors;
};
watch(() => setting.themeType, changeThemeColor);
watch(
  () => setting.themeData,
  ({ label }) => changeThemeColor(label),
);
changeThemeColor(setting.themeType);

// 挂载 naive 组件的方法
const NaiveProviderContent = defineComponent({
  setup() {
    window.$loadingBar = useLoadingBar(); // 进度条
    window.$notification = useNotification(); // 通知
    window.$message = useMessage(); // 信息
    // 确认框统一走 GlassSheet（ConfirmSheet），与其他面板同一种外观。
    window.$dialog = confirmApi;
  },
  render() {},
});

onMounted(() => {
  contrastQuery.addEventListener("change", updateContrast);
  transparencyQuery.addEventListener("change", updateTransparency);
  // Desktop shows the window once it has its theme, so the fade starts once it is seen, and over
  // the first route rather than an empty shell.
  void start(() => {
    void router
      .isReady()
      .catch(() => {})
      .then(revealApp);
  });
});
onBeforeUnmount(() => {
  contrastQuery.removeEventListener("change", updateContrast);
  transparencyQuery.removeEventListener("change", updateTransparency);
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
