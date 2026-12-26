import { onBeforeUnmount, watch, type Ref } from "vue";
import { keepTabIn } from "@/utils/navigation/surfaceFocus";
import { hasVisibleFollowerPopup } from "@/utils/ui/followerPopup";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";

interface Sheet {
  isOpen: () => boolean;
  previousFocus: HTMLElement | null;
}

// The open sheets, oldest first. Sheets stack (a confirmation over "manage sources", "new playlist"
// over "add to playlist"), and keydown listeners run in the order they were added: only the topmost
// may take Escape, or the first sheet opened closes underneath the one the user is looking at.
const open: Sheet[] = [];
// By a sheet's root element, closing ones included.
const byRoot = new WeakMap<Element, Sheet>();
const sheetAround = (element: Element | null | undefined) => {
  const root = element?.closest(".glass-sheet");
  return root ? byRoot.get(root) : undefined;
};

const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

/** Where focus was before this sheet: not in a sheet that is just closing, but where that one took it from. */
const focusOrigin = (): HTMLElement | null => {
  let origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const seen = new Set<Sheet>();
  for (;;) {
    const sheet = sheetAround(origin);
    if (!sheet || seen.has(sheet) || sheet.isOpen()) return origin;
    seen.add(sheet);
    origin = sheet.previousFocus;
  }
};

/** A sheet's place among the open ones: focus, Tab and Escape go to the one on top. */
export function useSheetStack(options: {
  show: Ref<boolean>;
  root: () => HTMLElement | null;
  panel: () => HTMLElement | undefined;
  /** Escape does not close it. */
  persistent: () => boolean;
}) {
  const { show, panel } = options;
  const self: Sheet = { isOpen: () => show.value, previousFocus: null };
  const isTop = () => open.at(-1) === self;

  const restoreFocus = () => {
    const target = self.previousFocus;
    self.previousFocus = null;
    // With sheets still open, return focus only into the top one ("new playlist" back to its
    // button in "add to playlist"). A target behind it (an ActionMenu that handed over to a
    // ConfirmSheet) is left alone: the top sheet owns focus.
    if (open.length && sheetAround(target) !== open.at(-1)) return;
    if (target?.isConnected && !target.closest("[inert]") && mayTakeFocus(target))
      target.focus({ preventScroll: true });
  };

  const keepTab = (event: KeyboardEvent) => {
    const element = panel();
    if (!element) return;
    const items = [...element.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (item) => item.getClientRects().length > 0 && !item.closest("[inert], [hidden]"),
    );
    if (items.length) return keepTabIn(element, event, items);
    event.preventDefault();
    element.focus({ preventScroll: true });
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (!isTop() || !show.value) return;
    if (event.key === "Tab") return keepTab(event);
    if (event.key !== "Escape" || event.defaultPrevented || options.persistent()) return;
    // Naive UI's NSelect/NColorPicker popups handle Escape without preventDefault(); let them close first.
    if (hasVisibleFollowerPopup()) return;
    event.preventDefault();
    show.value = false;
  };

  const leave = () => {
    const index = open.indexOf(self);
    if (index >= 0) open.splice(index, 1);
    document.removeEventListener("keydown", onKeydown);
  };

  watch(
    show,
    (shown) => {
      leave();
      if (!shown) return restoreFocus();
      open.push(self);
      document.addEventListener("keydown", onKeydown);
      self.previousFocus = focusOrigin();
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    leave();
    restoreFocus();
  });

  return {
    isTop,
    /** Once the sheet is in the document. */
    mounted: () => {
      const root = options.root();
      if (root) byRoot.set(root, self);
    },
    takeFocus: () => {
      const element = panel();
      if (element && !element.contains(document.activeElement) && mayTakeFocus(element))
        element.focus({ preventScroll: true });
    },
  };
}
