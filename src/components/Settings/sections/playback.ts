import { MusicNoteRound } from "@vicons/material";
import type { useSettingDataStore } from "@/store";
import { isTauri } from "@/utils/tauri/core/runtime";
import SettingsDsp from "../SettingsDsp.vue";
import type { SettingsSection } from "../types";

type Setting = ReturnType<typeof useSettingDataStore>;

const hasUnmServer = !!import.meta.env.VITE_UNM_API;
const onOff = (on: boolean) => (on ? "setting.on" : "setting.off");

export const playback = (setting: Setting, isVip: boolean): SettingsSection => ({
  key: "playback",
  label: "setting.sectionPlayback",
  icon: MusicNoteRound,
  items: [
    {
      key: "songLevel",
      label: "setting.songLevel",
      tip: isVip ? undefined : "setting.songLevelTip",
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
      label: "setting.useUnmServer",
      tip: hasUnmServer ? undefined : "setting.useUnmServerTip",
      control: "switch",
      disabled: () => !hasUnmServer,
    },
    {
      key: "songVolumeFade",
      group: "",
      label: "setting.songVolumeFade",
      control: "switch",
    },
    {
      key: "memoryLastPlaybackPosition",
      label: "setting.memoryLastPlaybackPosition",
      control: "switch",
    },
    {
      key: "toAutoMix",
      group: "",
      label: "setting.sectionAutoMix",
      control: "link",
      to: "automix",
      status: onOff(setting.autoMixEnabled),
    },
    {
      key: "toDsp",
      label: "setting.sectionDsp",
      keywords: "DSP EQ",
      control: "link",
      to: "dsp",
      status: onOff(setting.dspEnabled),
    },
  ],
});

export const automix = (setting: Setting): SettingsSection => {
  const on = () => setting.autoMixEnabled;
  return {
    key: "automix",
    label: "setting.sectionAutoMix",
    parent: "playback",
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
        control: "number",
        min: 3,
        max: 12,
        step: 1,
        unit: "s",
        show: on,
      },
      {
        key: "autoMixEmotionalTransition",
        label: "setting.autoMixEmotionalTransition",
        tip: "setting.autoMixEmotionalTransitionTip",
        control: "switch",
        show: on,
      },
      {
        key: "autoMixVocalGuard",
        label: "setting.autoMixVocalGuard",
        control: "switch",
        show: on,
      },
      {
        key: "autoMixVolumeNorm",
        group: "setting.groupMatching",
        label: "setting.autoMixVolumeNorm",
        control: "switch",
        show: on,
      },
      {
        key: "autoMixBpmMatch",
        label: "setting.autoMixBpmMatch",
        control: "switch",
        show: on,
      },
      {
        key: "autoMixBeatAlign",
        label: "setting.autoMixBeatAlign",
        control: "switch",
        show: () => on() && setting.autoMixBpmMatch,
      },
    ],
  };
};

export const dsp = (setting: Setting): SettingsSection => {
  const on = () => setting.dspEnabled;
  const limiting = () => on() && setting.dspLimiterEnabled;
  return {
    key: "dsp",
    label: "setting.sectionDsp",
    parent: "playback",
    items: [
      {
        key: "dspEnabled",
        label: "setting.dspEnabled",
        tip: isTauri() ? undefined : "setting.dspNativeOnly",
        control: "switch",
      },
      {
        key: "dspEqualizer",
        group: "",
        label: "setting.dspEqualizer",
        keywords: "EQ",
        control: "custom",
        component: SettingsDsp,
        show: on,
      },
      {
        key: "dspLimiterEnabled",
        group: "",
        label: "setting.dspLimiter",
        tip: "setting.dspLimiterTip",
        control: "switch",
        show: on,
      },
      {
        key: "dspLimiterThresholdDb",
        label: "setting.dspLimiterThreshold",
        control: "number",
        min: -24,
        max: -0.1,
        step: 0.5,
        unit: "dB",
        show: limiting,
      },
      {
        key: "dspLimiterCeilingDb",
        label: "setting.dspLimiterCeiling",
        control: "number",
        min: -12,
        max: 0,
        step: 0.5,
        unit: "dB",
        show: limiting,
      },
      {
        key: "dspLimiterReleaseMs",
        label: "setting.dspLimiterRelease",
        control: "number",
        min: 5,
        max: 2000,
        step: 5,
        unit: "ms",
        show: limiting,
      },
    ],
  };
};
