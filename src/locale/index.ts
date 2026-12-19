import type { App } from "vue";
import { createI18n, type I18n } from "vue-i18n";
import useSettingDataStore from "@/store/settingData";

// 引入语言文件
import en from "./lang/en";
import zhCN from "./lang/zh-CN";

const messages = {
  en,
  "zh-CN": zhCN,
} as Record<string, Record<string, unknown>>;

let activeI18n: I18n | null = null;

export const registerI18n = (i18n: I18n): void => {
  activeI18n = i18n;
};

// 注册 i18n 实例
export const useI18n = (app: App) => {
  const setting = useSettingDataStore();
  const i18n = createI18n({
    legacy: false,
    globalInjection: true,
    locale: setting.language,
    fallbackLocale: "zh-CN",
    messages,
  });
  activeI18n = i18n;
  app.use(i18n);
  return i18n;
};

const lookupMessage = (root: Record<string, unknown> | undefined, path: string): string | null => {
  let cursor: unknown = root;
  for (const segment of path.split(".")) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return typeof cursor === "string" ? cursor : null;
};

/**
 * Translate a key outside component setup (stores, router guards, utilities).
 * Delegates to the active vue-i18n instance once mounted, falling back to the
 * raw message tables if called before `useI18n(app)` runs.
 */
export const tGlobal = (key: string): string => {
  if (activeI18n) {
    return (activeI18n.global as unknown as { t: (k: string) => string }).t(key);
  }
  try {
    const lang = useSettingDataStore().language || "zh-CN";
    return lookupMessage(messages[lang], key) ?? lookupMessage(messages["zh-CN"], key) ?? "";
  } catch {
    return lookupMessage(messages["zh-CN"], key) ?? "";
  }
};
