<!--
  The incoming song's cover, faded in over the current one by an AutoMix. The one reader of `mix`,
  which moves up to 255 times per crossfade: read in a player layout it would re-render all of it,
  and as a CSS variable on the root each step restyled the whole document (58 ms in WebKit).
-->
<template>
  <img class="automix-in" :style="{ opacity: mix }" alt="" />
</template>

<script setup lang="ts">
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";

const { mix } = useAutoMixVisual();
</script>
