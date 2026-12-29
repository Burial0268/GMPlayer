<template>
  <n-dropdown
    v-if="!asSheet && manual"
    v-bind="manualDropdownAttrs"
    trigger="manual"
    :options="options"
    :show="open"
    :z-index="zIndex"
    :menu-props="dropdownMenuProps"
    @update:show="open = $event"
    @select="onSelect"
  />
  <n-dropdown
    v-else-if="!asSheet"
    v-bind="$attrs"
    :options="options"
    :z-index="zIndex"
    :menu-props="dropdownMenuProps"
    @update:show="open = $event"
    @select="onSelect"
  >
    <slot />
  </n-dropdown>
  <template v-else>
    <!-- display: contents keeps the trigger where the layout put it; clicks still bubble here. -->
    <span v-if="!manual" class="action-menu-trigger" @click="open = true"><slot /></span>
    <GlassSheet v-model:show="open" :label="label ?? $t('player.controls.more')" :z-index="zIndex">
      <template v-if="$slots.header" #header><slot name="header" /></template>
      <section v-for="(group, index) in groups" :key="index" class="sheet-group">
        <button
          v-for="option in group"
          :key="option.key"
          type="button"
          class="sheet-row"
          :disabled="option.disabled"
          @click="run(option)"
        >
          <span v-if="option.icon" class="row-icon action-menu-icon">
            <component :is="option.icon" />
          </span>
          <span class="row-label text-hidden">{{ option.label }}</span>
        </button>
      </section>
    </GlassSheet>
  </template>
</template>

<script setup lang="ts">
/**
 * A "more" menu that is a dropdown on desktop and a GlassSheet tray at mobile
 * width, like the song list's action sheet and the big player's "more".
 *
 * Takes naive's `DropdownOption`s as they are written for `n-dropdown` —
 * `show`, `disabled`, `icon`, `props.onClick` and `divider`s (which split the
 * sheet into groups) — so a call site only swaps the tag. Other attributes
 * (`placement`, `trigger`, …) go to the dropdown.
 *
 * `manual` is the right-click form: no trigger slot, the caller owns `v-model:show`
 * and passes `x`/`y`/`on-clickoutside` for the dropdown. `sheet` picks the form per
 * opening (a long press asks for the tray, see `isTouchContextMenu`); left unset, the
 * mobile width decides.
 *
 * Submenus (`children`) become one tray section each, so a nested right-click menu
 * offers everything on a phone too; a grandchild list (a submenu inside a submenu)
 * is spelled out as rows prefixed with its parent's label.
 *
 * The dropdown wears the tray's glass (`.action-menu-dropdown` below) and keeps a
 * submenu open while the pointer heads for it (`useMenuAim`). A caller's `menu-props`
 * is merged over both.
 */
import { computed, mergeProps, onBeforeUnmount, useAttrs, watch } from "vue";
import type { DropdownOption, DropdownProps } from "naive-ui";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useMenuAim } from "@/composables/useMenuAim";

defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{
    options: DropdownOption[] | null;
    label?: string;
    manual?: boolean;
    /** Tray (true) or dropdown (false) for this opening; unset follows the mobile width. */
    sheet?: boolean;
    zIndex?: number;
    menuProps?: DropdownProps["menuProps"];
  }>(),
  { label: undefined, manual: false, sheet: undefined, zIndex: undefined, menuProps: undefined },
);

// naive writes its theme variables inline on the menu, so these go inline too.
const MENU_PROPS = {
  class: "action-menu-dropdown",
  style: {
    padding: "6px",
    overflow: "visible",
    "--n-color": "transparent",
    "--n-box-shadow": "none",
    "--n-border-radius": "var(--radius-md)",
    "--n-font-size": "14px",
    "--n-option-height": "36px",
    "--n-option-color-hover":
      "color-mix(in srgb, var(--content-panel-bg, #fff) 82%, var(--main-color) 18%)",
    "--n-option-color-active": "color-mix(in srgb, var(--main-color) 18%, transparent)",
    "--n-option-text-color-hover": "var(--main-color)",
    "--n-option-text-color-active": "var(--main-color)",
    "--n-prefix-color": "currentColor",
    "--n-suffix-color": "currentColor",
    "--n-divider-color": "var(--acrylic-border, rgba(0, 0, 0, 0.08))",
  },
};
const menuAim = useMenuAim();
type MenuProps = NonNullable<DropdownProps["menuProps"]>;
const dropdownMenuProps: MenuProps = (option, options) =>
  mergeProps(
    menuAim(option),
    MENU_PROPS,
    props.menuProps?.(option, options) ?? {},
  ) as ReturnType<MenuProps>;
