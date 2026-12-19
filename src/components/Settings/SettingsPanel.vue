<template>
  <!-- 单分区模式：仅渲染某个分区的项（用于播放器快捷设置） -->
  <div v-if="section" class="settings-single">
    <div v-if="searchable" class="settings-search">
      <n-input
        v-model:value="searchQuery"
        clearable
        size="small"
        :placeholder="resolve('setting.searchSettings')"
      >
        <template #prefix>
          <n-icon class="search-icon" :component="SearchRound" />
        </template>
      </n-input>
    </div>
    <div class="settings-item-list">
      <div v-for="item in singleItems" :key="item.key" class="settings-item-row">
        <SettingsItem :item="item" @action="(k) => emit('action', k)">
          <template v-for="(_, name) in $slots" #[name]="slotProps">
            <slot :name="name" v-bind="slotProps ?? {}" />
          </template>
        </SettingsItem>
      </div>
    </div>
    <div v-if="!singleItems.length" class="settings-empty">
      <n-icon class="empty-icon" :component="InboxRound" />
      <span>{{ resolve("setting.noSettingsMatched") }}</span>
    </div>
  </div>

  <!-- 完整面板：左侧分区导航 + 右侧内容 -->
  <div v-else class="settings-panel">
    <aside class="settings-sidebar">
      <div v-if="searchable" class="settings-search">
        <n-input
          v-model:value="searchQuery"
          clearable
          size="small"
          :placeholder="resolve('setting.searchSettings')"
        >
          <template #prefix>
            <n-icon class="search-icon" :component="SearchRound" />
          </template>
        </n-input>
      </div>
      <div
        ref="navScrollWrapRef"
        :class="['settings-nav-wrap', { 'fade-left': navFadeLeft, 'fade-right': navFadeRight }]"
        @wheel="handleNavWheel"
      >
        <n-scrollbar class="settings-nav-scroll" x-scrollable @scroll="updateNavScrollFade">
          <nav ref="navRef" class="settings-nav">
            <button
              v-for="s in visibleSections"
              :key="s.key"
              type="button"
              :class="['settings-nav-item', { active: s.key === activeKey }]"
              @click="setActive(s.key)"
            >
              <span v-if="s.key === activeKey" class="nav-indicator" aria-hidden="true" />
              <span class="nav-icon">
                <n-icon v-if="s.icon" :component="s.icon" />
              </span>
              <span class="nav-label">{{ resolve(s.label) }}</span>
              <span class="nav-count s-num">{{ s.count }}</span>
            </button>
          </nav>
        </n-scrollbar>
      </div>
    </aside>

    <section class="settings-main" :data-direction="direction">
      <header v-if="activeSection" class="settings-head">
        <Transition name="settings-head-fade" mode="out-in">
          <div :key="activeSection.key" class="settings-head-inner">
            <span class="head-icon">
              <n-icon v-if="activeSection.icon" :component="activeSection.icon" />
            </span>
            <div class="head-text">
              <span class="head-title">{{ resolve(activeSection.label) }}</span>
              <span class="head-count">{{ headCountLabel }}</span>
            </div>
          </div>
        </Transition>
      </header>

      <div class="settings-content">
        <Transition name="settings-content-fade" mode="out-in">
          <n-virtual-list
            v-if="activeItems.length"
            :key="contentKey"
            class="settings-virtual-list"
            :items="activeItems"
            :item-size="SETTINGS_ITEM_ESTIMATED_SIZE"
            :item-resizable="true"
            key-field="key"
            :show-scrollbar="false"
          >
            <template #default="{ item }">
              <div class="settings-virtual-row">
                <SettingsItem :item="item" @action="(k) => emit('action', k)">
                  <template v-for="(_, name) in $slots" #[name]="slotProps">
                    <slot :name="name" v-bind="slotProps ?? {}" />
                  </template>
                </SettingsItem>
              </div>
            </template>
          </n-virtual-list>
          <div v-else :key="`${contentKey}-empty`" class="settings-content-empty">
            <div class="settings-empty">
              <n-icon class="empty-icon" :component="InboxRound" />
              <span>{{ resolve("setting.noSettingsMatched") }}</span>
            </div>
          </div>
        </Transition>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { NVirtualList } from "naive-ui";
import { useI18n } from "vue-i18n";
import { SearchRound, InboxRound } from "@vicons/material";
import SettingsItem from "./SettingsItem.vue";
import type { SettingsItem as SettingsItemSchema, SettingsSection } from "./types";

type VisibleSection = SettingsSection & {
  count: number;
  visibleItems: SettingsItemSchema[];
};

const SETTINGS_ITEM_ESTIMATED_SIZE = 84;

