<template>
  <div :class="lyricClasses">
    <LyricPlayer
      class="am-lyric"
      :preview="preview"
      @placed="onPlaced"
      @lrcTextClick="seekToLine"
      @lineShare="(lines, lineIndex, origin) => lyricShare.open({ lines, lineIndex, origin })"
    >
      <template v-if="credit" #bottomLine>
        <strong>{{ t(`player.credits.${credit.kind}`) }}</strong>
        <template v-for="(name, index) in credit.names" :key="name">
          <a
            v-if="credit.kind === 'authors'"
            class="credit-author"
            :href="`https://github.com/${name}`"
            target="_blank"
            rel="noreferrer noopener"
            >{{ name }}</a
          >
          <span v-else>{{ name }}</span>
          <span v-if="index < credit.names.length - 1">, </span>
        </template>
      </template>
    </LyricPlayer>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import { musicStore, settingStore } from "../../store";
import LyricPlayer from "../../libs/apple-music-like/LyricPlayer.vue";
import { activeSound, seekActiveSound } from "@/utils/AudioContext";
import { hasRealLyrics } from "@gmplayer/lyrics";
import { useLyricShare } from "@/composables/useLyricShare";

const { preview = false } = defineProps<{
  /** Beside the page rather than in the big player. */
  preview?: boolean;
}>();
const emit = defineEmits<{ lineClick: []; placed: [there: boolean] }>();

const music = musicStore();
const lyricShare = useLyricShare();
const setting = settingStore();
const { t } = useI18n();

const seekToLine = (time: number) => {
  if (activeSound.value) {
    seekActiveSound(time);
    music.setPlayState(true);
  }
  emit("lineClick");
};

type CreditKind = "authors" | "songwriters";

// 尾栏署名，取舍规则同 AMLL Player 的 BottomLyricInfo
const credit = computed(() => {
  if (!hasRealLyrics(music.songLyric)) return null;
  const credits = music.songLyric?.credits;
  const mode = setting.lyricCreditsMode;
  if (!credits || mode === "none") return null;
  const order: CreditKind[] =
    mode === "preferAuthors"
      ? ["authors", "songwriters"]
      : mode === "preferSongwriters"
        ? ["songwriters", "authors"]
        : [mode];
  const kind = order.find((k) => credits[k].length > 0);
  return kind ? { kind, names: credits[kind] } : null;
});

// Hidden only until the playing song's lyrics are first revealed. Loading can flicker after that
// (a track that loaded paused reports "loading" again until audio is heard; a stream rebuffers),
// and every flicker used to blank the lyrics already on screen.
const songId = computed(() => music.getPlaySongData?.id ?? null);
const revealedSongId = ref<unknown>(null);
watchEffect(() => {
  if (!music.isLoadingSong) revealedSongId.value = songId.value;
});

const placed = ref(false);
const onPlaced = (there: boolean) => {
  placed.value = there;
  emit("placed", there);
};

// 计算歌词容器的类名
const lyricClasses = computed(() => ({
  "lyric-am": true,
  preview,
  "lyric-left": setting.lyricsPosition === "left",
  "lyric-center": setting.lyricsPosition === "center",
  // The preview comes in after its spinner, and may be opened over a paused song that still loads.
  loading: preview ? !placed.value : music.isLoadingSong && revealedSongId.value !== songId.value,
}));
</script>

<style lang="scss" scoped>
.lyric-am {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  mask: linear-gradient(
    180deg,
    hsla(0, 0%, 100%, 0) 0,
    hsla(0, 0%, 100%, 0.6) 5%,
    #fff 10%,
    #fff 75%,
    hsla(0, 0%, 100%, 0.6) 85%,
    hsla(0, 0%, 100%, 0)
  );
  opacity: 1;
  transform: translateZ(0) scale(1);
  will-change: transform, opacity;
  transition:
    transform var(--duration-500) cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity var(--duration-500) cubic-bezier(0.34, 1.56, 0.64, 1);

  @media (max-width: 768px) {
    height: 100%;
    min-height: 0;
    mask: none;
    -webkit-mask: none;
  }

  &.loading {
    opacity: 0;

    // The preview's come into a column that has just slid in, and stand still in it.
    &:not(.preview) {
      transform: scale(0.8);
    }
  }

  &.lyric-left {
    :deep(.amll-lyric-player) {
      text-align: left;
    }

    :deep([class*="_lyricLine"]) {
      transform-origin: left center;
    }
  }

  &.lyric-center {
    :deep(.amll-lyric-player) {
      text-align: center;
    }

    :deep([class*="_lyricLine"]) {
      transform-origin: center;
    }
  }

  .credit-author {
    padding: 0.1em 0.3em;
    border-radius: 0.25em;
    color: inherit;
    text-decoration: none;
    transition: background-color 0.25s;

    @media (hover: hover) {
      &:hover {
        background-color: var(--amll-lp-hover-bg-color, #fff1);
      }
    }

    &:active {
      background-color: var(--amll-lp-hover-bg-color, #ffffff05);
    }
  }

  :deep(.am-lyric) {
    width: 100%;
    height: 100%;
    position: absolute;
    left: 0;
    top: 0;
    font-synthesis: none;
    text-rendering: optimizeLegibility;
  }
}
</style>
