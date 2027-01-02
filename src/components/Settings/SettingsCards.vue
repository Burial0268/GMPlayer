<template>
  <div v-if="cards.length" class="settings-cards">
    <section v-for="card in cards" :key="card[0].key">
      <h2 v-if="card[0].group" class="group-title">{{ resolve(card[0].group) }}</h2>
      <div class="settings-card">
        <SettingsItem
          v-for="item in card"
          :key="item.key"
          :item="item"
          @open="(section) => emit('open', section)"
        />
      </div>
    </section>
  </div>
  <div v-else class="settings-empty">
    <n-icon class="empty-icon" :component="InboxRound" />
    <span>{{ resolve("setting.noSettingsMatched") }}</span>
  </div>
</template>

<script setup lang="ts">
import { InboxRound } from "@vicons/material";
import SettingsItem from "./SettingsItem.vue";
import { useSettingText } from "./useSettingText";
import type { SettingsItem as SettingsItemSchema } from "./types";

const props = defineProps<{ items: SettingsItemSchema[] }>();
const emit = defineEmits<{ open: [section: string] }>();

const { resolve } = useSettingText();

const cards = computed(() => {
  const list: SettingsItemSchema[][] = [];
  for (const item of props.items) {
    if (!list.length || item.group !== undefined) list.push([]);
    list[list.length - 1].push(item);
  }
  return list;
});
</script>

<style lang="scss" scoped>
.settings-cards {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

// In line with the names in the card under it.
.group-title {
  margin: 0;
  padding: 4px 20px 8px;
  font-size: var(--font-size-footnote);
  font-weight: 600;
  line-height: var(--line-height-body);
  color: var(--text-secondary);
}

.settings-card {
  overflow: hidden;
  border-radius: var(--sheet-card-radius, var(--radius-panel));
  background: var(--settings-card-bg);
}

.settings-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin: 44px 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-footnote);

  .empty-icon {
    font-size: 40px;
    opacity: 0.4;
  }
}
</style>
