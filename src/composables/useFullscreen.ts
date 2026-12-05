import { shallowRef, type Ref } from "vue";
import { FullscreenRound, FullscreenExitRound } from "@vicons/material";
import screenfull from "screenfull";
import { animate } from "motion-v";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { miuixSpring } from "@/utils/motion/springs";

export function useFullscreen(bigPlayerRef: Ref<HTMLElement | null>, onAfterToggle?: () => void) {
  const screenfullIcon = shallowRef(FullscreenRound);
  let timeOut: ReturnType<typeof setTimeout> | null = null;
  let scaleAnimation: ReturnType<typeof animate> | null = null;

  const stopScaleAnimation = () => {
    scaleAnimation?.stop();
    scaleAnimation = null;
    bigPlayerRef.value?.style.removeProperty("transform");
  };

  // Sync icon with actual fullscreen state (handles Escape key, programmatic exit, etc.)
  const onFullscreenChange = () => {
    screenfullIcon.value = screenfull.isFullscreen ? FullscreenExitRound : FullscreenRound;
  };

  if (screenfull.isEnabled) {
    screenfull.on("change", onFullscreenChange);
  }

  const screenfullChange = () => {
    if (!screenfull.isEnabled) return;

    const wasFullscreen = screenfull.isFullscreen;
    screenfull.toggle();

    const target = bigPlayerRef.value;
    if (target && !prefersReducedMotion()) {
      stopScaleAnimation();
      const control = animate(
        target,
        { scale: [wasFullscreen ? 1.05 : 0.95, 1] },
        miuixSpring.gentle,
      );
      scaleAnimation = control;
      void control.then(() => {
        if (scaleAnimation === control) {
          target.style.removeProperty("transform");
          scaleAnimation = null;
        }
      });
    }

    // Icon will be updated by the fullscreenchange event listener

    timeOut = setTimeout(() => {
      onAfterToggle?.();
    }, 500);
  };

  const cleanup = () => {
    stopScaleAnimation();
    if (timeOut !== null) clearTimeout(timeOut);
    if (screenfull.isEnabled) {
      screenfull.off("change", onFullscreenChange);
    }
  };

  return { screenfullIcon, screenfullChange, cleanupFullscreen: cleanup };
}
