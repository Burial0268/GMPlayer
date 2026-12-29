<template>
  <!-- 单分区模式：仅渲染某个分区的项（播放器快捷设置、手机上的分区页） -->
  <div v-if="section" class="settings-single">
    <SettingsSearch v-if="searchable" v-model="searchQuery" />
    <SettingsCards :items="singleItems" @action="(key) => emit('action', key)" />
  </div>

  <!-- 完整面板：左侧分区导航 + 右侧内容 -->
  <div v-else class="settings-panel">
    <aside class="settings-sidebar">
      <SettingsSearch v-if="searchable" v-model="searchQuery" />
      <SettingsNav :sections="visibleSections" :active="activeKey" @select="setActive" />
    </aside>

    <section class="settings-main" :data-direction="direction">
      <Transition name="settings-content-fade" mode="out-in">
        <div :key="activeKey" class="settings-scroll">
          <n-scrollbar>
            <SettingsCards :items="activeItems" @action="(key) => emit('action', key)" />
          </n-scrollbar>
        </div>
      </Transition>
    </section>
  </div>
</template>

<script setup lang="ts">
import SettingsCards from "./SettingsCards.vue";
import SettingsNav from "./SettingsNav.vue";
import SettingsSearch from "./SettingsSearch.vue";
import { useSettingText } from "./useSettingText";
import type {
  SettingsItem as SettingsItemSchema,
  SettingsSection,
  SettingsSectionView,
} from "./types";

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
    .map((section) => ({
      ...section,
      visibleItems: section.items.filter(
        (item) => (!item.show || item.show()) && matchesSearch(item, section),
      ),
    }))
    .filter(({ visibleItems }) => visibleItems.length > 0 || !normalizedSearch.value),
);
const itemsOf = (key?: string) =>
  visibleSections.value.find((s) => s.key === key)?.visibleItems ?? [];
const activeItems = computed(() => itemsOf(activeKey.value));
const singleItems = computed(() => itemsOf(props.section));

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
  display: grid;
  grid-template-columns: clamp(192px, 24%, 228px) minmax(0, 1fr);
  gap: clamp(16px, 2cqi, 28px);
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;

  .settings-sidebar {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow: hidden;
  }

  .settings-main {
    container: settings-content / inline-size;
    min-width: 0;
    min-height: 0;
    overflow: hidden;

    .settings-scroll {
      height: 100%;
    }

    .settings-cards {
      padding-bottom: 12px;
    }
  }
}

.settings-single {
  container: settings-content / inline-size;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.settings-content-fade-enter-active,
.settings-content-fade-leave-active {
  transition:
    opacity 0.16s var(--ease-out),
    transform 0.16s var(--ease-out);
}

.settings-content-fade-enter-from {
  opacity: 0;
  transform: translateY(7px);
}

.settings-content-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.settings-main[data-direction="-1"] {
  .settings-content-fade-enter-from {
    transform: translateY(-7px);
  }

  .settings-content-fade-leave-to {
    transform: translateY(4px);
  }
}

@container settings-workspace (max-width: 680px) {
  .settings-panel {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 10px;
  }
}
</style>
