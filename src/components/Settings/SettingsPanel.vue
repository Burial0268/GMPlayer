<template>
  <!-- 单分区模式：仅渲染某个分区的项（用于播放器快捷设置） -->
  <div v-if="section" class="settings-single">
    <SettingsSearch v-if="searchable" v-model="searchQuery" />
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
      <SettingsSearch v-if="searchable" v-model="searchQuery" />
      <SettingsNav :sections="visibleSections" :active="activeKey" @select="setActive" />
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
import { InboxRound } from "@vicons/material";
import SettingsItem from "./SettingsItem.vue";
import SettingsNav from "./SettingsNav.vue";
import SettingsSearch from "./SettingsSearch.vue";
import { useSettingText } from "./useSettingText";
import type {
  SettingsItem as SettingsItemSchema,
  SettingsSection,
  SettingsSectionView,
} from "./types";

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

const { t } = useI18n();
const { resolve } = useSettingText();

const activeKey = ref(props.active || props.sections[0]?.key);
const searchQuery = ref("");
/** 内容切换方向：1 = 向下（更靠后分区），-1 = 向上 */
const direction = ref(1);

watch(
  () => props.active,
  (v) => {
    if (v) activeKey.value = v;
  },
);
watch(activeKey, (v) => {
  if (v) emit("update:active", v);
});

const normalizedSearch = computed(() => searchQuery.value.trim().toLocaleLowerCase());

const matchesSearch = (item: SettingsItemSchema, section?: SettingsSection) => {
  const query = normalizedSearch.value;
  if (!query) return true;
  return [item.key, item.label, item.tip, item.buttonText, section?.label, section?.searchText]
    .map((text) => resolve(text).toLocaleLowerCase())
    .some((text) => text.includes(query));
};

const visibleSections = computed<SettingsSectionView[]>(() =>
  props.sections
    .map((section) => {
      const visibleItems = section.items.filter(
        (item) => (!item.show || item.show()) && matchesSearch(item, section),
      );
      return { ...section, count: visibleItems.length, visibleItems };
    })
    .filter(({ count }) => count > 0 || !normalizedSearch.value),
);
const activeSection = computed(
  () => visibleSections.value.find((s) => s.key === activeKey.value) ?? null,
);
const activeItems = computed(() => activeSection.value?.visibleItems ?? []);
const singleItems = computed(
  () => visibleSections.value.find((s) => s.key === props.section)?.visibleItems ?? [],
);
const contentKey = computed(() => activeKey.value ?? "settings");
const headCountLabel = computed(() => {
  const count = activeItems.value.length;
  return t(count === 1 ? "setting.itemCountSingle" : "setting.itemCount", { count });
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
    if (sections.length && !sections.some(({ key }) => key === activeKey.value)) {
      activeKey.value = sections[0].key;
    }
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

.settings-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 44px 0;
  color: var(--text-tertiary);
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

    .settings-head {
      display: none;
    }
  }
}
</style>
