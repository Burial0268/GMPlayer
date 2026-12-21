<template>
  <ActionMenu
    v-model:show="show"
    manual
    :sheet="tray"
    style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
    :placement="placement"
    size="large"
    :z-index="Z_CONTEXT_MENU"
    :x="x"
    :y="y"
    :options="options"
    :on-clickoutside="onClickOutside"
    @select="onSelect"
  >
    <!-- The tray hides the field's selection, so it names what Copy and Cut take. -->
    <template v-if="preview" #header>
      <div class="sheet-song">
        <div class="sheet-song-text">
          <div class="sheet-song-name text-hidden">{{ preview }}</div>
        </div>
      </div>
    </template>
  </ActionMenu>
</template>

<script setup lang="ts">
/**
 * The app's menu for text, in place of the WebView's native one. index.html swallows every
 * other native menu and lets text fields, and `.selectable` text, through here.
 *
 * A right-click opens a dropdown at the pointer on a text field: Cut / Copy / Paste / Select all.
 * A long press on a text field opens the same in the tray, edited without focus so the keyboard
 * stays down. A long press on `.selectable` text keeps the word it selected, and the dropdown
 * (Copy / Share / Select all) rides above the selection while Android's handles widen it; a mouse
 * selection there gets the same dropdown once the button is up, and a right-click gets it at the
 * pointer. Inputs whose selection the page cannot read (checkbox, range, number…) keep the
 * native menu.
 */
import { h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { Clipboard, Copy, Cutting, FullSelection, ShareTwo } from "@icon-park/vue-next";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { renderIcon } from "@/utils/ui/renderIcon";
import { Z_CONTEXT_MENU } from "@/utils/ui/layers";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import { invoke, isTauri } from "@/utils/tauri/core/runtime";
import { isMobileDevice } from "@/utils/tauri/platform/mobile";

type TextField = HTMLInputElement | HTMLTextAreaElement;

// `share_text` is registered in mobile builds only.
const canShare = isTauri() ? isMobileDevice() : typeof navigator.share === "function";

const { t } = useI18n();
const show = ref(false);
// A long press on a text field: the tray, editing without focus so the keyboard stays down.
const tray = ref(false);
const placement = ref<"bottom-start" | "top-start">("bottom-start");
const preview = ref("");
const x = ref(0);
const y = ref(0);
const options = shallowRef<DropdownOption[]>([]);
let field: TextField | null = null;
let selection: [number, number] = [0, 0];
// The `.selectable` block the menu is for, the text it acts on, and whether it rides above the
// selection (a long press, a mouse selection) rather than staying at the pointer (a right-click).
let block: HTMLElement | null = null;
let picked = "";
let atSelection = false;
// The `.selectable` block a left mouse press started in, which may be selecting text there.
let selecting: HTMLElement | null = null;
// A menu over a selection that a scroll hid: still open, and back once the page rests.
let hidden = false;
let moving: ReturnType<typeof setTimeout> | undefined;

const close = () => {
  clearTimeout(moving);
  hidden = false;
  show.value = false;
};

const asTextField = (target: EventTarget | null): TextField | null => {
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLInputElement && target.selectionStart !== null) return target;
  return null;
};

const selectableAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>(".selectable") : null;

// Outside a Windows WebView `contextmenu` lands between mousedown and mouseup, so the mouseup
// of a right-click on other text would close the menu that click just reopened there.
const onClickOutside = (event: MouseEvent) => {
  if (event.button !== 2 || !(asTextField(event.target) || selectableAt(event.target))) close();
};

// Clicking the menu took focus off the field; give it back with its selection.
const refocus = () => {
  field?.focus();
  field?.setSelectionRange(...selection);
  return field;
};

// The WebView's own clipboard read is permission-gated; the app reads through the plugin.
const readClipboard = async () =>
  isTauri()
    ? (await import("@tauri-apps/plugin-clipboard-manager")).readText()
    : navigator.clipboard.readText();

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    window.$message.success(t("general.message.copySuccess"));
  } catch (error) {
    console.warn("[TextMenu] copy failed", error);
  }
};

