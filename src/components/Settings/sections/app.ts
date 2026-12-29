import { ColorLensRound, DownloadRound, InfoRound, TuneRound } from "@vicons/material";
import type { useDownloadStore } from "@/store";
import { appInfo } from "@/utils/app/appInfo";
import { openExternalUrl } from "@/utils/app/openLink";
import type { DownloadConfig } from "@/utils/library/download";
import { isMobileDevice } from "@/utils/tauri";
import { isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import SettingsAbout from "../SettingsAbout.vue";
import SettingsAppUpdate from "../SettingsAppUpdate.vue";
import SettingsDownload from "../SettingsDownload.vue";
import SettingsStorage from "../SettingsStorage.vue";
import SettingsTheme from "../SettingsTheme.vue";
import type { SettingsItem, SettingsSection } from "../types";

export const appearance: SettingsSection = {
  key: "appearance",
  label: "setting.sectionAppearance",
  icon: ColorLensRound,
  items: [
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
      key: "themeColors",
      label: "setting.themeType",
      control: "custom",
      component: SettingsTheme,
    },
    {
      key: "bannerShow",
      group: "setting.groupInterface",
      label: "setting.bannerShow",
      control: "switch",
    },
    { key: "bottomLyricShow", label: "setting.bottomLyricShow", control: "switch" },
    {
      key: "taskbarPlaybackProgress",
      label: "setting.taskbarPlaybackProgress",
      control: "switch",
      show: isWindowsTauri,
    },
  ],
};

export const general = (
  compact: boolean,
  changeLanguage: (value: unknown) => void,
): SettingsSection => ({
  key: "general",
  label: "setting.sectionGeneral",
  icon: TuneRound,
  items: [
    {
      key: "language",
      label: "setting.language",
      control: "select",
      options: [
        { label: "简体中文", value: "zh-CN" },
        { label: "English", value: "en" },
      ],
      onUpdate: changeLanguage,
    },
    {
      key: "listClickMode",
      group: "setting.groupInteraction",
      label: "setting.listClickMode",
      control: "select",
      options: [
        { label: "setting.dblclick", value: "dblclick" },
        { label: "setting.click", value: "click" },
      ],
      // A phone plays on a tap either way.
      show: () => !compact,
    },
    { key: "bottomClick", label: "setting.bottomClick", control: "switch" },
    { key: "searchHistory", label: "setting.searchHistory", control: "switch" },
    {
      // The only way back from "remember my choice" in the dialog.
      key: "closeBehavior",
      label: "setting.closeBehavior",
      control: "select",
      show: () => isTauri() && !isMobileDevice(),
      options: [
        { label: "setting.closeBehaviorAsk", value: "ask" },
        { label: "closeDialog.hideToTray", value: "tray" },
        { label: "closeDialog.exit", value: "exit" },
      ],
    },
    {
      key: "autoSignIn",
      group: "setting.groupNetease",
      label: "setting.autoSignIn",
      control: "switch",
    },
    {
      // 桌面/移动端才有内嵌协议层可用；Web 上没有可切换的对象。
      key: "ncmTransport",
      label: "setting.ncmTransport",
      tip: "setting.ncmTransportTip",
      control: "select",
      show: isTauri,
      options: [
        { label: "setting.ncmTransportLocal", value: "local" },
        { label: "setting.ncmTransportRemote", value: "remote" },
      ],
    },
  ],
});

