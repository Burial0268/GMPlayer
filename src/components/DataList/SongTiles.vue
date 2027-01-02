<template>
  <div :class="['song-tiles', { plain }]">
    <div v-if="!songs" class="tiles" aria-busy="true">
      <div v-for="n in shown" :key="n" class="tile is-skeleton">
        <n-skeleton class="tile-cover" :sharp="false" />
        <div class="tile-meta">
          <n-skeleton text style="width: 60%" />
          <n-skeleton text style="width: 35%" />
        </div>
      </div>
    </div>
    <div v-else v-content-intro class="tiles">
      <button
        v-for="(song, index) in songs.slice(0, shown)"
        :key="song.id"
        class="tile"
        type="button"
        @click="playFrom(index)"
      >
        <img class="tile-cover" :src="getCoverUrl(song.album?.picUrl, 80)" alt="" loading="lazy" />
        <div class="tile-meta">
          <div class="tile-name text-hidden">{{ song.name }}</div>
          <div class="tile-sub text-hidden">
            {{ showArtist ? artistNames(song) : song.album?.name }}
          </div>
        </div>
        <n-icon class="tile-play" :component="PlayArrowRound" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** The first songs of a list in as many columns as fit. A click plays the whole list from there. */
import { PlayArrowRound } from "@vicons/material";
import { useContentIntro } from "@/composables/useContentIntro";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import type { SongData } from "@/store/musicTypes";
import getCoverUrl from "@/utils/ncm/getCoverUrl";

const { songs, shown = 12 } = defineProps<{
  /** Null while it loads. */
  songs: SongData[] | null;
  /** How many are shown. */
  shown?: number;
  /** Under a song's name its artists, not its album. */
  showArtist?: boolean;
  /** Space between the rows in place of lines, and the play icon on the cover, under the mouse. */
  plain?: boolean;
}>();

const { vContentIntro } = useContentIntro();
const { playAllSong } = usePlayAllSong();

const artistNames = (song: SongData) => song.artist?.map((artist) => artist.name).join(" / ");

const playFrom = (index: number) => {
  if (songs) playAllSong([...songs.slice(index), ...songs.slice(0, index)]);
};
</script>

<style lang="scss" scoped>
.song-tiles {
  container: song-tiles / inline-size;
}

.tiles {
  display: grid;
  grid-template-columns: 1fr;
  column-gap: 22px;
}

.tile {
  appearance: none;
  box-sizing: border-box;
  min-width: 0;
  height: 54px;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 24px;
  align-items: center;
  gap: 10px;
  padding: 5px 0;
  border: 0;
  border-top: 1px solid var(--acrylic-border, rgba(0, 0, 0, 0.08));
  background: transparent;
  color: inherit;
  // A button has the browser's font, not the page's.
  font-family: inherit;
  text-align: left;
  cursor: pointer;

  &.is-skeleton {
    cursor: default;

    .tile-meta {
      display: grid;
      gap: 6px;
    }
  }

  @media (hover: hover) {
    &:hover {
      .tile-name,
      .tile-play {
        color: var(--main-color);
      }
    }
  }
}

.tile-cover {
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
  object-fit: cover;
}

.tile-meta {
  min-width: 0;
}

.tile-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--n-text-color);
  transition: color var(--duration-150) var(--ease-out);
}

.tile-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.tile-play {
  justify-self: end;
  color: var(--text-tertiary);
  opacity: 0.82;
  transition: color var(--duration-150) var(--ease-out);
}

.plain {
  .tiles {
    gap: 18px 20px;
  }

  .tile {
    grid-template-columns: 44px minmax(0, 1fr);
    height: 44px;
    padding: 0;
    border: 0;

    @media (hover: hover) {
      &:hover {
        .tile-cover {
          filter: brightness(0.72);
        }

        .tile-play {
          color: #fff;
          opacity: 1;
        }
      }
    }
  }

  // As the covers do it.
  .tile-cover,
  .tile-play {
    grid-area: 1 / 1;
    transition:
      filter var(--duration-200) var(--ease-out),
      opacity var(--duration-150) var(--ease-out);
  }

  .tile-play {
    z-index: 1;
    justify-self: center;
    font-size: 24px;
    opacity: 0;
  }

  .tile-name {
    font-size: 15px;
    font-weight: 400;
  }

  .tile-sub {
    margin-top: 0;
  }
}

@container song-tiles (min-width: 460px) {
  .tiles {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container song-tiles (min-width: 700px) {
  .tiles {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