const props = withDefaults(
  defineProps<{
    sections: SettingsSection[];
    /** 单分区模式：仅渲染该 key 的分区 */
    section?: string;
    /** 当前激活分区（可 v-model:active） */
    active?: string;
    searchable?: boolean;
  }>(),
  {
    searchable: true,
  },
);
const emit = defineEmits<{
  (e: "action", key: string): void;
  (e: "update:active", key: string): void;
}>();

const { t, te } = useI18n();
const resolve = (x?: string) => (x ? (te(x) ? t(x) : x) : "");

const activeKey = ref(props.active || props.sections[0]?.key);
const searchQuery = ref("");
/** 内容切换方向：1 = 向下（更靠后分区），-1 = 向上 */
const direction = ref(1);

const navScrollWrapRef = ref<HTMLElement | null>(null);
const navRef = ref<HTMLElement | null>(null);
const navFadeLeft = ref(false);
const navFadeRight = ref(false);
let navResizeObserver: ResizeObserver | null = null;
let lastNavHorizontal: boolean | null = null;

const getNavScrollContainer = () =>
  navScrollWrapRef.value?.querySelector<HTMLElement>(".n-scrollbar-container") ?? null;

const isHorizontalNav = () =>
  !!navRef.value && getComputedStyle(navRef.value).flexDirection === "row";

const updateNavScrollFade = () => {
  const container = getNavScrollContainer();
  if (!container || !isHorizontalNav()) {
    navFadeLeft.value = false;
    navFadeRight.value = false;
    return;
  }
  const maxScroll = container.scrollWidth - container.clientWidth;
  if (maxScroll <= 2) {
    navFadeLeft.value = false;
    navFadeRight.value = false;
    return;
  }
  navFadeLeft.value = container.scrollLeft > 4;
  navFadeRight.value = container.scrollLeft < maxScroll - 4;
};

const scrollActiveNavIntoView = (instant = false) => {
  const container = getNavScrollContainer();
  const activeEl = navRef.value?.querySelector<HTMLElement>(".settings-nav-item.active");
  if (!container || !activeEl) {
    updateNavScrollFade();
    return;
  }
  const behavior: ScrollBehavior = instant ? "auto" : "smooth";
  if (isHorizontalNav()) {
    const targetLeft = Math.max(
      0,
      activeEl.offsetLeft - (container.clientWidth - activeEl.offsetWidth) / 2,
    );
    container.scrollTo({ left: targetLeft, behavior });
  } else {
    const itemTop = activeEl.offsetTop;
    const itemBottom = itemTop + activeEl.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (itemTop < viewTop) {
      container.scrollTo({ top: Math.max(0, itemTop - 4), behavior });
    } else if (itemBottom > viewBottom) {
      container.scrollTo({ top: itemBottom - container.clientHeight + 4, behavior });
    }
  }
  updateNavScrollFade();
};

const handleNavWheel = (event: WheelEvent) => {
  if (!isHorizontalNav()) return;
  const container = getNavScrollContainer();
  if (!container || container.scrollWidth <= container.clientWidth) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  container.scrollLeft += event.deltaY;
  updateNavScrollFade();
};

watch(
  () => props.active,
  (v) => {
    if (v) activeKey.value = v;
  },
);
watch(activeKey, (v) => {
  if (v) emit("update:active", v);
  nextTick(() => scrollActiveNavIntoView(false));
});

onMounted(() => {
  nextTick(() => {
    lastNavHorizontal = isHorizontalNav();
    scrollActiveNavIntoView(true);
  });
  if (typeof ResizeObserver !== "undefined" && navScrollWrapRef.value) {
    navResizeObserver = new ResizeObserver(() => {
      const horizontal = isHorizontalNav();
      if (lastNavHorizontal !== horizontal) {
        lastNavHorizontal = horizontal;
        scrollActiveNavIntoView(true);
      } else {
        updateNavScrollFade();
      }
    });
    navResizeObserver.observe(navScrollWrapRef.value);
    if (navRef.value) navResizeObserver.observe(navRef.value);
  }
});

onBeforeUnmount(() => {
  navResizeObserver?.disconnect();
  navResizeObserver = null;
});

const normalizedSearch = computed(() => searchQuery.value.trim().toLocaleLowerCase());

const matchesSearch = (item: SettingsItemSchema, section?: SettingsSection) => {
  const query = normalizedSearch.value;
  if (!query) return true;
  return [item.key, item.label, item.tip, item.buttonText, section?.label, section?.searchText]
    .map((text) => resolve(text).toLocaleLowerCase())
    .some((text) => text.includes(query));
};

const sectionViews = computed<VisibleSection[]>(() =>
  props.sections
    .map((sec) => {
      const visibleItems = sec.items
        .filter((item) => (item.show ? item.show() : true))
        .filter((item) => matchesSearch(item, sec));

      return {
        ...sec,
        count: visibleItems.length,
        visibleItems,
      };
    })
    .filter((sec) => sec.count > 0 || !normalizedSearch.value),
);

