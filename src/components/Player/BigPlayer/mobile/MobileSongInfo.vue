<!--
  The song name and artists of one layer. They hold the room for the floating ones
  (`MobileSharedText`), which land on exactly this spot, and show themselves only while there is none.
-->
<template>
  <div ref="root" class="mobile-song-info">
    <!-- Hidden by opacity, on a box of its own: a screen reader still reads it, and the text's own
         opacity is what the floating one takes over. -->
    <div :class="{ 'is-shared': name.metrics.value }">
      <div class="name">{{ name.content.value }}</div>
    </div>
    <div v-if="artists.content.value" :class="{ 'is-shared': artists.metrics.value }">
      <div :class="['artists', { 'text-hidden': artists.metrics.value }]">
        <template v-if="artists.metrics.value">{{ artists.content.value }}</template>
        <OverflowMarquee v-else :speed="32">{{ artists.content.value }}</OverflowMarquee>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { useMobilePlayer } from "./context";

const props = defineProps<{ layer: "cover" | "header" }>();

const { shared } = useMobilePlayer();
const { name, artists } = shared.texts;
const root = props.layer === "cover" ? shared.slots.coverInfo : shared.slots.headerInfo;
</script>

<style lang="scss" scoped>
.mobile-song-info {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.name,
.artists {
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
}

.name {
  margin-bottom: var(--info-gap);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--info-name);
  font-weight: 600;
  opacity: var(--mobile-title-opacity);
}

.artists {
  font-size: var(--info-artists);
  opacity: var(--mobile-artists-opacity);
}

.is-shared {
  opacity: 0;
}
</style>
