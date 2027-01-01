<template>
  <!-- BackTop teleports to #app, so it is outside .app-layout and cannot inherit
       --layout-content-bottom; it reads the :root bottom-chrome tokens instead. z-index 999 keeps it
       above the content and the mini player (2) but under the tab bar (1000), the search layer and
       BigPlayer (2000). -->
  <n-back-top
    to="#app"
    :right="'var(--app-back-top-right)'"
    :bottom="abovePlayer ? 'var(--app-back-top-bottom-with-player)' : 'var(--app-back-top-bottom)'"
    style="
      transition:
        all var(--duration-300) var(--ease-out),
        right var(--duration-300) var(--ease-in-out);
      z-index: 999;
    "
    @click.capture="onClick"
    :show="backTopShown && !pageHold"
  />
</template>

<script setup lang="ts">
import { pageHold } from "@/utils/navigation/pageChrome";
import { backTopShown, glideToTop } from "@/utils/ui/backTop";

defineProps<{ abovePlayer: boolean }>();

// Naive's own click handler would start the native smooth scroll this replaces.
const onClick = (event: MouseEvent) => {
  if (glideToTop()) event.stopImmediatePropagation();
};
</script>
