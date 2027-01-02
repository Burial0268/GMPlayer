<template>
  <div class="settings-search">
    <n-input
      v-model:value="query"
      clearable
      size="small"
      :placeholder="$t('setting.searchSettings')"
    >
      <template #prefix>
        <n-icon class="search-icon" :component="SearchRound" />
      </template>
    </n-input>
  </div>
</template>

<script setup lang="ts">
import { SearchRound } from "@vicons/material";

const query = defineModel<string>({ required: true });
</script>

<style lang="scss" scoped>
.settings-search {
  flex: 0 0 auto;

  .search-icon {
    font-size: 16px;
    opacity: 0.6;
  }
}
</style>
