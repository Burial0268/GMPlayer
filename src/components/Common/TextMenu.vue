<template>
  <ActionMenu
    v-model:show="show"
    manual
    :sheet="touch"
    style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
    placement="bottom-start"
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
 * other native menu and lets text fields, and a long press on `.selectable` text, through here.
 *
 * A right-click opens a dropdown at the pointer on a text field: Cut / Copy / Paste / Select all.
 * A long press opens the tray instead: the same on a text field, edited without focus so the
 * keyboard stays down, and Copy / Share of the whole `.selectable` block pressed.
 * Inputs whose selection the page cannot read (checkbox, range, number…) keep the native menu.
 */
import { h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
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
const touch = ref(false);
const preview = ref("");
const x = ref(0);
const y = ref(0);
const options = shallowRef<DropdownOption[]>([]);
let field: TextField | null = null;
let selection: [number, number] = [0, 0];
// The text of the `.selectable` block a long press landed on.
let block = "";

const close = () => {
  show.value = false;
};

const asTextField = (target: EventTarget | null): TextField | null => {
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLInputElement && target.selectionStart !== null) return target;
  return null;
};

// Outside a Windows WebView `contextmenu` lands between mousedown and mouseup, so the mouseup
// of a right-click on another field would close the menu that click just reopened there.
const onClickOutside = (event: MouseEvent) => {
  if (event.button !== 2 || !asTextField(event.target)) close();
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
  if (!touch.value && !refocus()) return;
  try {
    const text = await readClipboard();
    if (touch.value) replaceSelection(text);
    else document.execCommand("insertText", false, text);
  } catch (error) {
    // Nothing pastable (empty, or an image), or a browser that refused clipboard access.
    console.warn("[TextMenu] paste failed", error);
  }
};

const selectedText = () => field!.value.slice(...selection);

const onTouchFieldSelect = (key: string | number) => {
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
  if (!field) void (key === "share" ? share(block) : copy(block));
  else if (touch.value) onTouchFieldSelect(key);
  else if (key === "paste") void paste();
  else if (refocus()) document.execCommand(String(key));
};

const open = (items: DropdownOption[], text: string) => {
  options.value = items;
  preview.value = text;
  // Closed first so a second right-click moves an open menu instead of keeping it in place.
  show.value = false;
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
  open(items, touch.value && selected ? selectedText() : "");
};

const openBlockMenu = (element: HTMLElement) => {
  block = element.innerText.trim();
  // The long press selected the word under the finger; the tray acts on the whole block.
  window.getSelection()?.removeAllRanges();
  open(
    [
      { key: "copy", label: t("menu.text.copy"), icon: renderIcon(h(Copy)) },
      {
        key: "share",
        label: t("menu.text.share"),
        show: canShare,
        icon: renderIcon(h(ShareTwo)),
      },
    ],
    block,
  );
};

const onContextMenu = (event: MouseEvent) => {
  if (event.defaultPrevented) return;
  const isTouch = isTouchContextMenu(event);
  const target = asTextField(event.target);
  const pressed =
    !target && isTouch && event.target instanceof Element
      ? event.target.closest<HTMLElement>(".selectable")
      : null;
  if (!target && !pressed) return;
  event.preventDefault();
  touch.value = isTouch;
  x.value = event.clientX;
  y.value = event.clientY;
  field = target;
  if (!target) return openBlockMenu(pressed!);
  selection = [target.selectionStart ?? 0, target.selectionEnd ?? 0];
  // The long press focused the field, which raises the keyboard once this event returns.
  if (isTouch) target.blur();
  openFieldMenu(target);
};

onMounted(() => document.addEventListener("contextmenu", onContextMenu));
onBeforeUnmount(() => document.removeEventListener("contextmenu", onContextMenu));
</script>
