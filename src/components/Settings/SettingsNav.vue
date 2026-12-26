<template>
  <div
    ref="wrap"
    :class="['settings-nav-wrap', { 'fade-left': fadeLeft, 'fade-right': fadeRight }]"
    @wheel="onWheel"
  >
    <n-scrollbar class="settings-nav-scroll" x-scrollable @scroll="updateFade">
      <nav ref="nav" class="settings-nav">
        <button
          v-for="{ key, label, icon, count } in sections"
          :key="key"
          type="button"
          :class="['settings-nav-item', { active: key === active }]"
          @click="$emit('select', key)"
        >
          <span v-if="key === active" class="nav-indicator" aria-hidden="true" />
          <span class="nav-icon">
            <n-icon v-if="icon" :component="icon" />
          </span>
          <span class="nav-label">{{ resolve(label) }}</span>
          <span class="nav-count s-num">{{ count }}</span>
        </button>
      </nav>
    </n-scrollbar>
  </div>
</template>

<script setup lang="ts">
import { useSettingText } from "./useSettingText";
import type { SettingsSectionView } from "./types";

const props = defineProps<{ sections: SettingsSectionView[]; active?: string }>();
defineEmits<{ select: [key: string] }>();

const { resolve } = useSettingText();
const wrap = useTemplateRef<HTMLElement>("wrap");
const nav = useTemplateRef<HTMLElement>("nav");
/** The narrow layout is a strip that scrolls sideways; its cut ends fade. */
const fadeLeft = ref(false);
const fadeRight = ref(false);

const scroller = () => wrap.value?.querySelector<HTMLElement>(".n-scrollbar-container");
const isStrip = () => !!nav.value && getComputedStyle(nav.value).flexDirection === "row";

function updateFade() {
  const box = scroller();
  const hidden = box && isStrip() ? box.scrollWidth - box.clientWidth : 0;
  fadeLeft.value = hidden > 2 && box!.scrollLeft > 4;
  fadeRight.value = hidden > 2 && box!.scrollLeft < hidden - 4;
}

function showActive(behavior: ScrollBehavior) {
  const box = scroller();
  const item = nav.value?.querySelector<HTMLElement>(".settings-nav-item.active");
  if (box && item) {
    if (isStrip()) {
      const left = item.offsetLeft - (box.clientWidth - item.offsetWidth) / 2;
      box.scrollTo({ left: Math.max(0, left), behavior });
    } else {
      const top = item.offsetTop;
      const bottom = top + item.offsetHeight;
      if (top < box.scrollTop) {
        box.scrollTo({ top: Math.max(0, top - 4), behavior });
      } else if (bottom > box.scrollTop + box.clientHeight) {
        box.scrollTo({ top: bottom - box.clientHeight + 4, behavior });
      }
    }
  }
  updateFade();
}

function onWheel(event: WheelEvent) {
  const box = scroller();
  if (!box || !isStrip() || box.scrollWidth <= box.clientWidth) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  box.scrollLeft += event.deltaY;
  updateFade();
}

watch(
  () => props.active,
  () => showActive("smooth"),
  { flush: "post" },
);
watch(() => props.sections, updateFade, { flush: "post" });

let wasStrip: boolean | undefined;
const observer = new ResizeObserver(() => {
  const strip = isStrip();
  if (strip === wasStrip) return updateFade();
  wasStrip = strip;
  showActive("auto");
});
onMounted(() => {
  observer.observe(wrap.value!);
  observer.observe(nav.value!);
});
onBeforeUnmount(() => observer.disconnect());
</script>

<style lang="scss" scoped>
.settings-nav-wrap {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

// `n-scrollbar` forwards to an internal component without the scoped attribute, so the
// selector must enter `:deep()` before `.settings-nav-scroll` to actually match.
.settings-nav-wrap :deep(.settings-nav-scroll) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  height: auto;
  display: flex;
  flex-direction: column;

  > .n-scrollbar-container {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    height: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
  }

  // `x-scrollable` (needed for the compact horizontal strip) writes `width: fit-content`
  // inline; lock the content width to the sidebar column so items never overflow right.
  .n-scrollbar-content {
    width: 100% !important;
    min-width: 0 !important;
  }

  > .n-scrollbar-rail--horizontal {
    display: none;
  }
}

