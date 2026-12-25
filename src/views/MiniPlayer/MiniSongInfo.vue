<template>
  <div :class="['mini-song-info', { large }]">
    <div class="name">
      <OverflowMarquee :key="title" :speed="large ? 34 : 32">
        {{ title || $t("other.noSong") }}
      </OverflowMarquee>
    </div>
    <div v-if="artists" class="artists">
      <OverflowMarquee :key="artists" :speed="28">{{ artists }}</OverflowMarquee>
    </div>
  </div>
  <div class="mini-header-actions">
    <button
      type="button"
      class="header-action-btn"
      :aria-label="$t(liked ? 'player.controls.unlike' : 'player.controls.like')"
      @click.stop="$emit('like')"
    >
      <n-icon :size="large ? 24 : 22" :component="liked ? StarRound : StarBorderRound" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { StarBorderRound, StarRound } from "@vicons/material";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";

defineProps<{
  title: string;
  artists: string;
  liked: boolean;
  /** Under the big cover; without it, beside the small one. */
  large?: boolean;
}>();
defineEmits<{ like: [] }>();
</script>

<style lang="scss" scoped>
.mini-song-info {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.name {
  margin-bottom: 2px;
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  opacity: var(--mini-title-opacity);
  mix-blend-mode: plus-lighter;

  .large & {
    margin-bottom: 3px;
    font-size: 1.08rem;
  }
}

.artists {
  font-size: 0.74rem;
  line-height: 1.3;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  opacity: var(--mini-artists-opacity);
  mix-blend-mode: plus-lighter;

  .large & {
    font-size: 0.82rem;
  }
}

.mini-header-actions {
  display: flex;
  align-items: center;
  margin-left: 12px;
  flex-shrink: 0;

  .header-action-btn {
    appearance: none;
    border: none;
    background: transparent;
    padding: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.8;
    cursor: pointer;
    transition:
      opacity var(--duration-150) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        opacity: 1;
      }
    }

    &:active {
      opacity: 0.5;
      transform: scale(0.9);
    }
  }
}
</style>
