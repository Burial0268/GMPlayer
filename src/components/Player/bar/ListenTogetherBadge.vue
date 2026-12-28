<template>
  <n-badge
    :value="listenTogether.onlineCount"
    :max="99"
    :show="listenTogether.isInRoom"
    color="var(--player-accent-color)"
  >
    <slot />
  </n-badge>
</template>

<script setup lang="ts">
/** How many are in the listen-together room, on the bar's button that leads to it or on its cover. */
import { listenTogetherStore } from "@/store";

const listenTogether = listenTogetherStore();
</script>

<style lang="scss" scoped>
:deep(.n-badge-sup) {
  height: 14px;
  line-height: 14px;
  min-width: 14px;
  padding: 0 3px;
  box-sizing: border-box;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  color: var(--n-color-embedded);
  // A ring in the bar's own colour cuts the badge out of the icon, and out of the hover fill.
  box-shadow: 0 0 0 2px var(--player-surface-bg);
}
</style>
