import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { settingStore, userStore } from "@/store";
import { about, appearance, download, general, system } from "./sections/app";
import { automix, dsp, playback } from "./sections/playback";
import { lyrics, player } from "./sections/player";
import type { SettingsSection } from "./types";

export const SETTINGS_SECTION_ALIASES: Record<string, string> = {
  main: "appearance",
  player: "player",
  other: "system",
};

export function useSettingsSections() {
  const setting = settingStore();
  const user = userStore();
  const { locale, t } = useI18n();

  const changeLanguage = (value: unknown) => {
    if (typeof value !== "string") return;
    locale.value = value;
    document.documentElement.setAttribute("lang", value);
    $message?.success(t("setting.changeLanguage", { name: value }));
  };

  const sections = computed<SettingsSection[]>(() => [
    appearance(changeLanguage),
    general,
    playback(!!user.userData?.vipType),
    dsp(setting),
    download,
    player(setting),
    lyrics(setting),
    automix(setting),
    system,
    about,
  ]);

  return { sections };
}
