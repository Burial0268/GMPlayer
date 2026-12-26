<template>
  <!-- Rows the shape of the real ones, so the list arrives without moving. -->
  <div class="datalists list-skeleton" aria-busy="true">
    <n-card
      v-for="n in ROWS"
      :key="n"
      :class="[
        'songs',
        n % 2 ? 'song-row-odd' : 'song-row-even',
        { 'song-row-first': n === 1, 'song-row-last': n === ROWS },
      ]"
      :content-style="ROW_CONTENT_STYLE"
    >
      <n-skeleton class="pic" :sharp="false" />
      <div class="name">
        <n-skeleton text style="width: 40%" />
        <n-skeleton text style="width: 24%" />
      </div>
      <div class="album" v-if="!hideAlbum"><n-skeleton text style="width: 50%" /></div>
      <div class="action" />
      <div class="time"><n-skeleton text /></div>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { ROW_CONTENT_STYLE } from "./rowContentStyle";

const ROWS = 8;
defineProps<{ hideAlbum: boolean }>();
</script>

<style lang="scss" scoped>
@use "song-row";

.datalists {
  overflow-anchor: none;
}
.datalists .songs {
  @include song-row.layout;
  pointer-events: none;
}
</style>
