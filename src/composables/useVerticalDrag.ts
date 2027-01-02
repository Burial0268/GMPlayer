import { onBeforeUnmount } from "vue";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { useLayerNavigation } from "@/utils/navigation";
import { createVerticalDrag } from "@/utils/ui/verticalDrag";

/** `createVerticalDrag` for a component on the layer navigation: a page change ends the drag. */
export function useVerticalDrag(...args: Parameters<typeof createVerticalDrag>) {
  const drag = createVerticalDrag(...args);
  // Whatever interrupts it has put the surfaces at rest itself.
  useMotionInterruption(drag.forget);
  onBeforeUnmount(useLayerNavigation().onBeforeNavigation(drag.cancel));
  return drag;
}
