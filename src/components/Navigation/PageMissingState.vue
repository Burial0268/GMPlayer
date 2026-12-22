<template>
  <div class="page-missing-state" role="status">
    <h1 class="missing-text">{{ text ?? $t("general.name.noKeywords") }}</h1>
    <n-button strong secondary round @click="navigation.closeTop()">
      {{ $t("general.name.goBack") }}
    </n-button>
  </div>
</template>

<script setup lang="ts">
/**
 * A page with nothing to show (no id, nothing found, an empty history): the message
 * and a way back. `PageLoadState` is its sibling for loading and retryable failures.
 */
import { useLayerNavigation } from "@/utils/navigation";

defineProps<{ text?: string }>();

const navigation = useLayerNavigation();
</script>

<style lang="scss" scoped>
@use "@/style/detail-header";

.page-missing-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 20px;
  padding: 30px 0 20px;
}

.missing-text {
  margin: 0;
  font-size: detail-header.$title-plain;
  font-weight: 700;
  line-height: 1.1;
}
</style>
