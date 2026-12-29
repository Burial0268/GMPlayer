import { SlideshowRound, SubtitlesRound } from "@vicons/material";
import type { useSettingDataStore } from "@/store";
import { isMobileDevice } from "@/utils/tauri";
import { isTauri, isWindowsTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";
import SettingsSpring from "../SettingsSpring.vue";
import type { SettingsSection } from "../types";

const closeTaskbarLyricsWhenDisabled = (enabled: unknown) => {
  if (!enabled) windowManager.closeTaskbarLyrics();
};

export const player = (setting: ReturnType<typeof useSettingDataStore>): SettingsSection => ({
  key: "player",
  label: "setting.sectionPlayerVisual",
  icon: SlideshowRound,
  searchText: "setting.playerStyle setting.backgroundImageShow setting.musicFrequency",
  items: [
    {
      key: "playerStyle",
      group: "setting.groupPlayer",
      label: "setting.playerStyle",
      tip: "setting.playerStyleTip",
      control: "select",
      options: [
        { label: "setting.cover", value: "cover" },
        { label: "setting.record", value: "record" },
        { label: "setting.immersive", value: "immersive" },
      ],
    },
    {
      key: "backgroundImageShow",
      label: "setting.backgroundImageShow",
      tip: `setting.backgroundImageShowTip_${setting.backgroundImageShow}`,
      control: "select",
      options: [
        { label: "setting.solid", value: "solid" },
        { label: "setting.blur", value: "blur" },
        { label: "setting.eplor", value: "eplor" },
      ],
    },
    {
      key: "openEploryConfig",
      label: "setting.eploryBackgroundConfig",
      tip: "setting.eploryBackgroundConfigTip",
      control: "button",
      buttonText: "setting.configure",
      show: () => setting.backgroundImageShow === "eplor",
    },
    {
      key: "openBlurConfig",
      label: "setting.blurBackgroundConfig",
      tip: "setting.blurBackgroundConfigTip",
      control: "button",
      buttonText: "setting.configure",
      show: () => setting.backgroundImageShow === "blur",
    },
    {
      key: "immersivePlayer",
      label: "setting.immersivePlayer",
      tip: "setting.immersivePlayerTip",
      control: "switch",
      dev: true,
    },
    {
      key: "colorType",
      label: "setting.colorType",
      tip: "setting.colorTypeTip",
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
      key: "musicFrequency",
      label: "setting.musicFrequency",
      tip: "setting.musicFrequencyTip",
      control: "switch",
    },
    {
      key: "taskbarLyrics",
      group: "setting.groupTaskbar",
      label: "setting.taskbarLyrics",
      tip: "setting.taskbarLyricsTip",
      control: "switch",
      show: () => isWindowsTauri(),
      onUpdate: closeTaskbarLyricsWhenDisabled,
    },
    {
      key: "taskbarPlaybackProgress",
      label: "setting.taskbarPlaybackProgress",
      tip: "setting.taskbarPlaybackProgressTip",
      control: "switch",
      show: () => isWindowsTauri(),
    },
  ],
});

export const lyrics = (setting: ReturnType<typeof useSettingDataStore>): SettingsSection => ({
  key: "lyrics",
  label: "setting.sectionLyrics",
  icon: SubtitlesRound,
  searchText: "YRC TTML AMLL lyric",
  items: [
    {
      key: "useTTMLRepo",
      group: "setting.groupLyricSource",
      label: "setting.useTTMLRepo",
      tip: "setting.useTTMLRepoTip",
      control: "switch",
      dev: true,
    },
    {
      key: "showYrc",
      group: "setting.groupYrc",
      label: "setting.showYrc",
      tip: "setting.showYrcTip",
      control: "switch",
      dev: true,
    },
    {
      key: "showYrcAnimation",
      label: "setting.showYrcAnimation",
      tip: "setting.showYrcAnimationTip",
      control: "switch",
      show: () => setting.showYrc,
    },
    {
      key: "showRuby",
      label: "setting.showRuby",
      tip: "setting.showRubyTip",
      control: "switch",
      show: () => setting.showYrc,
    },
    {
      key: "springParams",
      label: "setting.springParams",
      tip: "setting.springParamsTip",
      control: "custom",
      component: SettingsSpring,
      show: () => setting.showYrc,
    },
    {
      key: "showTransl",
      group: "setting.groupLyricLines",
      label: "setting.showTransl",
      tip: "setting.showTranslTip",
      control: "switch",
    },
    {
      key: "showRoma",
      label: "setting.showRoma",
      tip: "setting.showRomaTip",
      control: "switch",
    },
    {
      key: "countDownShow",
      label: "setting.countDownShow",
      tip: "setting.countDownShowTip",
      control: "switch",
    },
    {
      key: "lyricCreditsMode",
      label: "setting.lyricCreditsMode",
      tip: "setting.lyricCreditsModeTip",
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
      key: "lyricsBlock",
      group: "setting.groupLyricLayout",
      label: "setting.lyricsBlock",
      tip: "setting.lyricsBlockTip",
      control: "select",
      options: [
        { label: "setting.blockStart", value: "start" },
        { label: "setting.blockCenter", value: "center" },
      ],
    },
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
      label: "setting.lyricsPosition",
      control: "select",
      options: [
        { label: "setting.positionLeft", value: "left" },
        { label: "setting.positionCenter", value: "center" },
      ],
    },
    {
      key: "lyricsBlur",
      group: "setting.groupLyricBehaviour",
      label: "setting.lyricsBlur",
      tip: "setting.lyricsBlurTip",
      control: "switch",
    },
    {
      key: "hidePassedLines",
      label: "setting.hidePassedLines",
      tip: "setting.hidePassedLinesTip",
      control: "switch",
    },
    {
      key: "lrcMousePause",
      label: "setting.lrcMousePause",
      tip: "setting.lrcMousePauseTip",
      control: "switch",
    },
    {
      key: "keepScreenOnLyrics",
      label: "setting.keepScreenOnLyrics",
      tip: "setting.keepScreenOnLyricsTip",
      control: "switch",
      show: () => isTauri() && isMobileDevice(),
    },
    {
      key: "lyricTimeOffset",
      label: "setting.lyricOffset",
      tip: "setting.lyricOffsetTip",
      control: "number",
      min: -5000,
      max: 5000,
      step: 100,
    },
  ],
});
