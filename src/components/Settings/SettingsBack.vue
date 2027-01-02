<!-- The title of a section that a link opened, and the way back to where the link is. -->
<template>
  <header v-if="section?.parent" class="settings-back">
    <button
      type="button"
      class="back"
      :aria-label="$t('general.name.goBack')"
      @click="emit('back', section.parent)"
    >
      <n-icon :size="22" :component="ArrowBackRound" />
    </button>
    <h2 class="name">{{ resolve(section.label) }}</h2>
  </header>
</template>

<script setup lang="ts">
import { ArrowBackRound } from "@vicons/material";
import { useSettingText } from "./useSettingText";
import type { SettingsSection } from "./types";

defineProps<{ section?: SettingsSection }>();
const emit = defineEmits<{ back: [section: string] }>();

const { resolve } = useSettingText();
</script>

<style lang="scss" scoped>
.settings-back {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 14px;
}

.back {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background-color var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      background-color: var(--hover-overlay);
    }
  }
}

.name {
  margin: 0;
  font-size: var(--font-size-title-small);
  font-weight: 700;
  line-height: var(--line-height-heading);
}
</style>
