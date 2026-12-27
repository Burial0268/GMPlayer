<template>
  <div :class="['player-close-handle amll-close-action', { frosted }]">
    <ControlThumb :aria-label="ariaLabel" :frosted="frosted" @click="closeBigPlayer" />
  </div>
</template>

<script setup lang="ts">
import ControlThumb from "../../ControlThumb.vue";
import { useLayerNavigation } from "@/utils/navigation";

withDefaults(
  defineProps<{
    ariaLabel?: string;
    /** Frosted glass variant for sitting directly over sharp artwork (e.g. immersive mode). */
    frosted?: boolean;
  }>(),
  {
    ariaLabel: "Close player",
    frosted: false,
  },
);

const navigation = useLayerNavigation();
const closeBigPlayer = () => navigation.closePlayer();
</script>

<style lang="scss" scoped>
// 关闭手柄挂在共享的 .left 列上（不再各自内嵌于封面/唱片/评论舞台）。
// 具体坐标由 DesktopPlayerLayout 实时测量封面/唱片舞台位置后，通过
// --close-handle-x / --close-handle-y 注入，从而在封面 ↔ 评论切换时始终
// 落在「封面上方 1.5rem」那一点、切换不跳位、全屏也精确对齐。
// 外层不设 z-index / mix-blend-mode：避免成为 stacking context 或 Backdrop Root，
// 让 ControlThumb 内的毛玻璃底板（backdrop-filter）与前景（plus-lighter）作为同级共存。
.player-close-handle {
  position: absolute;
  left: var(--close-handle-x, 50%);
  top: var(--close-handle-y, 4rem);
  width: 0;
  height: 0;
  color: var(--main-cover-color, rgb(255 255 255 / 0.72));

  &.frosted {
    color: var(--main-cover-mix-color, rgb(239 239 239));
  }
}
</style>
