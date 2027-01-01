<!--
  The song's progress on a BouncingSlider, for every player layout. The clock ticks 30 times a
  second, so no template reads it: the slider follows the getter by itself. Bound in a layout, it
  re-rendered that whole layout every tick, with the player closed as well.
-->
<template>
  <BouncingSlider
    :value="songTime"
    :inert="music.isMultiRoom"
    :min="0"
    :max="duration"
    :is-playing="music.getPlayState && music.showBigPlayer"
    :buffered="music.bufferedTime"
    @update:value="seek"
  />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { musicStore } from "@/store";
import { seekActiveSound } from "@/utils/AudioContext";
import BouncingSlider from "./BouncingSlider.vue";

const music = musicStore();
// Closed, in whole seconds: nobody sees it move. Not held still, or the slider would take the jump
// on opening for a seek and glide to it.
const songTime = () => {
  const time = music.getPlaySongTime.currentTime || 0;
  return music.showBigPlayer ? time : Math.floor(time);
};
const duration = computed(() => music.getPlaySongTime.duration || 1);
const seek = (time: number) => {
  if (music.getPlaySongTime?.duration) seekActiveSound(time);
};
</script>
