import { onBeforeUnmount, onMounted } from "vue";

/** Geometry and motion preferences can change while a gesture owns the surface. */
export function useMotionInterruption(
  interrupt: () => void,
  { viewport = true }: { viewport?: boolean | "width" } = {},
) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Read only where it is compared: `visualViewport` lays the page out to answer.
  let layoutWidth = viewport === "width" ? window.innerWidth : 0;
  let visualWidth = viewport === "width" ? window.visualViewport?.width : undefined;
  const resized = () => {
    const nextLayoutWidth = window.innerWidth;
    const nextVisualWidth = window.visualViewport?.width;
    const widthChanged = nextLayoutWidth !== layoutWidth || nextVisualWidth !== visualWidth;
    layoutWidth = nextLayoutWidth;
    visualWidth = nextVisualWidth;
    if (viewport !== "width" || widthChanged) interrupt();
  };
  onMounted(() => {
    if (viewport) {
      window.addEventListener("resize", resized);
      window.visualViewport?.addEventListener("resize", resized);
    }
    window.addEventListener("gmplayer-cancel-layer-motion", interrupt);
    reducedMotion.addEventListener("change", interrupt);
  });
  onBeforeUnmount(() => {
    if (viewport) {
      window.removeEventListener("resize", resized);
      window.visualViewport?.removeEventListener("resize", resized);
    }
    window.removeEventListener("gmplayer-cancel-layer-motion", interrupt);
    reducedMotion.removeEventListener("change", interrupt);
  });
}
