<template>
  <div class="mobile-header-actions">
    <n-icon
      v-button
      :aria-label="$t(liked ? 'player.controls.unlike' : 'player.controls.like')"
      :size="size"
      :component="liked ? StarRound : StarBorderRound"
      @click.stop="toggleLike"
    />
    <n-icon
      v-button
      :aria-label="$t('player.controls.more')"
      :size="size"
      :component="MoreVertRound"
      @click.stop="openMenu"
    />
  </div>
</template>

<script setup lang="ts">
import { MoreVertRound, StarBorderRound, StarRound } from "@vicons/material";
import { usePlaybackActions } from "@/composables/usePlaybackActions";
import { vButton } from "@/utils/ui/buttonRole";
import { useMobilePlayer } from "./context";

defineProps<{ size: string }>();

const { openMenu } = useMobilePlayer();
const { liked, toggleLike } = usePlaybackActions();
</script>

<style lang="scss" scoped>
.mobile-header-actions {
  display: flex;
  align-items: center;

  .n-icon {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.8;
    cursor: pointer;

    &:active {
      opacity: 0.5;
    }
  }
}
</style>
