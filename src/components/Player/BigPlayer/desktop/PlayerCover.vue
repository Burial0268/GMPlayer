<template>
  <div class="player-cover-container">
    <div class="cover-stage">
      <!-- An AutoMix hand-off is already blended by the overlay; fading the base again would
           flash the outgoing cover under it. -->
      <Transition :name="mixIncoming ? 'automix-cut' : 'fade'" mode="out-in">
        <div
          :key="`cover_pic--${song?.album?.pic ?? DEFAULT_COVER}`"
          :class="['pic', { pause: !music.getPlayState, loading: music.getLoadingState }]"
        >
          <Motion
            :key="layoutIds.cover"
            as-child
            :layout-id="layoutIds.cover"
            :transition="sharedContentTransition"
          >
            <!-- `decoding="async"` because a local cover is stored at whatever
                 resolution the file embedded — often 1500-3000px, with no
                 server-side `?param=` resize to lean on — and a synchronous
                 decode of that lands on the main thread at every track change. -->
            <img
              class="album"
              decoding="async"
              :src="coverUrl(song?.album?.picUrl, 1024)"
              alt="cover"
            />
          </Motion>
          <AutoMixCover
            v-if="mixIncoming"
            class="album automix-cover"
            decoding="async"
            :src="coverUrl(mixIncoming.album?.picUrl, 1024)"
          />
        </div>
      </Transition>
    </div>
    <DesktopControls :layoutIds="layoutIds" @openComments="$emit('openComments')" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Motion } from "motion-v";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { musicStore } from "@/store";
import { coverUrl, DEFAULT_COVER } from "@/utils/ncm/coverUrl";
import AutoMixCover from "../../AutoMixCover.vue";
import DesktopControls from "./DesktopControls.vue";
import { sharedContentTransition, useSharedLayoutIds } from "./sharedStage";

defineEmits<{ openComments: [] }>();

const music = musicStore();
const song = computed(() => music.getPlaySongData);
const layoutIds = useSharedLayoutIds();
const { incoming: mixIncoming } = useAutoMixVisual();
</script>

<style lang="scss" scoped>
@use "./cover-column" as *;

.player-cover-container {
  @include cover-column(1);
}

.cover-stage {
  position: relative;
  /* 同时受容器实际宽度约束（.left 为 40% 宽减内边距，38vw 在窄局部会超宽） */
  width: min(var(--cover-size), 100%);
  aspect-ratio: 1 / 1;
}

.pic {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-panel);
  transition:
    transform var(--duration-500) var(--ease-out),
    filter var(--duration-500) var(--ease-out);

  &.pause {
    transform: scale(0.95);
  }

  &.loading {
    transform: scale(0.95);
    filter: grayscale(0.8);
  }
}

.album {
  width: 100%;
  height: 100%;
  border-radius: var(--radius-panel);
}

.automix-cover {
  position: absolute;
  inset: 0;
  object-fit: cover;
}
</style>
