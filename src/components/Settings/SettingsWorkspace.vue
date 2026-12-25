<template>
  <div :class="['settings-workspace', `is-${variant}`]">
    <SettingsPanel
      :sections="sections"
      :section="resolvedSection"
      :active="activeKey"
      :searchable="searchable"
      @update:active="handleActiveUpdate"
      @action="handleAction"
    >
      <template #themeColors>
        <SettingsTheme />
      </template>

      <template #springParams>
        <SettingsSpring />
      </template>

      <template #appUpdate>
        <SettingsAppUpdate />
      </template>

      <template #dspSettings>
        <SettingsDsp />
      </template>

      <template #downloadSettings>
        <SettingsDownload />
      </template>

      <template #storageSettings>
        <SettingsStorage />
      </template>

      <template #aboutApp>
        <SettingsAbout />
      </template>
    </SettingsPanel>

    <SettingsBackground v-model="backgroundSheet" />
  </div>
</template>

<script setup lang="ts">
import SettingsAbout from "./SettingsAbout.vue";
import SettingsAppUpdate from "./SettingsAppUpdate.vue";
import SettingsBackground from "./SettingsBackground.vue";
import SettingsDownload from "./SettingsDownload.vue";
import SettingsDsp from "./SettingsDsp.vue";
import SettingsPanel from "./SettingsPanel.vue";
import SettingsSpring from "./SettingsSpring.vue";
import SettingsStorage from "./SettingsStorage.vue";
import SettingsTheme from "./SettingsTheme.vue";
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

  // Inside LyricSetting's GlassSheet: the sheet's own colours, the panel scrolls.
  &.is-modal {
    overflow: visible;
  }
}
</style>