const share = async (text: string) => {
  try {
    await (isTauri() ? invoke("share_text", { text }) : navigator.share({ text }));
  } catch (error) {
    // Dismissing the browser's share sheet rejects with AbortError; that is not a failure.
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      console.warn("[TextMenu] share failed", error);
    }
  }
};

// A long press edits the field without focusing it, so the keyboard stays down. setRangeText
// ignores `maxlength`, hence the slice, and fires no `input`, which v-model and n-input listen to.
const replaceSelection = (text: string) => {
  const target = field!;
  const [start, end] = selection;
  const room =
    target.maxLength < 0 ? text.length : target.maxLength - target.value.length + end - start;
  target.setRangeText(text.slice(0, Math.max(0, room)), start, end, "end");
  target.dispatchEvent(new Event("input", { bubbles: true }));
};

// execCommand is deprecated but is still the only edit that keeps the field's undo history
// and fires `input`, which v-model and n-input listen to.
const paste = async () => {
  if (!tray.value && !refocus()) return;
  try {
    const text = await readClipboard();
    if (tray.value) replaceSelection(text);
    else document.execCommand("insertText", false, text);
  } catch (error) {
    // Nothing pastable (empty, or an image), or a browser that refused clipboard access.
    console.warn("[TextMenu] paste failed", error);
  }
};

const selectedText = () => field!.value.slice(...selection);

const onTrayFieldSelect = (key: string | number) => {
  if (key === "paste") return void paste();
  if (key === "selectAll") {
    // As the system toolbar does: select, then offer the menu again for the selection.
    selection = [0, field!.value.length];
    return openFieldMenu(field!);
  }
  void copy(selectedText());
  if (key === "cut") replaceSelection("");
};

// naive emits `select` only for enabled options, and inside the click, so copy keeps its
// user activation.
const onSelect = (key: string | number) => {
  close();
  if (block) onBlockSelect(key);
  else if (tray.value) onTrayFieldSelect(key);
  else if (key === "paste") void paste();
  else if (refocus()) document.execCommand(String(key));
};

const open = (items: DropdownOption[], text = "") => {
  options.value = items;
  preview.value = text;
  // Closed first so a second right-click moves an open menu instead of keeping it in place.
  close();
  void nextTick(() => (show.value = true));
};

const openFieldMenu = (target: TextField) => {
  // Like the native menu, a password can be replaced but never read back out.
  const selected = selection[0] !== selection[1] && target.type !== "password";
  const editable = !target.readOnly && !target.disabled;
  const items: DropdownOption[] = [
    {
      key: "cut",
      label: t("menu.text.cut"),
      disabled: !selected || !editable,
      icon: renderIcon(h(Cutting)),
    },
    { key: "copy", label: t("menu.text.copy"), disabled: !selected, icon: renderIcon(h(Copy)) },
    {
      key: "paste",
      label: t("menu.text.paste"),
      disabled: !editable,
      icon: renderIcon(h(Clipboard)),
    },
    { key: "divider", type: "divider" },
    {
      key: "selectAll",
      label: t("menu.text.selectAll"),
      disabled: !target.value,
      icon: renderIcon(h(FullSelection)),
    },
  ];
  open(items, tray.value && selected ? selectedText() : "");
};

// Keeps the block's menu on the selection while the user drags Android's handles. A collapsed
// selection keeps the last text: tapping the menu may clear it before the click lands.
const follow = () => {
  const current = window.getSelection();
  if (!current?.rangeCount || current.isCollapsed) return false;
  picked = current.toString();
  if (!atSelection) return true;
  const rect = current.getRangeAt(0).getBoundingClientRect();
  x.value = rect.left;
  y.value = rect.top;
  return true;
};
watch(show, (open) => {
  if (open && block && atSelection) document.addEventListener("selectionchange", follow);
  else document.removeEventListener("selectionchange", follow);
});

