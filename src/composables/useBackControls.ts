import { onBeforeUnmount, onMounted } from "vue";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useLayerNavigation } from "@/utils/navigation";
import { keepTabIn, modalOf, surfaceOf } from "@/utils/navigation/surfaceFocus";
import { hasVisibleFollowerPopup } from "@/utils/ui/followerPopup";
import {
  abandonBackPreview,
  cancelBackPreview,
  commitBackPreview,
  moveBackPreview,
  startBackPreview,
  type BackTarget,
} from "./useBackPreview";

const NAIVE_MODALS =
  ".n-modal-container .n-modal, .n-dialog, .n-drawer, .n-image-preview-container";
const SHEETS = ".action-sheet:not(.closing)";

const showing = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].some(
    (element) => element.getClientRects().length && !element.closest("[inert]"),
  );
// The preview and the back itself ask the same question, so they cannot disagree.
const backTarget = (): BackTarget => {
  if (hasVisibleFollowerPopup() || showing(NAIVE_MODALS)) return "modal";
  return showing(SHEETS) ? "sheet" : "layer";
};

// Called by MainActivity: a system back gesture ends in either `__gmplayerBack` or `cancel`.
type NativeWindow = Window & {
  __gmplayerBack?: () => boolean;
  __gmplayerBackPreview?: {
    start: (fromRight: boolean) => void;
    move: (progress: number, x?: number, y?: number) => void;
    cancel: () => void;
  };
};

/** Escape, Tab and Android's back gesture, for whatever is on top. */
export function useBackControls() {
  const navigation = useLayerNavigation();
  const { isMobile } = useResponsiveLayout();
  const nativeWindow = window as NativeWindow;
  // Moves can arrive faster than frames, or in a burst after a busy one: only the newest is drawn.
  let previewFrame = 0;
  const dropPreviewFrame = () => cancelAnimationFrame(previewFrame);

  const handleBack = () => {
    if (backTarget() === "layer") return navigation.closeTop();
    // Popups, modals and sheets own Escape; a persistent sheet swallows it.
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  };

  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || (event.key !== "Escape" && event.key !== "Tab")) return;
    // Naive's dialogs and image preview own both while they are above an app layer.
    if (showing(`${NAIVE_MODALS}, ${SHEETS}`)) return;
    if (event.key === "Escape") {
      // With a menu or select open that Escape closes it; going back too would be a second action.
      if (!navigation.canGoBack.value || hasVisibleFollowerPopup()) return;
      event.preventDefault();
      handleBack();
      return;
    }
    const layer = navigation.current.value;
    const modal = modalOf(surfaceOf(layer), layer?.presentation, isMobile.value);
    if (modal) keepTabIn(modal, event);
  };

  // The stack changing under a gesture (a commit has already ended it), or the app leaving.
  const stopBefore = navigation.onBeforeNavigation(abandonBackPreview);
  const visibilityChanged = () => {
    if (document.hidden) abandonBackPreview();
  };
  onMounted(() => {
    window.addEventListener("keydown", keydown);
    document.addEventListener("visibilitychange", visibilityChanged);
    nativeWindow.__gmplayerBack = () => {
      dropPreviewFrame();
      // At a root page there is nothing left to close: `false` lets MainActivity send the app to the
      // background, where playback keeps running.
      return commitBackPreview(backTarget()) || handleBack();
    };
    nativeWindow.__gmplayerBackPreview = {
      start: (fromRight) => {
        dropPreviewFrame();
        startBackPreview(fromRight);
      },
      move: (progress, x, y) => {
        dropPreviewFrame();
        const finger = x === undefined || y === undefined ? undefined : { x, y };
        previewFrame = requestAnimationFrame(() => moveBackPreview(progress, backTarget, finger));
      },
      cancel: () => {
        dropPreviewFrame();
        cancelBackPreview();
      },
    };
  });
  onBeforeUnmount(() => {
    window.removeEventListener("keydown", keydown);
    document.removeEventListener("visibilitychange", visibilityChanged);
    stopBefore();
    dropPreviewFrame();
    cancelBackPreview();
    delete nativeWindow.__gmplayerBack;
    delete nativeWindow.__gmplayerBackPreview;
  });
}
