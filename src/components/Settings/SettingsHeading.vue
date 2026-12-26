<template>
  <div class="custom-heading">
    <div class="name">
      {{ title }}
      <span class="tip">{{ tip }}</span>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{ title: string; tip: string }>();
</script>

<style lang="scss" scoped>
.custom-heading {
  width: 100%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;

  .name {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--font-size-body);
    font-weight: 500;
    color: var(--text-primary);

    .tip {
      font-size: var(--font-size-footnote);
      font-weight: 400;
      color: var(--text-secondary);
    }
  }
}
</style>
