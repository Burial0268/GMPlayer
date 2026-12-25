<template>
  <div class="data">
    <div
      v-button
      class="pic"
      data-mobile-player-artwork
      :aria-label="song?.name"
      @pointerenter="$event.pointerType === 'mouse' && emit('warm')"
      @click.stop="emit('open')"
    >
      <img ref="coverRef" :src="cover" decoding="async" alt="pic" />
      <AutoMixCover
        v-if="mixIncoming"
        class="automix-cover"
        :src="coverUrl(mixIncoming.album?.picUrl, 50)"
        decoding="async"
      />
    </div>
    <div class="name">
      <div v-button class="song" data-mobile-player-title @click.stop="openSongDetail">
        <Transition name="automix-meta" mode="out-in">
          <OverflowMarquee :key="song?.id" :speed="36">
            {{ song ? song.name : $t("other.noSong") }}
          </OverflowMarquee>
        </Transition>
      </div>
      <!-- 显示歌手或歌词 -->
      <div class="artisrOrLrc" v-if="song">
        <Transition name="fade" mode="out-in">
          <template v-if="setting.bottomLyricShow">
            <Transition name="mini-lyric" mode="out-in">
              <n-text v-if="lyricLine" :key="lyricLine.key" class="lrc" :depth="3">
                <BarLyric
                  class="mini-lrc-scroll"
                  :text="lyricLine.text"
                  :start="lyricLine.start"
                  :end="lyricLine.end"
                />
              </n-text>
              <OverflowMarquee v-else key="artists" data-mobile-player-artists>
                <AllArtists :artistsData="song.artist" />
              </OverflowMarquee>
            </Transition>
          </template>
          <template v-else>
            <OverflowMarquee data-mobile-player-artists>
              <AllArtists :artistsData="song.artist" />
            </OverflowMarquee>
          </template>
        </Transition>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** The bar's left third: the cover, the title, and the artists or the line being sung. */
import AutoMixCover from "../AutoMixCover.vue";
import BarLyric from "./BarLyric.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import AllArtists from "@/components/DataList/AllArtists.vue";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { usePlayingSongMenu } from "@/composables/usePlayingSongMenu";
import { musicStore, settingStore } from "@/store";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { vButton } from "@/utils/ui/buttonRole";
import {
  isFallbackImageUrl,
  resetImageFallback,
  retryImageFallback,
} from "@/utils/ui/imageFallback";

const emit = defineEmits<{
  /** The cover was clicked. */
  open: [];
  /** The mouse reached the cover: the big player will likely be opened next. */
  warm: [];
}>();

const music = musicStore();
const setting = settingStore();
const { incoming: mixIncoming } = useAutoMixVisual();
// The title opens the same detail page as the big player's.
const { openSongDetail } = usePlayingSongMenu();

const song = computed(() => music.getPlaySongData);
const coverRef = ref<HTMLImageElement | null>(null);
const cover = computed(() => coverUrl(song.value?.album?.picUrl, 50));

// A cover that failed keeps its stand-in until something changes that could mean it is there now.
watch(
  [() => song.value?.id, cover, () => music.getPlayState, () => music.showBigPlayer],
  () => {
    const img = coverRef.value;
    const src = cover.value;
    if (!img) return;
    if (isFallbackImageUrl(src)) {
      resetImageFallback(img);
      return;
    }
    const shown = (img.getAttribute("src") ?? "").trim();
    if (shown === src) {
      // Vue already updated the DOM `src` to the new non-fallback URL; drop any stale fallback flags.
      if (img.dataset.imgFallbackApplied || img.dataset.imgFallbackOriginalSrc) {
        resetImageFallback(img);
      }
      return;
    }
    if (img.dataset.imgFallbackApplied || isFallbackImageUrl(shown)) retryImageFallback(img, src);
  },
  { flush: "post" },
);

const lyricLine = computed(() => {
  const lyric = music.getPlaySongLyric;
  const index = music.getPlaySongLyricIndex;
  if (!hasRealLyrics(lyric) || index === -1 || music.autoMixHidesLyrics) return null;

  // 逐字与否按整首歌定：index 此时索引的就是 yrc，不能退回按同一个 index 去读 lrc
  if (setting.showYrc && lyric.hasYrc) {
    const line = lyric.yrc?.[index];
    if (!line?.TextContent) return null;
    return { key: `yrc-${index}`, text: line.TextContent, start: line.time, end: line.endTime };
  }

  const line = lyric.lrc?.[index];
  if (!line?.content) return null;
  const end = lyric.lrc[index + 1]?.time ?? line.time + 5;
  return { key: `lrc-${index}`, text: line.content, start: line.time, end };
});
</script>

<style lang="scss" scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--duration-150) var(--ease-in-out);
}

.mini-lyric-enter-active,
.mini-lyric-leave-active {
  transition: opacity 0.08s linear;
}

.fade-enter-from,
.fade-leave-to,
.mini-lyric-enter-from,
.mini-lyric-leave-to {
  opacity: 0;
}

.data {
  display: flex;
  flex-direction: row;
  align-items: center;
  min-width: 0;
  overflow: hidden;
  position: relative;
  z-index: 4;
  box-sizing: border-box;
  padding-left: var(--player-data-edge-inset, 14px);
  will-change: transform;

  .pic {
    width: 50px;
    height: 50px;
    min-width: 50px;
    border-radius: var(--radius-sm) !important;
    clip-path: inset(0 round var(--radius-sm));
    overflow: hidden;
    margin-right: 12px;
    position: relative;
    z-index: 4;
    box-shadow: 0 6px 8px -2px rgb(0 0 0 / 16%);
    cursor: pointer;
    opacity: var(--mobile-mini-player-artwork-opacity, 1);
    will-change: opacity;

    img {
      width: 100%;
      height: 100%;
      border-radius: inherit;
      object-fit: cover;
      display: block;
    }

    .automix-cover {
      position: absolute;
      inset: 0;
    }
  }

  .name {
    min-width: 0;
    overflow: hidden;
    position: relative;
    z-index: 4;
    opacity: var(--mobile-mini-player-ui-opacity, 1);
    transform: translateY(var(--mobile-mini-player-text-y, 0px));
    will-change: opacity, transform;

    .song {
      font-size: 16px;
      font-weight: 700;
      cursor: pointer;
      // The big player swaps the name for its floating copy in one frame while the player opens, so
      // this must not fade: `transition: all` used to cover opacity too.
      opacity: var(--mobile-mini-player-title-opacity, 1);
      transition: color var(--duration-300) var(--ease-out);

      @media (hover: hover) {
        &:hover {
          color: var(--player-accent-color);
        }
      }
    }

    .artisrOrLrc {
      font-size: 12px;
      margin-top: 2px;
      line-height: 1.3;
      max-height: 1.3em;
      opacity: var(--mobile-mini-player-ui-opacity, 1);
      overflow: hidden;
      will-change: opacity;

      // Like the song name: swapped for its floating copy in one frame.
      [data-mobile-player-artists] {
        opacity: var(--mobile-mini-player-artists-opacity, 1);
      }

      .lrc {
        display: block !important;
        position: relative;
        width: 100%;
        height: 1.3em;
        line-height: 1.3;
        white-space: nowrap;
        overflow: hidden;
        word-break: normal;

        .mini-lrc-scroll {
          height: 1.3em;
          line-height: 1.3;
        }
      }
    }
  }
}
</style>