/** Downloads and what is kept on the device, for the app alone. */
export const download = (store: ReturnType<typeof useDownloadStore>): SettingsSection[] => {
  const patch = (config: Partial<DownloadConfig>) => {
    store.patchConfig(config).catch((error) => $message.error(String(error)));
  };
  const kept = <Key extends keyof DownloadConfig>(
    key: Key,
    fallback: DownloadConfig[Key],
  ): SettingsItem["model"] => ({
    get: () => store.settings?.[key] ?? fallback,
    set: (value) => patch({ [key]: value }),
  });
  const template = "{artist} - {title}";

  return [
    {
      key: "download",
      label: "setting.sectionDownload",
      icon: DownloadRound,
      items: [
        {
          key: "downloadFolder",
          group: "setting.groupDownload",
          label: "download.destination",
          control: "custom",
          component: SettingsDownload,
        },
        {
          key: "downloadQuality",
          label: "setting.download.defaultBr",
          control: "select",
          model: kept("defaultBr", 320000),
          options: [
            { label: "general.type.quality.l", value: 128000 },
            { label: "general.type.quality.m", value: 192000 },
            { label: "general.type.quality.h", value: 320000 },
            { label: "general.type.quality.sq", value: 420000 },
            { label: "Hi-Res", value: 999000 },
          ],
        },
        {
          key: "toDownloadOptions",
          label: "setting.sectionDownloadOptions",
          control: "link",
          to: "downloadOptions",
        },
        {
          key: "audioCacheBudget",
          group: "setting.groupCache",
          label: "setting.storage.budget",
          tip: "setting.storage.budgetTip",
          control: "select",
          options: [
            { label: "setting.storage.off", value: 0 },
            ...[256, 512].map((mb) => ({ label: `${mb} MB`, value: mb * 1024 ** 2 })),
            ...[1, 2, 4].map((gb) => ({ label: `${gb} GB`, value: gb * 1024 ** 3 })),
          ],
        },
        {
          key: "toStorage",
          label: "setting.sectionStorage",
          control: "link",
          to: "storage",
        },
      ],
    },
    {
      key: "downloadOptions",
      label: "setting.sectionDownloadOptions",
      parent: "download",
      items: [
        {
          key: "downloadTemplate",
          label: "setting.download.template",
          tip: "setting.download.templateTip",
          control: "text",
          model: {
            get: () => store.settings?.filenameTemplate ?? template,
            set: (value) => patch({ filenameTemplate: value || template }),
          },
          placeholder: template,
        },
        {
          key: "downloadTags",
          group: "setting.groupSaved",
          label: "setting.download.embedTags",
          tip: "setting.download.embedTagsTip",
          control: "switch",
          model: kept("embedTags", true),
        },
        {
          key: "downloadLyric",
          label: "setting.download.writeLyric",
          control: "switch",
          model: kept("writeLyric", true),
        },
        {
          key: "downloadCover",
          label: "setting.download.writeCover",
          control: "switch",
          model: kept("writeCover", false),
        },
        {
          key: "downloadConcurrency",
          group: "setting.groupSpeed",
          label: "setting.download.concurrency",
          control: "number",
          model: kept("concurrency", 3),
          min: 1,
          max: 6,
          step: 1,
        },
        {
          key: "downloadSegments",
          label: "setting.download.segments",
          tip: "setting.download.segmentsTip",
          control: "number",
          model: kept("segments", 4),
          min: 1,
          max: 8,
          step: 1,
        },
      ],
    },
    {
      key: "storage",
      label: "setting.sectionStorage",
      parent: "download",
      items: [
        {
          key: "storageUsage",
          label: "setting.sectionStorage",
          keywords: "cache",
          control: "custom",
          component: SettingsStorage,
        },
      ],
    },
  ];
};

export const about = (resetApp: () => void): SettingsSection => ({
  key: "about",
  label: "setting.sectionAbout",
  icon: InfoRound,
  items: [
    {
      key: "aboutApp",
      label: "setting.sectionAbout",
      keywords: "version",
      control: "custom",
      component: SettingsAbout,
    },
    {
      key: "appUpdate",
      group: "",
      label: "setting.appUpdate",
      control: "custom",
      component: SettingsAppUpdate,
      show: isTauri,
    },
    {
      key: "aboutGithub",
      group: "",
      label: "GitHub",
      control: "link",
      onClick: () => void openExternalUrl(appInfo.github),
    },
    {
      key: "aboutHomepage",
      label: "setting.aboutHomepage",
      control: "link",
      onClick: () => void openExternalUrl(appInfo.home),
    },
    {
      key: "resetApp",
      group: "",
      label: "setting.resetApp",
      tip: "setting.resetAppTip",
      control: "button",
      buttonText: "setting.reset",
      onClick: resetApp,
    },
  ],
});