const emit = defineEmits<{ select: [key: string | number, option: DropdownOption] }>();

// GlassSheet's own bottom-sheet breakpoint (PLAYLIST_SHEET_MEDIA_QUERY, 768px).
const { isMobile } = useResponsiveLayout(768);
// Local when the caller does not bind it (the trigger form), the caller's in manual form.
const open = defineModel<boolean>("show", { default: false });

const attrs = useAttrs();
const asSheet = computed(() => props.sheet ?? isMobile.value);
watch(asSheet, () => {
  if (!props.manual) open.value = false;
});

// On macOS/Linux, `contextmenu` fires between right `mousedown` and `mouseup`. Right-clicking a
// second item while a manual menu is open reopens it before `mouseup`, and naive's `clickoutside`
// fires on `mouseup` and would immediately close the newly positioned menu. Track whether `open`
// advanced since the right-button press so only right-clicks that did not reopen the menu dismiss.
let openSeq = 0;
let seqAtRightDown = -1;
const onRightMouseDown = (event: MouseEvent) => {
  if (event.button === 2) seqAtRightDown = openSeq;
};
watch(
  () => props.manual && !asSheet.value && open.value,
  (active) => {
    if (active) {
      openSeq += 1;
      document.addEventListener("mousedown", onRightMouseDown, true);
    } else {
      document.removeEventListener("mousedown", onRightMouseDown, true);
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => document.removeEventListener("mousedown", onRightMouseDown, true));

const manualDropdownAttrs = computed(() => {
  const {
    onClickoutside,
    "on-clickoutside": kebabClickoutside,
    ...rest
  } = attrs as Record<string, unknown>;
  const handler = (onClickoutside ?? kebabClickoutside) as
    | ((event: MouseEvent) => void)
    | undefined;
  if (!handler) return rest;
  return {
    ...rest,
    onClickoutside: (event: MouseEvent) => {
      if (event.button === 2 && openSeq !== seqAtRightDown) return;
      handler(event);
    },
  };
});

const visible = (options: DropdownOption[] | undefined) =>
  (options ?? []).filter((option) => option.show !== false);

// Rows of one submenu; a nested submenu is spelled out under its own label.
const rowsOf = (options: DropdownOption[] | undefined): DropdownOption[] =>
  visible(options).flatMap((option) =>
    option.type === "divider"
      ? []
      : option.children
        ? visible(option.children as DropdownOption[])
            .filter((child) => child.type !== "divider")
            .map((child) => ({
              ...child,
              icon: child.icon ?? option.icon,
              label: `${option.label} · ${child.label}`,
            }))
        : [option],
  );

const groups = computed(() => {
  const result: DropdownOption[][] = [[]];
  for (const option of visible(props.options ?? [])) {
    if (option.type === "divider") result.push([]);
    else if (option.children) result.push(rowsOf(option.children as DropdownOption[]), []);
    else result[result.length - 1].push(option);
  }
  return result.filter((group) => group.length);
});

const onSelect = (key: string | number, option: DropdownOption) => emit("select", key, option);

// Close first, then act, so the closing animation starts in the same frame as a navigation.
const run = (option: DropdownOption) => {
  open.value = false;
  (option.props as { onClick?: () => void } | undefined)?.onClick?.();
  emit("select", option.key as string | number, option);
};
</script>

<style lang="scss" scoped>
.action-menu-trigger {
  display: contents;
}

.action-menu-icon {
  display: flex;
  font-size: 20px;
}
</style>

<style lang="scss">
@use "@/style/material";

// The dropdown is teleported out of this component, hence an unscoped block. The fill and the
// blur are the ::before layer's; the box itself carries no filter (see below).
.action-menu-dropdown.n-dropdown-menu {
  border: 1px solid var(--material-border);
  background-color: transparent;
  box-shadow:
    0 18px 46px rgb(0 0 0 / 14%),
    inset 0 1px 0 var(--material-highlight);
  box-sizing: border-box;
  min-width: min(188px, calc(100vw - 20px));
  max-width: min(248px, calc(100vw - 20px));
}

// 二级菜单是**一级菜单那个 div 的后代**，不是它的兄弟：naive-ui 的 DropdownOption 把
// 子菜单的 VFollower `to` 指向 `popoverBody`，也就是上一级 .n-dropdown-menu 本身
// （`scrollable` 为假时干脆不 teleport，落在 option 里，同样是后代）。
//
// 而带 backdrop-filter 的元素会成为 backdrop root：后代的 backdrop-filter 只能采样这一
// 组内部，组外的页面内容它看不到。于是二级菜单的模糊采到一片空白，只剩平涂底色。
//
// 所以一级的毛玻璃挪到 ::before 垫层上：盒子本身不带 filter 就不是 backdrop root，
// 二级才采得到页面。垫层 z-index:-1，压在边框、内阴影和选项之下。
.action-menu-dropdown.n-dropdown-menu::before {
  content: "";
  position: absolute;
  // 撑到 border box。边框是半透明的，垫层只盖 padding box 会沿着四边留一圈没模糊的缝。
  inset: -1px;
  z-index: -1;
  border-radius: calc(var(--radius-panel) + 1px);
  background-color: var(--material-popup-bg);
  @include material.popup-filter;
  pointer-events: none;
}

// 但一级自己开合时也在做 opacity 动画，会把垫层和页面隔开：动画期间背后的字清晰透出，
// 结束那一刻才糊上。这几帧模糊改挂盒子自己身上；此时没有要采样页面的二级。
.action-menu-dropdown.n-dropdown-menu:is(
    .popover-transition-enter-active,
    .popover-transition-leave-active
  ) {
  @include material.popup-filter;

  &::before {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}

// 二级反过来，挂在元素自己身上而不是垫层上。祖先已经不再是 backdrop root，它直接就能
// 采到页面；而 hover 展开动画（naive-ui 的 fade-in-scale-up）animate 的正是这个元素的
// opacity —— opacity 只隔离**后代**的 backdrop-filter，不隔离元素自身的，所以挂元素上
// 动画全程都是真模糊，挂垫层上则要等动画结束那一刻才「啪」地出现。
.action-menu-dropdown .action-menu-dropdown.n-dropdown-menu {
  background-color: var(--material-popup-bg);
  @include material.popup-filter;

  &::before {
    display: none;
  }
}

// Level 2 is a backdrop root, so a 3rd-level submenu cannot blur the page behind it; give it a
// solid elevated backing so its text stays legible.
.action-menu-dropdown .action-menu-dropdown .action-menu-dropdown.n-dropdown-menu {
  background-color: var(--material-solid-bg);
}

// `show-arrow`: naive paints the arrow with --n-color, transparent above.
.action-menu-dropdown.n-popover-shared .n-popover-arrow-wrapper .n-popover-arrow {
  background-color: var(--material-popup-bg);
  @include material.popup-filter;
}

.action-menu-dropdown {
  &.n-dropdown-menu--scrollable,
  .n-dropdown-menu--scrollable {
    overflow: visible;
    max-height: min(420px, calc(100vh - 20px));
    max-height: min(420px, calc(100dvh - 20px));
  }

  .n-dropdown-menu__content {
    box-sizing: border-box;
    max-width: 100%;
  }

  .n-scrollbar {
    max-height: min(420px, calc(100vh - 20px));
    max-height: min(420px, calc(100dvh - 20px));
    overscroll-behavior: contain;
    scrollbar-width: thin;

    &::-webkit-scrollbar {
      width: 6px;
      height: 6px;
    }

    &::-webkit-scrollbar-thumb {
      border-radius: 999px;
      background: color-mix(in srgb, var(--text-tertiary) 45%, transparent);
    }
  }

  .n-dropdown-option-body {
    border-radius: var(--radius-md);

    &::before {
      left: 0;
      right: 0;
      border-radius: var(--radius-md);
    }
  }

  .n-dropdown-option-body__prefix {
    color: var(--main-color);
  }

  .n-dropdown-option-body__label {
    letter-spacing: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .n-dropdown-divider {
    margin: 6px 8px;
  }
}
</style>
