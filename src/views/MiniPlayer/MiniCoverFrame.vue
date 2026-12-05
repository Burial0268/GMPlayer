<template>
  <div v-if="visible" v-button class="mini-cover-frame" :style="frameStyle" @click="$emit('click')">
    <img :src="coverUrl" alt="cover" />
  </div>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
defineProps<{
  visible: boolean;
  frameStyle: Record<string, string>;
  coverUrl: string;
}>();

defineEmits<{
  click: [];
}>();
</script>

<style lang="scss" scoped>
.mini-cover-frame {
  position: absolute;
  width: 0px;
  height: 0px;
  overflow: hidden;
  cursor: pointer;
  pointer-events: auto;
  z-index: 60;
  box-shadow: 0px 6px 24px rgba(0, 0, 0, 0.35);
  transition:
    width var(--duration-400) ease,
    height var(--duration-400) ease,
    left var(--duration-400) ease,
    top var(--duration-400) ease,
    border-radius var(--duration-400) ease;

  img {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  &:active {
    opacity: 0.9;
  }
}
</style>
