import { SlideshowRound, SubtitlesRound } from "@vicons/material";
import type { useSettingDataStore } from "@/store";
import { isMobileDevice } from "@/utils/tauri";
import { isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import SettingsSpring from "../SettingsSpring.vue";
import type { SettingsSection } from "../types";

type Setting = ReturnType<typeof useSettingDataStore>;

const closeTaskbarLyricsWhenDisabled = (enabled: unknown) => {
  if (!enabled) windowManager.closeTaskbarLyrics();
};

export const player = (setting: Setting, compact: boolean): SettingsSection => ({
  key: "player",
  label: "setting.sectionPlayer",
  icon: SlideshowRound,
  items: [
    {
      key: "playerStyle",
      label: "setting.playerStyle",
      control: "select",
      options: [
        { label: "setting.cover", value: "cover" },
        { label: "setting.record", value: "record" },
        { label: "setting.immersive", value: "immersive" },
      ],
      // The phone's player has one layout.
      show: () => !compact,
    },
    {
      key: "backgroundImageShow",
      label: "setting.backgroundImageShow",
      control: "select",
      options: [
        { label: "setting.solid", value: "solid" },
        { label: "setting.blur", value: "blur" },
        { label: "setting.eplor", value: "eplor" },
      ],
    },
    {
      key: "toBackground",
      label: "setting.sectionBackground",
      control: "link",
      to: "background",
      show: () => setting.backgroundImageShow !== "solid",
    },
    {
      key: "musicFrequency",
      group: "",
      label: "setting.musicFrequency",
      tip: "setting.musicFrequencyTip",
      control: "switch",
    },
    {
      key: "immersivePlayer",
      label: "setting.immersivePlayer",
      control: "switch",
      dev: true,
    },
    {
      key: "colorType",
      label: "setting.colorType",
      control: "select",
      dev: true,
      show: () => setting.immersivePlayer,
      options: [
        { label: "setting.colorNeutral", value: "neutral" },
        { label: "setting.colorNeutralVariant", value: "neutralVariant" },
        { label: "setting.colorPrimary", value: "primary" },
        { label: "setting.colorSecondary", value: "secondary" },
        { label: "setting.colorTertiary", value: "tertiary" },
      ],
    },
    {
      key: "keepScreenOnLyrics",
      group: "",
      label: "setting.keepScreenOnLyrics",
      control: "switch",
      show: () => isTauri() && isMobileDevice(),
    },
  ],
});

/** The options of the background that is on; the two share the frame rate and the scale. */
export const background = (setting: Setting): SettingsSection => {
  const flowing = () => setting.backgroundImageShow === "eplor";
  const blurred = () => setting.backgroundImageShow === "blur";
  return {
    key: "background",
    label: "setting.sectionBackground",
    parent: "player",
    items: [
      {
        key: "dynamicFlowSpeed",
        label: "setting.dynamicFlowSpeed",
        control: "switch",
        show: flowing,
      },
      {
        key: "dynamicFlowSpeedScale",
        label: "setting.dynamicFlowSpeedScale",
        control: "number",
        min: 0.1,
        step: 0.1,
        show: () => flowing() && setting.dynamicFlowSpeed,
      },
      {
        key: "flowSpeed",
        label: "setting.flowSpeed",
        control: "number",
        min: 0.1,
        step: 0.5,
        show: () => flowing() && !setting.dynamicFlowSpeed,
      },
      {
        key: "blurAmount",
        label: "setting.blurAmount",
        control: "number",
        min: 1,
        max: 100,
        show: blurred,
      },
      {
        key: "contrastAmount",
        label: "setting.contrastAmount",
        control: "number",
        min: 0.1,
        max: 3,
        step: 0.1,
        show: blurred,
      },
      {
        key: "fps",
        group: "setting.groupPerformance",
        label: "setting.backgroundFps",
        tip: "setting.backgroundFpsTip",
        control: "number",
        min: 1,
        max: blurred() ? 60 : undefined,
        unit: "fps",
        show: () => flowing() || blurred(),
      },
      {
        key: "renderScale",
        label: "setting.renderScale",
        control: "number",
        min: 0.1,
        max: blurred() ? 1 : undefined,
        step: 0.1,
        unit: "×",
        show: () => flowing() || blurred(),
      },
      {
        key: "albumImageUrl",
        group: "",
        label: "setting.albumImageUrl",
        control: "text",
        // The player's word for "the song's own cover".
        model: {
          get: () => (setting.albumImageUrl === "none" ? "" : setting.albumImageUrl),
          set: (value) => (setting.albumImageUrl = value || "none"),
        },
        placeholder: "setting.albumImageUrlTip",
        show: flowing,
      },
    ],
  };
};

export const lyrics = (setting: Setting, compact: boolean): SettingsSection => ({
  key: "lyrics",
  label: "setting.sectionLyrics",
  icon: SubtitlesRound,
  items: [
    { key: "showYrc", label: "setting.showYrc", control: "switch", dev: true },
    { key: "showTransl", label: "setting.showTransl", control: "switch" },
    { key: "showRoma", label: "setting.showRoma", control: "switch" },
    {
      key: "showRuby",
      label: "setting.showRuby",
      tip: "setting.showRubyTip",
      control: "switch",
      show: () => setting.showYrc,
    },
    {
      key: "toLyricText",
      group: "",
      label: "setting.sectionLyricText",
      control: "link",
      to: "lyricText",
    },
    {
      key: "toLyricMotion",
      label: "setting.sectionLyricMotion",
      control: "link",
      to: "lyricMotion",
    },
    {
      key: "useTTMLRepo",
      group: "setting.groupLyricSource",
      label: "setting.useTTMLRepo",
      tip: "setting.useTTMLRepoTip",
      keywords: "TTML",
      control: "switch",
      dev: true,
    },
    {
      key: "lyricCreditsMode",
      label: "setting.lyricCreditsMode",
      control: "select",
      options: [
        { label: "setting.lyricCreditsNone", value: "none" },
        { label: "setting.lyricCreditsAuthors", value: "authors" },
        { label: "setting.lyricCreditsSongwriters", value: "songwriters" },
        { label: "setting.lyricCreditsPreferAuthors", value: "preferAuthors" },
        { label: "setting.lyricCreditsPreferSongwriters", value: "preferSongwriters" },
      ],
    },
    {
      key: "lyricTimeOffset",
      label: "setting.lyricOffset",
      tip: "setting.lyricOffsetTip",
      control: "number",
      min: -5000,
      max: 5000,
      step: 100,
      unit: "ms",
    },
    {
      key: "showLyricSetting",
      group: "setting.groupLyricView",
      label: "setting.showLyricSetting",
      control: "switch",
      show: () => !compact,
    },
    {
      key: "lrcMousePause",
      label: "setting.lrcMousePause",
      control: "switch",
      show: () => !compact,
    },
    {
      key: "taskbarLyrics",
      label: "setting.taskbarLyrics",
      control: "switch",
      show: isWindowsTauri,
      onUpdate: closeTaskbarLyricsWhenDisabled,
    },
  ],
});

export const lyricText: SettingsSection = {
  key: "lyricText",
  label: "setting.sectionLyricText",
  parent: "lyrics",
  items: [
    {
      key: "lyricsFontSize",
      label: "setting.lyricsFontSize",
      control: "slider",
      min: 3,
      max: 4,
      step: 0.01,
      marks: {
        3: "setting.lyrics1",
        3.6: "setting.lyrics2",
        4: "setting.lyrics3",
      },
    },
    {
      key: "lyricFont",
      group: "",
      label: "setting.lyricFont",
      control: "select",
      options: [
        { label: "HarmonyOS Sans SC", value: "HarmonyOS Sans SC" },
        { label: "PingFang SC", value: "PingFang SC" },
        { label: "Microsoft YaHei", value: "Microsoft YaHei" },
        { label: "Noto Sans SC", value: "Noto Sans SC" },
        { label: "SF Pro Display", value: "SF Pro Display" },
      ],
    },
    {
      key: "lyricFontWeight",
      label: "setting.lyricFontWeight",
      control: "select",
      options: [
        { label: "setting.fontWeightNormal", value: "normal" },
        { label: "setting.fontWeightMedium", value: "500" },
        { label: "setting.fontWeightBold", value: "bold" },
      ],
    },
    {
      key: "lyricLetterSpacing",
      label: "setting.lyricLetterSpacing",
      control: "select",
      options: [
        { label: "setting.letterSpacingNormal", value: "normal" },
        { label: "setting.letterSpacingTight", value: "-0.05em" },
        { label: "setting.letterSpacingLoose", value: "0.05em" },
      ],
    },
    {
      key: "lyricLineHeight",
      label: "setting.lyricLineHeight",
      control: "number",
      min: 1,
      max: 3,
      step: 0.1,
    },
    {
      key: "lyricsPosition",
      group: "",
      label: "setting.lyricsPosition",
      control: "select",
      options: [
        { label: "setting.positionLeft", value: "left" },
        { label: "setting.positionCenter", value: "center" },
      ],
    },
    {
      key: "lyricsBlock",
      label: "setting.lyricsBlock",
      control: "select",
      options: [
        { label: "setting.blockTop", value: "top" },
        { label: "setting.blockCenter", value: "center" },
      ],
    },
  ],
};

export const lyricMotion = (setting: Setting): SettingsSection => ({
  key: "lyricMotion",
  label: "setting.sectionLyricMotion",
  parent: "lyrics",
  items: [
    { key: "lyricsBlur", label: "setting.lyricsBlur", control: "switch" },
    { key: "hidePassedLines", label: "setting.hidePassedLines", control: "switch" },
    {
      key: "showYrcAnimation",
      label: "setting.showYrcAnimation",
      tip: "setting.showYrcAnimationTip",
      control: "switch",
      show: () => setting.showYrc,
    },
    {
      key: "springParams",
      group: "setting.springParams",
      label: "setting.springParams",
      control: "custom",
      component: SettingsSpring,
      show: () => setting.showYrc,
    },
  ],
});
