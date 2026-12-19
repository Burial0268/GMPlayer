<template>
  <div
    ref="containerRef"
    class="control-thumb"
    :class="{ hovering, pressing, frosted }"
    :style="{
      '--thumb-x': `${thumbOffset.x}px`,
      '--thumb-y': `${thumbOffset.y}px`,
    }"
  >
    <!-- Sibling frosted surface under the plus-lighter button (same split as DesktopQueuePanel):
         backdrop-filter blurs the artwork first, then the button blends onto that blurred surface. -->
    <span v-if="frosted" class="thumb-backdrop" aria-hidden="true" />
    <button
      v-bind="attrs"
      type="button"
      @pointerenter="handlePointerEnter"
      @pointermove="handlePointerMove"
      @pointerleave="handlePointerLeave"
      @pointerdown="pressing = true"
      @pointerup="pressing = false"
      @pointercancel="pressing = false"
      @click="emit('click')"
    >
      <span />
      <span />
    </button>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref, useAttrs } from "vue";

defineOptions({
  inheritAttrs: false,
});

withDefaults(
  defineProps<{
    frosted?: boolean;
  }>(),
  {
    frosted: false,
  },
);

const emit = defineEmits<{
  click: [];
}>();

const attrs = useAttrs();
const containerRef = ref<HTMLElement | null>(null);
const hovering = ref(false);
const pressing = ref(false);
const thumbOffset = reactive({
  x: 0,
  y: 0,
});

const resetThumbOffset = () => {
  thumbOffset.x = 0;
  thumbOffset.y = 0;
};

const handlePointerMove = (event: PointerEvent) => {
  if (!hovering.value) return;
  const container = containerRef.value;
  if (!container) return;

  const button = event.currentTarget;
  if (!(button instanceof HTMLElement)) return;

  const rect = button.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const distanceX = event.clientX - centerX;
  const distanceY = event.clientY - centerY;

  if (Math.abs(distanceX) > 28 || Math.abs(distanceY) > 28) {
    resetThumbOffset();
    return;
  }

  thumbOffset.x = Math.max(-3, Math.min(3, distanceX * 0.18));
  thumbOffset.y = Math.max(-3, Math.min(3, distanceY * 0.18));
};

const handlePointerEnter = () => {
  hovering.value = true;
  resetThumbOffset();
};

const handlePointerLeave = () => {
  hovering.value = false;
  pressing.value = false;
  resetThumbOffset();
};
</script>

<style lang="scss" scoped>
// Wrapper stays free of mix-blend-mode / z-index so `.thumb-backdrop` (backdrop-filter)
// and `button` (mix-blend-mode: plus-lighter) share the outer stacking context as siblings.
.control-thumb {
  justify-self: center;
  position: relative;
  width: 100%;
  height: 100%;
  color: var(--main-cover-color, rgb(255 255 255 / 0.72));

  .thumb-backdrop,
  button {
    display: block;
    position: absolute;
    left: 0;
    top: 0;
    z-index: 3;
    width: 50px;
    height: 8px;
    border-radius: var(--radius-xs);
    opacity: var(--left-enter-opacity, 1);
    transform: translate(calc(-50% + var(--thumb-x)), calc(-50% + var(--thumb-y)))
      scale(var(--thumb-scale, 1));
    transition:
      background-color 0.18s cubic-bezier(0.25, 1, 0.5, 1),
      width 0.18s cubic-bezier(0.25, 1, 0.5, 1),
      height 0.18s cubic-bezier(0.25, 1, 0.5, 1);
    will-change: transform, width, height;
  }

  .thumb-backdrop {
    pointer-events: none;
    -webkit-backdrop-filter: blur(20px) saturate(1.4);
    backdrop-filter: blur(20px) saturate(1.4);
    background-color: rgb(0 0 0 / 0.24);
    box-shadow: 0 2px 10px rgb(0 0 0 / 0.22);
  }

  button {
    touch-action: none;
    border: none;
    padding: 0;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    color: inherit;
    cursor: none;
    mix-blend-mode: plus-lighter;

    span {
      position: absolute;
      left: 25px;
      top: 50%;
      width: 0;
      height: 0;
      margin-top: 0;
      background-color: currentColor;
      border-radius: var(--radius-lg);
      mix-blend-mode: plus-lighter;
      rotate: 0deg;
      transition:
        width 0.18s cubic-bezier(0.25, 1, 0.5, 1),
        height 0.18s cubic-bezier(0.25, 1, 0.5, 1),
        left 0.18s cubic-bezier(0.25, 1, 0.5, 1),
        margin-top 0.18s cubic-bezier(0.25, 1, 0.5, 1),
        rotate 0.18s cubic-bezier(0.25, 1, 0.5, 1);
    }
  }

  &.hovering {
    .thumb-backdrop,
    button {
      width: 25px;
      height: 25px;
    }

    button {
      background-color: color-mix(in srgb, currentColor 22%, transparent);

      span {
        left: 5px;
        width: 15px;
        height: 2px;
        margin-top: -1px;

        &:first-child {
          rotate: 45deg;
        }

        &:last-child {
          rotate: -45deg;
        }
      }
    }
  }

  &.pressing {
    .thumb-backdrop,
    button {
      --thumb-scale: 0.96;
    }
  }

  // Frosted + plus-lighter split for sharp full-bleed artwork:
  // `.thumb-backdrop` blurs and calms the cover underneath; `button` adds luminous
  // plus-lighter glow and a hairline specular rim directly onto that blurred surface.
  &.frosted {
    color: var(--main-cover-mix-color, rgb(239 239 239));

    button {
      background-color: color-mix(in srgb, currentColor 36%, transparent);
      box-shadow: inset 0 0 0 0.5px color-mix(in srgb, currentColor 28%, transparent);
    }

    &.hovering {
      .thumb-backdrop {
        background-color: rgb(0 0 0 / 0.3);
      }

      button {
        background-color: color-mix(in srgb, currentColor 44%, transparent);
      }
    }
  }
}
</style>