.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  min-width: 0;
  padding: 2px;
  box-sizing: border-box;

  .settings-nav-item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    min-height: 38px;
    padding: 8px 10px;
    box-sizing: border-box;
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: inherit;
    font-size: 14px;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    transition:
      color var(--duration-200) var(--ease-out),
      background-color var(--duration-200) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        color: var(--n-text-color);
        background-color: color-mix(in srgb, var(--n-text-color) 6%, transparent);
      }
    }

    &.active {
      color: var(--main-color);

      @media (hover: hover) {
        &:hover {
          background-color: transparent;
        }
      }

      .nav-icon {
        color: var(--main-color);
      }

      .nav-count {
        color: var(--main-color);
        background-color: color-mix(in srgb, var(--main-color) 18%, transparent);
        opacity: 1;
      }
    }

    .nav-indicator {
      position: absolute;
      inset: 0;
      z-index: 0;
      border-radius: var(--radius-md);
      background-color: color-mix(in srgb, var(--main-color) 14%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--main-color) 22%, transparent);
      pointer-events: none;
    }

    .nav-icon {
      position: relative;
      z-index: 1;
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      color: currentColor;
      transition: color var(--duration-200) var(--ease-out);
    }

    .nav-label {
      position: relative;
      z-index: 1;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }

    .nav-count {
      position: relative;
      z-index: 1;
      flex: 0 0 auto;
      box-sizing: border-box;
      min-width: 24px;
      height: 19px;
      padding: 0 6px;
      border-radius: var(--radius-pill);
      background-color: color-mix(in srgb, var(--n-text-color) 8%, transparent);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      line-height: 19px;
      text-align: center;
      opacity: 0.72;
      transition:
        color var(--duration-200) var(--ease-out),
        background-color var(--duration-200) var(--ease-out);
    }
  }
}

@container settings-workspace (max-width: 680px) {
  .settings-nav-wrap {
    flex: 0 0 auto;

    &.fade-left:not(.fade-right) {
      -webkit-mask-image: linear-gradient(to right, transparent 0, #000 20px, #000 100%);
      mask-image: linear-gradient(to right, transparent 0, #000 20px, #000 100%);
    }

    &.fade-right:not(.fade-left) {
      -webkit-mask-image: linear-gradient(
        to right,
        #000 0,
        #000 calc(100% - 20px),
        transparent 100%
      );
      mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 20px), transparent 100%);
    }

    &.fade-left.fade-right {
      -webkit-mask-image: linear-gradient(
        to right,
        transparent 0,
        #000 20px,
        #000 calc(100% - 20px),
        transparent 100%
      );
      mask-image: linear-gradient(
        to right,
        transparent 0,
        #000 20px,
        #000 calc(100% - 20px),
        transparent 100%
      );
    }
  }

  .settings-nav-wrap :deep(.settings-nav-scroll) {
    flex: 0 0 auto;
    height: auto;

    > .n-scrollbar-container {
      overflow-x: auto;
      overflow-y: hidden;
    }

    .n-scrollbar-content {
      width: max-content !important;
      min-width: 100% !important;
    }

    > .n-scrollbar-rail--horizontal {
      display: block;
    }
  }

  .settings-nav {
    flex-direction: row;
    width: max-content;
    gap: 4px;
    padding: 2px;

    .settings-nav-item {
      width: auto;
      min-height: 34px;
      padding: 6px 10px;
      gap: 6px;
      font-size: 13px;
      flex: 0 0 auto;

      .nav-icon {
        font-size: 16px;
      }

      .nav-label {
        flex: 0 0 auto;
        white-space: nowrap;
      }
    }
  }
}
</style>
