<template>
  <n-tooltip
    :z-index="Z_OVERLAY"
    v-bind="$attrs"
    :delay="300"
    :disabled="disabled || isTouchOnly()"
  >
    <template #trigger><slot /></template>
    <slot name="content">{{ label }}</slot>
  </n-tooltip>
</template>

<script setup lang="ts">
/**
 * The app's hover hint: naive's tooltip (glass, see interfaceTheme) after a short rest, and
 * never on touch, where a tap opens it without a leave to close it. The hint is visual only;
 * the trigger keeps its own aria-label. The `content` slot replaces the label when it needs
 * markup. Other attributes (`placement`, …) go to the tooltip.
 */
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { Z_OVERLAY } from "@/utils/ui/layers";

defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ label: string; disabled?: boolean }>(), { disabled: false });
</script>
