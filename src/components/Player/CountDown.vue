<template>
  <Transition mode="out-in" appear v-if="hasLyrics">
    <div
      class="countdown"
      :style="{ animationPlayState: music.getPlayState ? 'running' : 'paused' }"
      v-if="remainingPoint <= 2 && totalDuration > 1 && music.getPlaySongLyric.lrc[0]"
    >
      <span class="point" :class="remainingPoint > 2 ? 'hidden' : null">●</span>
      <span class="point" :class="remainingPoint > 1 ? 'hidden' : null">●</span>
      <span class="point" :class="remainingPoint > 0 ? 'hidden' : null">●</span>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { musicStore } from "@/store";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import { computed, ref, watch } from "vue";

const emit = defineEmits<{
  "countdown-end": [];
}>();
const music = musicStore();
const hasLyrics = computed(() => hasRealLyrics(music.getPlaySongLyric));

// 剩余点数
const remainingPoint = ref(0);
// 总时长
const totalDuration = ref(0);

// 监听歌曲时长变化
watch(
  () => music.getPlaySongTime.currentTime,
  (val) => {
    if (hasLyrics.value) {
      const lyric = music.getPlaySongLyric.lrc[0] || music.getPlaySongLyric.yrc[0];
      if (lyric) {
        totalDuration.value = lyric.time;
        const remainingTime = totalDuration.value - val - 0.5;
        const progress = 1 - remainingTime / totalDuration.value;
        remainingPoint.value = Number(Math.floor(3 * progress));

        // 当倒计时结束时触发事件
        if (remainingPoint.value >= 3) {
          emit("countdown-end");
        }
      }
    }
  },
);

// 监听歌曲改变
watch(
  () => music.getPlaySongLyric,
  (val) => {
    if (hasRealLyrics(val)) {
      const lyric = val.lrc[0] || val.yrc[0];
      if (lyric) {
        totalDuration.value = lyric.time;
        remainingPoint.value = 0;
        return;
      }
    }
    totalDuration.value = 0;
    remainingPoint.value = 0;
  },
);
</script>

<style lang="scss" scoped>
.v-enter-active,
.v-leave-active {
  transition: all var(--duration-300) var(--ease-in-out);
}

.v-enter-from,
.v-leave-to {
  opacity: 0;
  transform: scale(0);
}

.countdown {
  animation: breathe 5s ease-in-out infinite;
  .point {
    margin-right: 4px;
    transition: all var(--duration-300) var(--ease-out);
    &.hidden {
      opacity: 0.2;
    }
  }
}

@keyframes breathe {
  0% {
    transform: scale(0.95);
  }

  50% {
    transform: scale(1.1);
  }

  100% {
    transform: scale(0.95);
  }
}
</style>
