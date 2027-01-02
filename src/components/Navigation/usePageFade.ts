import { animateMini } from "motion-v";
import { isMac, isWebKit } from "@/utils/app/platform";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import { frameShown } from "@/utils/ui/yieldToBrowser";

// WebKit holds one frame for 100 ms or more when it moves a page of frosted badges (Home has some
// 80). On macOS they have no glass (`--badge-glass`); WebKitGTK keeps it, so there a page only fades.
const slide = (from: number, to: number) =>
  isWebKit && !isMac ? {} : { transform: [`translateY(${from}px)`, `translateY(${to}px)`] };

/** Wide layouts fade one page out and the next one in. */
export function usePageFade() {
  let animation: ReturnType<typeof animateMini> | undefined;
  let done: (() => void) | undefined;

  const finish = () => {
    const callback = done;
    done = undefined;
    callback?.();
  };
  const play = (
    element: HTMLElement,
    keyframes: Parameters<typeof animateMini>[1],
    duration: number,
  ) => {
    const mine = done;
    animation = animateMini(element, keyframes, { duration, ease: layerMotion.ease });
    void Promise.resolve(animation).then(() => {
      if (done === mine) finish();
    });
  };

  return {
    leave(element: HTMLElement, left: () => void) {
      done = left;
      play(element, { opacity: [1, 0], ...slide(0, -8) }, motionDuration(layerMotion.desktopExit));
    },
    async enter(element: HTMLElement, animated: boolean, entered: () => void) {
      const duration = motionDuration(animated ? layerMotion.desktop : 0);
      done = entered;
      // WebKit's animation clock runs while it draws the new page, and a first visit lost half its
      // fade to that frame. Composited, or a page at opacity 0 would not be drawn until the fade.
      if (isWebKit && duration) {
        element.style.opacity = "0";
        element.style.willChange = "opacity, transform";
        await frameShown();
        if (done !== entered) return;
        element.style.opacity = "";
      }
      play(element, { opacity: [0, 1], ...slide(8, 0) }, duration);
    },
    cancel() {
      animation?.cancel();
      animation = undefined;
      finish();
    },
  };
}
