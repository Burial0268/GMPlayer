import { h, onBeforeUnmount, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import { setPageVisible } from "@/utils/AudioContext";
import { isTauri, listen, windowManager } from "@/utils/tauri";

const hideToTray = () => void windowManager.hideWindow("main");
const quit = () => void windowManager.quitApp();

/** What the main window does when it is closed, and that it rests while hidden. */
export const useMainWindow = () => {
  if (!isTauri()) return;
  const { t } = useI18n();
  const setting = settingStore();

  const askHowToClose = () => {
    let remember = false;
    const choose = (behavior: "tray" | "exit", run: () => void) => () => {
      if (remember) setting.closeBehavior = behavior;
      run();
    };
    const rememberBox = () =>
      h(
        "label",
        { style: "display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px" },
        [
          h("input", {
            type: "checkbox",
            onChange: (event: Event) => {
              remember = (event.target as HTMLInputElement).checked;
            },
          }),
          t("closeDialog.remember"),
        ],
      );
    $dialog.create({
      title: t("closeDialog.title"),
      content: () =>
        h("div", [
          h("p", { style: "margin: 0 0 12px 0" }, t("closeDialog.message")),
          rememberBox(),
        ]),
      positiveText: t("closeDialog.hideToTray"),
      negativeText: t("closeDialog.exit"),
      type: "info",
      onPositiveClick: choose("tray", hideToTray),
      onNegativeClick: choose("exit", quit),
    });
  };

  const onClose = () => {
    if (setting.closeBehavior === "tray") hideToTray();
    else if (setting.closeBehavior === "exit") quit();
    else askHowToClose();
  };

  const stops: (() => void)[] = [];
  const keep = (listening: Promise<() => void>) =>
    void listening.then((stop) => stops.push(stop)).catch(() => {});
  onMounted(() => {
    keep(listen("main-close-requested", onClose));
    keep(windowManager.onMainWindowVisibility(setPageVisible));
  });
  onBeforeUnmount(() => stops.forEach((stop) => stop()));
};