const openBlockMenu = (pressed: HTMLElement, above: boolean) => {
  tray.value = false;
  field = null;
  block = pressed;
  atSelection = above;
  // Above the selection, clear of the handles under it.
  placement.value = above ? "top-start" : "bottom-start";
  // A press between words selects nothing; the menu then takes the whole block.
  if (!follow()) picked = pressed.innerText.trim();
  open([
    { key: "copy", label: t("menu.text.copy"), icon: renderIcon(h(Copy)) },
    { key: "share", label: t("menu.text.share"), show: canShare, icon: renderIcon(h(ShareTwo)) },
    { key: "divider", type: "divider" },
    { key: "selectAll", label: t("menu.text.selectAll"), icon: renderIcon(h(FullSelection)) },
  ]);
};

const onBlockSelect = (key: string | number) => {
  if (key === "selectAll") {
    window.getSelection()?.selectAllChildren(block!);
    return openBlockMenu(block!, atSelection);
  }
  void (key === "share" ? share(picked) : copy(picked));
  // As the system toolbar does once an action is taken.
  window.getSelection()?.removeAllRanges();
};

const onContextMenu = (event: MouseEvent) => {
  if (event.defaultPrevented) return;
  const isTouch = isTouchContextMenu(event);
  const target = asTextField(event.target);
  const pressed = target ? null : selectableAt(event.target);
  if (!target && !pressed) return;
  event.preventDefault();
  x.value = event.clientX;
  y.value = event.clientY;
  if (!target) return openBlockMenu(pressed!, isTouch);
  tray.value = isTouch;
  placement.value = "bottom-start";
  field = target;
  block = null;
  selection = [target.selectionStart ?? 0, target.selectionEnd ?? 0];
  // The long press focused the field, which raises the keyboard once this event returns.
  if (isTouch) target.blur();
  openFieldMenu(target);
};

// Only a press that started in the block: a click elsewhere, the menu's own included, leaves a
// selection standing, and must not reopen the menu for it.
const onPointerDown = (event: PointerEvent) => {
  selecting =
    event.pointerType === "mouse" && event.button === 0 ? selectableAt(event.target) : null;
  // The selection the menu was for is being replaced.
  if (selecting) close();
};

// Deferred past the click: a click inside a selection collapses it only after `pointerup`, and
// the mouseup of the press closes the menu it replaces.
const onPointerUp = () => {
  const pressed = selecting;
  selecting = null;
  if (!pressed) return;
  setTimeout(() => {
    if (window.getSelection()?.isCollapsed === false) openBlockMenu(pressed, true);
  });
};

// As Android's floating text toolbar (FloatingActionMode): the menu over a selection hides while
// the page scrolls under it, and comes back above the selection once it has rested for
// MOVING_HIDE_DELAY with the selection inside the view that scrolled. A menu at the pointer has
// nothing to come back to, so it closes.
const MOVING_HIDE_DELAY = 50;
const onScroll = (event: Event) => {
  // The tray covers the page; a scroll while it is open is its own.
  if (tray.value || !(show.value || hidden)) return;
  if (!block || !atSelection) return close();
  hidden = true;
  show.value = false;
  clearTimeout(moving);
  moving = setTimeout(() => {
    if (!follow()) return close();
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    const view =
      event.target instanceof Element
        ? event.target.getBoundingClientRect()
        : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    if (rect.bottom <= view.top || rect.top >= view.bottom) return;
    if (rect.right <= view.left || rect.left >= view.right) return;
    hidden = false;
    show.value = true;
  }, MOVING_HIDE_DELAY);
};

// Capture: a scroll does not bubble, and the page scrolls inside its own containers.
const SCROLL = { capture: true, passive: true } as const;
onMounted(() => {
  document.addEventListener("contextmenu", onContextMenu);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("scroll", onScroll, SCROLL);
});
onBeforeUnmount(() => {
  document.removeEventListener("contextmenu", onContextMenu);
  document.removeEventListener("pointerdown", onPointerDown);
  document.removeEventListener("pointerup", onPointerUp);
  document.removeEventListener("scroll", onScroll, SCROLL);
  clearTimeout(moving);
});
</script>
