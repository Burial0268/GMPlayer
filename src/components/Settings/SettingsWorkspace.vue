<template>
  <div :class="['settings-workspace', `is-${variant}`]">
    <SettingsPanel
      :sections="sections"
      :section="resolvedSection"
      :active="activeKey"
      :searchable="searchable"
      @update:active="handleActiveUpdate"
      @action="handleAction"
    />

    <SettingsBackground v-model="backgroundSheet" />
  </div>
</template>

<script setup lang="ts">
import SettingsBackground from "./SettingsBackground.vue";
import SettingsPanel from "./SettingsPanel.vue";
import { useResetApp } from "./useResetApp";
import { SETTINGS_SECTION_ALIASES, useSettingsSections } from "./useSettingsSections";

const props = withDefaults(
  defineProps<{
    section?: string;
    active?: string;
    searchable?: boolean;
    variant?: "page" | "window" | "modal";
  }>(),
  {
    searchable: true,
    variant: "page",
  },
);

const emit = defineEmits<{
  (e: "update:active", key: string): void;
}>();

const { sections } = useSettingsSections();
const resetApp = useResetApp();

const resolveSectionKey = (key?: string) => (key ? (SETTINGS_SECTION_ALIASES[key] ?? key) : key);
const activeKey = ref(resolveSectionKey(props.active) ?? "appearance");
const resolvedSection = computed(() => resolveSectionKey(props.section));

watch(
  () => props.active,
  (value) => {
    const next = resolveSectionKey(value);
    if (next) activeKey.value = next;
  },
);

const handleActiveUpdate = (key: string) => {
  activeKey.value = key;
  emit("update:active", key);
};

const backgroundSheet = ref<"eplor" | "blur" | null>(null);

const handleAction = (key: string) => {
  if (key === "openEploryConfig") backgroundSheet.value = "eplor";
  else if (key === "openBlurConfig") backgroundSheet.value = "blur";
  else if (key === "resetApp") resetApp();
};
</script>

<style lang="scss" scoped>
.settings-workspace {
  container: settings-workspace / inline-size;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  --settings-card-bg: var(--surface-elevated);

  // Inside LyricSetting's GlassSheet: the sheet's own colours, the panel scrolls.
  &.is-modal {
    overflow: visible;
    --settings-card-bg: var(--sheet-fill);
  }

  // The content panel is as white as a card, so a card on it is a tint.
  @media (min-width: 769px) {
    &.is-page {
      --settings-card-bg: color-mix(in srgb, var(--text-primary) 4%, transparent);
    }
  }
}
</style>