const visibleSections = computed(() => sectionViews.value);
const activeSection = computed(
  () => sectionViews.value.find((s) => s.key === activeKey.value) ?? null,
);
const activeItems = computed(() => activeSection.value?.visibleItems ?? []);
const singleItems = computed(
  () => sectionViews.value.find((s) => s.key === props.section)?.visibleItems ?? [],
);
const contentKey = computed(() => activeKey.value ?? "settings");
const headCountLabel = computed(() => {
  const count = activeItems.value.length;
  const key = count === 1 ? "setting.itemCountSingle" : "setting.itemCount";
  return te(key) ? t(key, { count }) : `${count}`;
});

const setActive = (key: string) => {
  if (key === activeKey.value) return;
  const next = visibleSections.value.findIndex((s) => s.key === key);
  const cur = visibleSections.value.findIndex((s) => s.key === activeKey.value);
  direction.value = next >= cur ? 1 : -1;
  activeKey.value = key;
};

watch(
  visibleSections,
  (sections) => {
    if (sections.length) {
      if (!activeKey.value || !sections.some((section) => section.key === activeKey.value)) {
        activeKey.value = sections[0].key;
      }
    }
    nextTick(() => updateNavScrollFade());
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.settings-panel {
  --settings-sidebar-width: clamp(192px, 24%, 228px);

  display: grid;
  grid-template-columns: var(--settings-sidebar-width) minmax(0, 1fr);
  gap: clamp(12px, 1.6vw, 22px);
  width: 100%;
  max-width: 1200px;
  height: 100%;
  min-height: 0;
  overflow: hidden;

  .settings-sidebar {
    width: auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 8px;
    box-sizing: border-box;
    border-radius: var(--radius-panel);
    background: color-mix(in srgb, var(--n-text-color) 3.5%, transparent);
    border: 1px solid color-mix(in srgb, var(--n-border-color) 50%, transparent);
    overflow: hidden;
  }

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
  :deep(.settings-nav-scroll) {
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
      color: var(--n-text-color-2, inherit);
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
        color: var(--n-text-color-3, currentColor);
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

  .settings-main {
    container: settings-content / inline-size;
    min-width: 0;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .settings-head {
    flex: 0 0 auto;
    padding: 2px 2px 12px;
    margin-bottom: 4px;
    border-bottom: 1px solid color-mix(in srgb, var(--n-border-color) 55%, transparent);

    .settings-head-inner {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .head-icon {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 38px;
      border-radius: var(--radius-md);
      font-size: 22px;
      color: var(--main-color);
      background-color: color-mix(in srgb, var(--main-color) 12%, transparent);
    }

    .head-text {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }

    .head-title {
      font-size: var(--font-size-title-small);
      font-weight: 600;
      line-height: var(--line-height-heading);
    }

    .head-count {
      font-size: var(--font-size-footnote);
      color: var(--text-secondary);
    }
  }

  .settings-content {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
}

.settings-virtual-list {
  width: 100%;
  height: 100%;

  :deep(.v-vl-items) {
    padding-bottom: 12px;
  }
}

.settings-virtual-row {
  width: 100%;
  padding: 4px 2px;
  box-sizing: border-box;
}

.settings-content-empty {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.settings-item-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.settings-item-row {
  width: 100%;
}

.settings-single {
  container: settings-content / inline-size;
  height: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow: visible;

  .settings-search {
    margin-bottom: 2px;
  }
}

.settings-search {
  flex: 0 0 auto;

  .search-icon {
    font-size: 16px;
    opacity: 0.6;
  }
}

.settings-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 44px 0;
  color: var(--n-text-color-3);
  font-size: 13px;

  .empty-icon {
    font-size: 40px;
    opacity: 0.4;
  }
}

.settings-head-fade-enter-active,
.settings-head-fade-leave-active,
.settings-content-fade-enter-active,
.settings-content-fade-leave-active {
  transition:
    opacity 0.16s var(--ease-out),
    transform 0.16s var(--ease-out);
}

.settings-head-fade-enter-from,
.settings-content-fade-enter-from {
  opacity: 0;
  transform: translateY(7px);
}

.settings-main[data-direction="-1"] {
  .settings-head-fade-enter-from,
  .settings-content-fade-enter-from {
    transform: translateY(-7px);
  }
}

.settings-head-fade-leave-to,
.settings-content-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.settings-main[data-direction="-1"] {
  .settings-head-fade-leave-to,
  .settings-content-fade-leave-to {
    transform: translateY(4px);
  }
}

@container settings-workspace (max-width: 680px) {
  .settings-panel {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 10px;

    .settings-sidebar {
      width: 100%;
      flex: 0 0 auto;
      gap: 8px;
      padding: 8px;
      overflow: hidden;
    }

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

    :deep(.settings-nav-scroll) {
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

    .settings-head {
      display: none;
    }
  }
}
</style>
