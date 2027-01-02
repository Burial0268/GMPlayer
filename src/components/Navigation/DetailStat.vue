<template>
  <component
    :is="onClick ? 'button' : 'div'"
    :type="onClick ? 'button' : undefined"
    :class="['detail-stat', { 'touch-target': onClick }]"
    @click="onClick?.($event)"
  >
    <n-icon v-if="icon" :depth="3" :component="icon" />
    <slot />
  </component>
</template>

<script setup lang="ts">
import type { Component } from "vue";

/** One fact under a detail page's title; a button when it leads somewhere. */
defineProps<{ icon?: Component; onClick?: (event: Event) => void }>();
</script>

<style lang="scss" scoped>
.detail-stat {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 13px;

  .n-icon {
    flex: 0 0 auto;
    margin-right: 5px;
  }
}

button.detail-stat {
  cursor: pointer;
  transition: color var(--duration-200) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      color: rgb(var(--content-panel-accent-rgb, 128, 128, 128));
    }
  }
}
</style>
