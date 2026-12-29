import { MusicNoteRound, GraphicEqRound, AutoAwesomeRound } from "@vicons/material";
import type { useSettingDataStore } from "@/store";
import { isTauri } from "@/utils/tauri/core/runtime";
import SettingsDsp from "../SettingsDsp.vue";
import type { SettingsSection } from "../types";

const hasUnmServer = !!import.meta.env.VITE_UNM_API;

export const playback = (isVip: boolean): SettingsSection => ({
  key: "playback",
  label: "setting.sectionPlayback",
  icon: MusicNoteRound,
  searchText: "setting.songLevel AutoMix UNM",
  items: [
    {
      key: "songLevel",
      group: "setting.groupSource",
      label: "setting.songLevel",
      tip: "setting.songLevelTip",
      control: "select",
      options: [
        { label: "setting.standard", value: "standard" },
        { label: "setting.higher", value: "higher" },
        { label: "setting.exhigh", value: "exhigh" },
        { label: "setting.lossless", value: "lossless", disabled: !isVip },
        { label: "setting.hires", value: "hires", disabled: !isVip },
        { label: "setting.jyeffect", value: "jyeffect", disabled: !isVip },
        { label: "setting.jymaster", value: "jymaster", disabled: !isVip },
      ],
    },
    {
      key: "useUnmServer",
      label: "setting.useUnmServerShow",
      tip: hasUnmServer ? "setting.useUnmServerShowTip1" : "setting.useUnmServerShowTip2",
      control: "switch",
      disabled: () => !hasUnmServer,
    },
    {
      // 桌面/移动端才有内嵌协议层可用；Web 上没有可切换的对象。
      key: "ncmTransport",
      label: "setting.ncmTransport",
      tip: "setting.ncmTransportTip",
      control: "select",
      show: () => isTauri(),
      options: [
        { label: "setting.ncmTransportRemote", value: "remote" },
        { label: "setting.ncmTransportLocal", value: "local" },
      ],
    },
    {
      key: "songVolumeFade",
      group: "setting.groupPlayback",
      label: "setting.songVolumeFade",
      tip: "setting.songVolumeFadeTip",
      control: "switch",
    },
    {
      key: "memoryLastPlaybackPosition",
      label: "setting.memoryLastPlaybackPosition",
      tip: "setting.memoryLastPlaybackPositionTip",
      control: "switch",
    },
  ],
});

export const dsp = (setting: ReturnType<typeof useSettingDataStore>): SettingsSection => {
  const limiterOff = () => !setting.dspEnabled || !setting.dspLimiterEnabled;
  return {
    key: "dsp",
    label: "setting.sectionDsp",
    icon: GraphicEqRound,
    searchText: "DSP EQ Equalizer limiter",
    items: [
      {
        key: "dspEnabled",
        label: "setting.dspTitle",
        tip: isTauri() ? "setting.dspTip" : "setting.dspNativeOnly",
        control: "switch",
      },
      {
        key: "dspSettings",
        group: "",
        label: "setting.dspEqualizer",
        tip: "setting.dspEqualizerTip",
        control: "custom",
        component: SettingsDsp,
      },
      {
        key: "dspLimiterEnabled",
        group: "",
        label: "setting.dspLimiter",
        tip: "setting.dspLimiterTip",
        control: "switch",
        disabled: () => !setting.dspEnabled,
      },
      {
        key: "dspLimiterThresholdDb",
        label: "setting.dspLimiterThreshold",
        control: "number",
        min: -24,
        max: -0.1,
        step: 0.5,
        disabled: limiterOff,
      },
      {
        key: "dspLimiterCeilingDb",
        label: "setting.dspLimiterCeiling",
        control: "number",
        min: -12,
        max: 0,
        step: 0.5,
        disabled: limiterOff,
      },
      {
        key: "dspLimiterReleaseMs",
        label: "setting.dspLimiterRelease",
        control: "number",
        min: 5,
        max: 2000,
        step: 5,
        disabled: limiterOff,
      },
    ],
  };
};

export const automix = (setting: ReturnType<typeof useSettingDataStore>): SettingsSection => ({
  key: "automix",
  label: "setting.sectionAutoMix",
  icon: AutoAwesomeRound,
  searchText: "AutoMix crossfade bpm",
  items: [
    {
      key: "autoMixEnabled",
      label: "setting.autoMixEnabled",
      tip: "setting.autoMixEnabledTip",
      control: "switch",
    },
    {
      key: "autoMixCrossfadeDuration",
      group: "setting.groupTransition",
      label: "setting.autoMixCrossfadeDuration",
      tip: "setting.autoMixCrossfadeDurationTip",
      control: "number",
      min: 3,
      max: 12,
      step: 1,
      show: () => setting.autoMixEnabled,
    },
    {
      key: "autoMixEmotionalTransition",
      label: "setting.autoMixEmotionalTransition",
      tip: "setting.autoMixEmotionalTransitionTip",
      control: "switch",
      show: () => setting.autoMixEnabled,
    },
    {
      key: "autoMixVolumeNorm",
      label: "setting.autoMixVolumeNorm",
      tip: "setting.autoMixVolumeNormTip",
      control: "switch",
      show: () => setting.autoMixEnabled,
    },
    {
      key: "autoMixBpmMatch",
      label: "setting.autoMixBpmMatch",
      tip: "setting.autoMixBpmMatchTip",
      control: "switch",
      show: () => setting.autoMixEnabled,
    },
    {
      key: "autoMixBeatAlign",
      label: "setting.autoMixBeatAlign",
      tip: "setting.autoMixBeatAlignTip",
      control: "switch",
      show: () => setting.autoMixEnabled,
      disabled: () => !setting.autoMixBpmMatch,
    },
    {
      key: "autoMixVocalGuard",
      label: "setting.autoMixVocalGuard",
      tip: "setting.autoMixVocalGuardTip",
      control: "switch",
      show: () => setting.autoMixEnabled,
    },
  ],
});
