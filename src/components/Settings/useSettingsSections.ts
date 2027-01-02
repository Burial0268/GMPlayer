import { computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { downloadStore, settingStore, userStore } from "@/store";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { isMobileDevice } from "@/utils/tauri";
import { isTauri } from "@/utils/tauri/core/runtime";
import { about, appearance, download, general, thanks } from "./sections/app";
import { automix, dsp, playback } from "./sections/playback";
import { background, lyricMotion, lyricText, lyrics, player } from "./sections/player";
import type { SettingsItem, SettingsSection } from "./types";
import { useResetApp } from "./useResetApp";

/** Sections that went by another name, in addresses kept from then. */
const ALIASES: Record<string, string> = { main: "appearance", system: "about", other: "about" };

export const resolveSectionKey = (key?: unknown): string => {
  const name = Array.isArray(key) ? key[0] : key;
  return typeof name === "string" && name ? (ALIASES[name] ?? name) : "appearance";
};

/** What is to be shown. A card keeps its title when the first of its items is left out. */
function shown(items: SettingsItem[]) {
  let group: string | undefined;
  return items.flatMap((item) => {
    group = item.group ?? group;
    if (item.show && !item.show()) return [];
    const kept = { ...item, group };
    group = undefined;
    return [kept];
  });
}

/** Every section with something to show, those behind a link included. */
export function useSettingsSections() {
  const setting = settingStore();
  const user = userStore();
  const downloads = downloadStore();
  const { locale, t } = useI18n();
  const { isMobile } = useResponsiveLayout();
  const resetApp = useResetApp();

  const changeLanguage = (value: unknown) => {
    if (typeof value !== "string") return;
    locale.value = value;
    document.documentElement.setAttribute("lang", value);
    $message?.success(t("setting.changeLanguage", { name: value }));
  };

  const sections = computed(() => {
    // The settings window can be this narrow too, on a computer whose player is the wide one.
    const compact = isMobile.value && isMobileDevice();
    const all: SettingsSection[] = [
      appearance,
      general(compact, changeLanguage, resetApp),
      playback(setting, !!user.userData?.vipType),
      automix(setting),
      dsp(setting),
      player(setting, compact),
      background(setting),
      lyrics(setting, compact),
      lyricText,
      lyricMotion(setting),
      ...(isTauri() ? download(downloads) : []),
      about,
      thanks,
    ];
    return all
      .map((section) => ({ ...section, items: shown(section.items) }))
      .filter(({ items }) => items.length);
  });

  onMounted(() => {
    if (isTauri()) void downloads.hydrate();
  });

  return { sections };
}
