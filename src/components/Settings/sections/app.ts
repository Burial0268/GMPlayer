import { ColorLensRound, TuneRound, BuildRound, DownloadRound, InfoRound } from "@vicons/material";
import { isTauri } from "@/utils/tauri/core/runtime";
import SettingsAbout from "../SettingsAbout.vue";
import SettingsAppUpdate from "../SettingsAppUpdate.vue";
import SettingsDownload from "../SettingsDownload.vue";
import SettingsStorage from "../SettingsStorage.vue";
import SettingsTheme from "../SettingsTheme.vue";
import type { SettingsSection } from "../types";

export const appearance = (changeLanguage: (value: unknown) => void): SettingsSection => ({
  key: "appearance",
  label: "setting.sectionAppearance",
  icon: ColorLensRound,
  searchText: "setting.themeType setting.language setting.theme",
  items: [
    {
      key: "themeColors",
      group: "setting.groupTheme",
      label: "setting.themeType",
      tip: "setting.themeTypeTip",
      control: "custom",
      component: SettingsTheme,
    },
    {
      key: "themeMode",
      label: "setting.theme",
      control: "select",
      options: [
        { label: "nav.avatar.light", value: "light" },
        { label: "nav.avatar.dark", value: "dark" },
        { label: "setting.themeModeSystem", value: "system" },
      ],
    },
    {
      key: "language",
      group: "setting.groupInterface",
      label: "setting.language",
      control: "select",
      options: [
        { label: "🇨🇳 简体中文", value: "zh-CN" },
        { label: "🇬🇧 English", value: "en" },
      ],
      onUpdate: changeLanguage,
    },
  ],
});

export const general: SettingsSection = {
  key: "general",
  label: "setting.sectionGeneral",
  icon: TuneRound,
  searchText: "setting.bannerShow setting.searchHistory setting.bottomLyricShow",
  items: [
    {
      key: "autoSignIn",
      group: "setting.groupContent",
      label: "setting.autoSignIn",
      tip: "setting.autoSignInTip",
      control: "switch",
    },
    { key: "bannerShow", label: "setting.bannerShow", control: "switch" },
    {
      key: "listClickMode",
      label: "setting.listClickMode",
      tip: "setting.listClickModeTip",
      control: "select",
      options: [
        { label: "setting.dblclick", value: "dblclick" },
        { label: "setting.click", value: "click" },
      ],
    },
    { key: "searchHistory", label: "setting.searchHistory", control: "switch" },
    {
      key: "bottomLyricShow",
      group: "setting.groupBars",
      label: "setting.bottomLyricShow",
      tip: "setting.bottomLyricShowTip",
      control: "switch",
    },
    {
      key: "bottomClick",
      label: "setting.bottomClick",
      tip: "setting.bottomClickTip",
      control: "switch",
    },
    {
      key: "showLyricSetting",
      label: "setting.showLyricSetting",
      tip: "setting.showLyricSettingTip",
      control: "switch",
    },
    {
      key: "sidebarCollapsed",
      label: "setting.sidebarCollapsed",
      tip: "setting.sidebarCollapsedTip",
      control: "switch",
    },
  ],
};

export const download: SettingsSection = {
  key: "download",
  label: "setting.sectionDownload",
  icon: DownloadRound,
  searchText: "download folder directory quality 下载 目录 音质 并发",
  items: [
    {
      key: "downloadSettings",
      label: "setting.download.title",
      tip: "setting.download.tip",
      control: "custom",
      component: SettingsDownload,
    },
  ],
};

export const system: SettingsSection = {
  key: "system",
  label: "setting.sectionSystem",
  icon: BuildRound,
  searchText: "setting.appUpdate setting.resetApp setting.storage.title cache 缓存 存储 清理",
  items: [
    {
      key: "storageSettings",
      label: "setting.storage.title",
      tip: "setting.storage.tip",
      control: "custom",
      component: SettingsStorage,
      show: () => isTauri(),
    },
    {
      key: "appUpdate",
      group: "",
      label: "setting.appUpdate",
      tip: "setting.appUpdateTip",
      control: "custom",
      component: SettingsAppUpdate,
      show: () => isTauri(),
    },
    {
      key: "resetApp",
      group: "",
      label: "setting.resetApp",
      tip: "setting.resetAppTip",
      control: "button",
      buttonText: "general.name.restore",
      buttonType: "error",
    },
  ],
};

export const about: SettingsSection = {
  key: "about",
  label: "setting.sectionAbout",
  icon: InfoRound,
  searchText: "setting.aboutTitle setting.aboutVersion setting.aboutSystem version about",
  items: [
    {
      key: "aboutApp",
      label: "setting.aboutTitle",
      tip: "setting.aboutTip",
      control: "custom",
      component: SettingsAbout,
    },
  ],
};
