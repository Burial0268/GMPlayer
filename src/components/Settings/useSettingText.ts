import { useI18n } from "vue-i18n";

/** The schema's texts are i18n keys, or plain text where there is nothing to translate. */
export function useSettingText() {
  const { t, te } = useI18n();
  return { resolve: (text?: string) => (text && te(text) ? t(text) : (text ?? "")) };
}
