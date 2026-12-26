<template>
  <div class="lyrics-panel" @mouseenter="hovered = true" @mouseleave="hovered = false">
    <RollingLyrics
      @mouseenter="showTip(true)"
      @mouseleave="showTip(false)"
      @lineClick="showTip(false)"
    />
    <LyricOffsetControl
      class="desktop-lyric-offset"
      :visible="hovered"
      :showSettings="setting.showLyricSetting"
      @openSettings="$emit('openSettings')"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { settingStore } from "@/store";
import RollingLyrics from "../../RollingLyrics.vue";
import LyricOffsetControl from "../LyricOffsetControl.vue";

const emit = defineEmits<{
  /** The pointer is on the lyrics and `lrcMousePause` wants "click to play from here" said. */
  tip: [show: boolean];
  openSettings: [];
}>();

const setting = settingStore();
const hovered = ref(false);
const showTip = (over: boolean) => emit("tip", over && setting.lrcMousePause);
</script>

<style lang="scss" scoped>
.lyrics-panel {
  height: 100%;
  display: flex;
  justify-content: center;
  flex-direction: column;
  position: relative;
}

// Centred on the big player's right rail; the layout around this panel says how far its right edge
// sits from the window's.
.desktop-lyric-offset {
  position: absolute;
  right: calc(var(--bplayer-rail-right) - var(--lyrics-inset-right));
  width: var(--bplayer-rail-button);
  top: 50%;
  transform: translateY(-50%);
}
</style>
