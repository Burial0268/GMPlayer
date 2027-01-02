import type { Ref } from "vue";
import { animateMini } from "motion-v";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import type { ShareContext } from "./useShareContext";

/** The layer's way out: its leave transition, and the back gesture that previews it. */
export function useShareLeave(
  ctx: ShareContext,
  { layer, list }: Record<"layer" | "list", Readonly<Ref<HTMLElement | null>>>,
) {
  // Runs synchronously during Vue's leave patch, before `useLayerPresentation`'s post watcher:
  // making the leaving overlay inert and dropping `autofocus` ensures focus returns to the player
  // and clicks pass straight through while the 250ms fade runs.
  function beforeLeave(el: Element) {
    (el as HTMLElement).inert = true;
    el.querySelector("[autofocus]")?.removeAttribute("autofocus");
  }

  // A phone's layer gives way to a system back gesture by fading, as its exit does.
  let previewFade: ReturnType<typeof animateMini> | undefined;
  useBackPreview(() => {
    const el = layer.value;
    if (!el || !ctx.isMobile.value || !ctx.visible.value) return;
    previewFade?.cancel();
    let opacity = 1;
    return {
      move: (progress) => {
        opacity = 1 - progress * BACK_PREVIEW_DEPTH;
        el.style.opacity = String(opacity);
      },
      cancel: () => {
        el.style.removeProperty("opacity");
        previewFade = animateMini(
          el,
          { opacity: [opacity, 1] },
          { duration: motionDuration(layerMotion.content), ease: layerMotion.ease },
        );
        const fade = previewFade;
        void Promise.resolve(fade).then(() => {
          if (previewFade !== fade) return;
          fade.cancel();
          previewFade = undefined;
          el.style.removeProperty("opacity");
        });
      },
    };
  });

  // Inline opacity outranks the leave classes, so after a preview the exit is finished inline too.
  function fadeFromPreview(el: Element) {
    const { style } = el as HTMLElement;
    if (style.opacity) style.opacity = "0";
  }

  function onLeaveCancelled(el: Element) {
    (el as HTMLElement).style.removeProperty("opacity");
    (el as HTMLElement).inert = false;
    list.value?.setAttribute("autofocus", "");
  }

  return { beforeLeave, fadeFromPreview, onLeaveCancelled };
}
