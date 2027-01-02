import { h, ref } from "vue";
import { NCheckbox, NText } from "naive-ui";
import { useI18n } from "vue-i18n";
import { resetPersistedStorage } from "@/store/resetPersistence";

/** Asks, then clears what the app keeps and starts it again. */
export function useResetApp() {
  const { t } = useI18n();

  return () => {
    /**
     * 是否连本地音乐库一起清掉。
     *
     * 默认不勾，而且这是本对话框里唯一一个需要用户自己决定的开关：本地库不在
     * localStorage、也不在 Tauri store 里，重置本来就碰不到它——但「碰巧幸存」不是
     * 一种可依赖的语义，所以把它摆成一个明确的选择。
     */
    const clearLocalLibrary = ref(false);

    const cleanAll = async () => {
      $message?.success(t("other.cleanAll"));
      await resetPersistedStorage({ clearLocalLibrary: clearLocalLibrary.value });
      window.location.href = "/";
    };

    $dialog.warning({
      title: t("setting.resetApp"),
      // 渲染函数而不是纯文本：勾选项必须和警告文案在同一个对话框里，
      // 否则用户会在不知道自己选了什么的情况下按下确认。
      content: () =>
        h("div", { style: "display: flex; flex-direction: column; gap: 12px;" }, [
          h(NText, null, { default: () => t("setting.resetAppWarning") }),
          h(
            NCheckbox,
            {
              checked: clearLocalLibrary.value,
              "onUpdate:checked": (value: boolean) => (clearLocalLibrary.value = value),
            },
            { default: () => t("setting.resetAppClearLocal") },
          ),
        ]),
      positiveText: t("setting.resetApp"),
      negativeText: t("general.dialog.cancel"),
      onPositiveClick: () => {
        // `$cleanAll` is the main window's own reset and does not know about the
        // checkbox, so it is only used when this local path is unavailable.
        if (clearLocalLibrary.value || typeof $cleanAll === "undefined" || !$cleanAll) {
          void cleanAll();
        } else {
          void $cleanAll();
        }
      },
    });
  };
}
