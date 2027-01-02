import { nextTick, ref, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { solveSlider } from "@/utils/ncm/yidun";
import { logLoginStep } from "./loginLog";

/** The 易盾 slider that answers an 8821, in the template's `sliderHost`. */
export function useSlider() {
  const { t } = useI18n();
  const host = useTemplateRef<HTMLElement>("sliderHost");
  const active = ref(false);
  let running: AbortController | null = null;

  function abort() {
    running?.abort();
    running = null;
    active.value = false;
    host.value?.replaceChildren();
  }

  /** The slider's validate, or null if it could not be passed. */
  async function pass(): Promise<string | null> {
    abort();
    const controller = new AbortController();
    running = controller;
    active.value = true;
    $message.info(t("login.needSlider"));
    await nextTick();
    try {
      const box = host.value;
      return box ? await solveSlider(box, box.clientWidth || 320, controller.signal) : null;
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === "AbortError") return null;
      logLoginStep("slider", err);
      $message.error(t("login.sliderFailed"));
      return null;
    } finally {
      if (running === controller) {
        running = null;
        active.value = false;
      }
    }
  }

  return { active, pass, abort };
}
