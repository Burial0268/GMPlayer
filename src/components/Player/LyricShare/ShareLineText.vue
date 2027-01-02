<template>
  <!-- A line in the rows it was broken into; its type comes from where it is shown. -->
  <div class="text">
    <template v-for="(units, r) in layout.rows" :key="r">
      <br v-if="r" />
      <template v-for="(unit, u) in units" :key="u">
        <span v-if="layout.wordSpans && !unit.isSpace">{{ unit.text }}</span>
        <template v-else>{{ unit.text }}</template>
      </template>
    </template>
  </div>
  <div v-for="(sub, i) in layout.subs" :key="i" class="sub">{{ sub }}</div>
</template>

<script setup lang="ts">
import type { LineLayout } from "@gmplayer/lyrics/lineBreak";

defineProps<{ layout: LineLayout }>();
</script>
