import { BrightnessAutoRound, DarkModeRound, WbSunnyRound } from "@vicons/material";
import { NIcon } from "naive-ui";
import { h } from "vue";
import { tGlobal } from "@/locale";

const NOTICES = {
  light: ["runtime.lightMode", WbSunnyRound],
  dark: ["runtime.darkMode", DarkModeRound],
  system: ["runtime.systemMode", BrightnessAutoRound],
} as const;

/** Says which theme the user just chose. */
export const announceTheme = (mode: keyof typeof NOTICES) => {
  const [message, icon] = NOTICES[mode];
  $message.info(tGlobal(message), { icon: () => h(NIcon, null, { default: () => h(icon) }) });
};
