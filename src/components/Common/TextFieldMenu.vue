<template>
  <ActionMenu
    v-model:show="show"
    manual
    :sheet="false"
    style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
    placement="bottom-start"
    size="large"
    :z-index="Z_CONTEXT_MENU"
    :x="x"
    :y="y"
    :options="options"
    :on-clickoutside="onClickOutside"
    @select="onSelect"
  />
</template>

<script setup lang="ts">
/**
 * The app's right-click dropdown on text fields, in place of the WebView's native menu.
 * index.html swallows every other native menu and lets text fields through to this one.
 *
 * A long press is left alone: on a phone the system's selection toolbar is the menu.
 * Inputs whose selection the page cannot read (checkbox, range, number…) keep the native one.
 */
import { h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { Clipboard, Copy, Cutting, FullSelection } from "@icon-park/vue-next";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { renderIcon } from "@/utils/ui/renderIcon";
import { Z_CONTEXT_MENU } from "@/utils/ui/layers";
import { isTouchContextMenu } from "@/utils/ui/touchOnly";
import { isTauri } from "@/utils/tauri/core/runtime";

type TextField = HTMLInputElement | HTMLTextAreaElement;

const { t } = useI18n();
const show = ref(false);
const x = ref(0);
const y = ref(0);
const options = shallowRef<DropdownOption[]>([]);
let field: TextField | null = null;
let selection: [number, number] = [0, 0];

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

// execCommand is deprecated but is still the only edit that keeps the field's undo history
// and fires `input`, which v-model and n-input listen to.
const paste = async () => {
  if (!refocus()) return;
  try {
    document.execCommand("insertText", false, await readClipboard());
  } catch (error) {
    // Nothing pastable (empty, or an image), or a browser that refused clipboard access.
    console.warn("[TextFieldMenu] paste failed", error);
  }
};

// naive emits `select` only for enabled options, and inside the click, so copy keeps its
// user activation.
const onSelect = (key: string | number) => {
  close();
  if (key === "paste") void paste();
  else if (refocus()) document.execCommand(String(key));
};

const onContextMenu = (event: MouseEvent) => {
  const target = asTextField(event.target);
  if (!target || event.defaultPrevented || isTouchContextMenu(event)) return;
  event.preventDefault();
  field = target;
  selection = [target.selectionStart ?? 0, target.selectionEnd ?? 0];
  // Like the native menu, a password can be replaced but never read back out.
  const selected = selection[0] !== selection[1] && target.type !== "password";
  const editable = !target.readOnly && !target.disabled;
  options.value = [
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
  x.value = event.clientX;
  y.value = event.clientY;
  // Closed first so a second right-click moves an open menu instead of keeping it in place.
  show.value = false;
  void nextTick(() => (show.value = true));
};

onMounted(() => document.addEventListener("contextmenu", onContextMenu));
onBeforeUnmount(() => document.removeEventListener("contextmenu", onContextMenu));
</script>
