import { nextTick, onBeforeUnmount, onMounted, watch } from "vue";
import { musicStore, siteStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { restoreSourceFocus } from "@/utils/navigation/sources";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { hasVisibleFollowerPopup } from "@/utils/ui/followerPopup";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import {
  abandonBackPreview,
  cancelBackPreview,
  commitBackPreview,
  moveBackPreview,
  startBackPreview,
  type BackTarget,
} from "./useBackPreview";

const FOCUSABLE = "button, a[href], input, textarea, select, [tabindex]:not([tabindex='-1'])";

export function useLayerPresentation() {
  const navigation = useLayerNavigation();
  const { isMobile } = useResponsiveLayout();
  const music = musicStore();
  const site = siteStore();
  const inertElements = new Map<HTMLElement, boolean>();
  let focusGeneration = 0;

  // Compatibility fields are projections. UI actions only write through navigation.
  watch(
    [navigation.playerVisible, navigation.queueVisible, navigation.searchVisible],
    ([player, queue, search]) => {
      music.setBigPlayerState(player);
      music.showPlayList = queue;
      site.searchInputActive = search;
    },
    { immediate: true, flush: "sync" },
  );

  const activeSurface = (): HTMLElement | undefined => {
    const top = navigation.current.value;
    if (!top || top.presentation === "page") return;
    const selector =
      top.presentation === "queue-floating"
        ? ".playlist-sheet-layer, .queue-popover"
        : `[data-navigation-layer='${top.presentation}']`;
    return [...document.querySelectorAll<HTMLElement>(selector)].find(
      (element) =>
        element.getClientRects().length && getComputedStyle(element).visibility !== "hidden",
    );
  };
  const modalSurface = (surface = activeSurface()) => {
    const presentation = navigation.current.value?.presentation;
    // The player's queue and lyrics share the player's controls and modal boundary, on mobile too:
    // there they sit under the player's header, above its controls.
    if (presentation === "queue-player" || presentation === "lyrics-player") {
      return surface?.closest<HTMLElement>("[data-navigation-layer='player']") ?? undefined;
    }
    if (!isMobile.value && presentation === "queue-floating") return;
    return surface;
  };

  // Only what changed: moving between the player's pages keeps the same set, and toggling `inert` on
  // the page behind restyles all of it.
  let nextInert: Set<HTMLElement> | undefined;
  const releaseInert = (keep?: Set<HTMLElement>) => {
    nextInert = keep;
    inertElements.forEach((value, element) => {
      if (keep?.has(element)) return;
      element.inert = value;
      inertElements.delete(element);
    });
  };
  const applyInert = () => {
    nextInert?.forEach((element) => {
      if (inertElements.has(element)) return;
      inertElements.set(element, element.inert);
      element.inert = true;
    });
    nextInert = undefined;
  };
  watch(
    () => music.bigPlayerCovers,
    (covers) => covers && applyInert(),
  );

  const focusable = (surface: HTMLElement) =>
    [...surface.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) =>
        !element.closest("[inert], [hidden]") &&
        !element.matches(":disabled") &&
        element.getClientRects().length,
    );

  watch(
    () => [navigation.current.value?.id, navigation.current.value?.presentation, isMobile.value],
    async ([, , mobile], previous) => {
      const generation = ++focusGeneration;
      await nextTick();
      if (previous && mobile !== previous[2]) {
        // Other resize listeners replace the player layout after this watcher runs.
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      // Open at start-up, the player is still being created: without its surface nothing behind it
      // would be made inert.
      if (music.showBigPlayer && !music.bigPlayerMounted) {
        await new Promise((resolve) =>
          watch(() => music.bigPlayerMounted, resolve, { once: true }),
        );
      }
      if (generation !== focusGeneration) return;
      const surface = activeSurface();
      if (!surface) {
        releaseInert();
        if (
          !navigation.transition.value.routeChanged &&
          navigation.transition.value.direction === "pop"
        ) {
          restoreSourceFocus(navigation.transition.value.source);
        }
        return;
      }
      const modal = modalSurface(surface);
      const inert = new Set<HTMLElement>();
      if (modal) {
        let branch: HTMLElement = modal;
        while (branch.parentElement) {
          for (const sibling of branch.parentElement.children) {
            if (
              !(sibling instanceof HTMLElement) ||
              sibling === branch ||
              sibling.matches(
                // `.titlebar-area--floating` contains the window controls and their reveal strip,
                // teleported to <body> so it can out-stack the body-level BigPlayer. As a direct
                // sibling of the player surface it would otherwise be caught by this focus-trap and
                // set `inert` — leaving the controls visible but unclickable, so the user cannot
                // close the app while the player is open. OS window chrome is never trapped by an
                // in-page modal; keep it live alongside the other global chrome below.
                "script, style, link, .titlebar-area--floating, .v-binder-follower-container, .n-modal-container, .n-drawer-container, .n-message-container, .n-notification-container, .glass-sheet, .action-sheet",
              )
            )
              continue;
            inert.add(sibling);
          }
          branch = branch.parentElement;
          if (branch === document.body) break;
        }
      }
      releaseInert(inert);
      // Not in the frame that starts the entrance, which took about half as long again with this
      // restyle in it. Under the desktop player it waits for the one that hides the window (the
      // watch above), or a second at most.
      if (mobile || !music.showBigPlayer || music.bigPlayerCovers) {
        void yieldToBrowser().then(applyInert);
      } else setTimeout(applyInert, 1000);
      // `[autofocus]` lets a surface name its own start, e.g. a container that
      // should take focus without drawing a ring on its first control. Skip leaving
      // inert/hidden overlays so closing a child layer never focuses it mid-fade.
      const liveMatch = <T extends HTMLElement>(selector: string) =>
        [...surface.querySelectorAll<T>(selector)].find(
          (element) => !element.closest("[inert], [hidden]") && element.getClientRects().length,
        );
      const target =
        liveMatch<HTMLElement>("[autofocus]") ??
        liveMatch<HTMLInputElement>("input") ??
        focusable(surface)[0] ??
        surface;
      if (!mayTakeFocus(target)) return;
      if (target === surface) surface.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    },
    { immediate: true, flush: "post" },
  );

  const NAIVE_MODALS =
    ".n-modal-container .n-modal, .n-dialog, .n-drawer, .n-image-preview-container";
  const SHEETS = ".action-sheet:not(.closing)";
  const showing = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].some(
      (element) => element.getClientRects().length && !element.closest("[inert]"),
    );
  const nativeModal = () => showing(`${NAIVE_MODALS}, ${SHEETS}`);
  // The preview and the back itself ask the same question, so they cannot disagree.
  const backTarget = (): BackTarget => {
    if (hasVisibleFollowerPopup() || showing(NAIVE_MODALS)) return "modal";
    return showing(SHEETS) ? "sheet" : "layer";
  };

  const handleBack = () => {
    // Popups, modals and sheets own Escape; a persistent sheet swallows it.
    if (backTarget() !== "layer") {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      return true;
    }
    return navigation.closeTop();
  };
  // Android back at a root page: the first press only warns, like native apps; `false` lets
  // MainActivity move the task to the background (playback keeps running).
  // Moves can arrive faster than frames, or in a burst after a busy one: only the newest is drawn.
  let previewFrame = 0;
  const dropPreviewFrame = () => cancelAnimationFrame(previewFrame);
  const nativeBack = () => {
    dropPreviewFrame();
    // At a root page there is nothing left to close: MainActivity sends the app to the background.
    return commitBackPreview(backTarget()) || handleBack();
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const surface = modalSurface();
    // Naive's dialogs and image preview own Escape while they are above an app layer.
    if (nativeModal()) return;
    if (event.key === "Escape" && navigation.canGoBack.value) {
      // That Escape closes the open menu or select; going back as well would be a second action.
      if (hasVisibleFollowerPopup()) return;
      event.preventDefault();
      handleBack();
    } else if (event.key === "Tab" && surface) {
      const items = focusable(surface);
      const first = items[0] ?? surface;
      const last = items.at(-1) ?? surface;
      if (
        event.shiftKey &&
        (document.activeElement === first || !surface.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !surface.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    }
  };
  // Called by MainActivity: a system back gesture ends in either `__gmplayerBack` or `cancel`.
  const nativeWindow = window as Window & {
    __gmplayerBack?: () => boolean;
    __gmplayerBackPreview?: {
      start: (fromRight: boolean) => void;
      move: (progress: number, x?: number, y?: number) => void;
      cancel: () => void;
    };
  };
  // The stack changing under a gesture (a commit has already ended it), or the app leaving.
  const stopBefore = navigation.onBeforeNavigation(abandonBackPreview);
  const visibilityChanged = () => {
    if (document.hidden) abandonBackPreview();
  };
  const queueMedia = window.matchMedia("(min-width: 1041px)");
  const queueLayoutChanged = () => navigation.syncQueueLayout(queueMedia.matches);
  onMounted(() => {
    queueMedia.addEventListener("change", queueLayoutChanged);
    window.addEventListener("keydown", keydown);
    document.addEventListener("visibilitychange", visibilityChanged);
    nativeWindow.__gmplayerBack = nativeBack;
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
    queueMedia.removeEventListener("change", queueLayoutChanged);
    focusGeneration++;
    releaseInert();
    window.removeEventListener("keydown", keydown);
    document.removeEventListener("visibilitychange", visibilityChanged);
    stopBefore();
    dropPreviewFrame();
    cancelBackPreview();
    delete nativeWindow.__gmplayerBack;
    delete nativeWindow.__gmplayerBackPreview;
  });
}
