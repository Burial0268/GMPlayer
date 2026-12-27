import { onBeforeUnmount, type ObjectDirective } from "vue";
import { useLayerNavigation } from "@/utils/navigation";
import { layerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { useMotionInterruption } from "./useMotionInterruption";
import { usePageShown } from "./usePageShown";

/** Reveal newly available content once; cached content keeps its visible state. */
export function useContentIntro() {
  const navigation = useLayerNavigation();
  const running = new Map<HTMLElement, Animation>();
  let active = true;

  const finishAll = () => running.forEach((animation) => animation.cancel());
  const reveal = (element: HTMLElement) => {
    if (!active || !element.isConnected || prefersReducedMotion()) return;

    // Up to whatever it rests at, left unnamed: reading that restyled the whole new page here, and
    // each naive component still to mount brings a style sheet that has it restyled again.
    const animation = element.animate([{ opacity: 0 }, {}], {
      duration: layerMotion.content * 1000,
      easing: `cubic-bezier(${layerMotion.ease})`,
    });
    running.set(element, animation);
    const forget = () => running.delete(element);
    animation.finished.then(forget, forget);
  };

  const vContentIntro: ObjectDirective<HTMLElement> = {
    mounted: reveal,
    beforeUnmount: (element) => running.get(element)?.cancel(),
  };

  // A source must release its opacity before the shared transition takes ownership.
  const removeBefore = navigation.onBeforeNavigation(finishAll);
  // Scrollbar changes resize the viewport without invalidating an opacity-only intro.
  useMotionInterruption(finishAll, { viewport: false });
  usePageShown(
    () => {
      active = true;
    },
    () => {
      active = false;
      finishAll();
    },
  );
  onBeforeUnmount(() => {
    removeBefore();
    finishAll();
  });

  return { vContentIntro };
}
