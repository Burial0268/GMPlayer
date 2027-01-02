<template>
  <div :class="['settings-workspace', `is-${variant}`]">
    <SettingsPanel
      v-model:active="active"
      :sections="sections"
      :section="section"
      :paged="paged"
      @open="(key) => emit('open', key)"
    />
  </div>
</template>

<script setup lang="ts">
import SettingsPanel from "./SettingsPanel.vue";
import { useSettingsSections } from "./useSettingsSections";

withDefaults(
  defineProps<{
    /** Only this section: what its links open is up to the caller. */
    section?: string;
    /** The section is a page, with its title and way back outside. */
    paged?: boolean;
    variant?: "page" | "window" | "modal";
  }>(),
  { variant: "page" },
);
const emit = defineEmits<{ open: [section: string] }>();
/** The section on show when all of them are here. */
const active = defineModel<string>("active");

const { sections } = useSettingsSections();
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
