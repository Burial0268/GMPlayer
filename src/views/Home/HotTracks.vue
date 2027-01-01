<template>
  <article class="hot-tracks-card">
    <header class="hot-tracks-card__header">
      <div>
        <span class="s-label">{{ $t("home.modules.hotTracks.eyebrow") }}</span>
        <h3>{{ $t("home.modules.hotTracks.title") }}</h3>
        <p>{{ $t("home.modules.hotTracks.subtitle") }}</p>
      </div>
    </header>
    <div class="hot-tracks-card__list">
      <button
        v-for="(song, index) in songs.slice(0, 5)"
        :key="song.id"
        type="button"
        class="hot-track"
        @click="play(song)"
      >
        <span class="hot-track__index s-num">{{ String(index + 1).padStart(2, "0") }}</span>
        <img
          :src="homeCover(song.album?.picUrl, 44)"
          :alt="song.name"
          loading="lazy"
          data-img-fallback="none"
          @error="useFallbackCover"
        />
        <span class="hot-track__copy">
          <strong>{{ song.name }}</strong>
          <small>{{ artistNames(song) }}</small>
        </span>
        <n-icon class="hot-track__play" :component="PlayArrowRound" size="20" />
      </button>
    </div>
  </article>
</template>

<script setup lang="ts">
/** The first of the new songs, in the home page's grid. */
import { PlayArrowRound } from "@vicons/material";
import { musicStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import { homeCover, useFallbackCover } from "./homeCover";

const { songs } = defineProps<{ songs: SongData[] }>();

const music = musicStore();

const artistNames = (song: SongData) =>
  song.artist
    ?.map((artist) => artist.name)
    .filter(Boolean)
    .join(" / ") || "-";

const play = (song: SongData) => {
  if (music.queueIsReadOnly()) return;
  music.setPersonalFmMode(false);
  music.setPlaylists(songs);
  music.addSongToPlaylists(song);
  music.setPlayState(true);
};
</script>

<style lang="scss" scoped>
.hot-tracks-card {
  grid-column: span 1;
  min-width: 0;
  padding: 16px 12px 10px;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--n-text-color) 8%, transparent);
  border-radius: var(--radius-panel);
  background: color-mix(in srgb, var(--n-text-color) 4%, transparent);
}

.hot-tracks-card__header {
  padding: 2px 6px 12px;

  span {
    color: var(--text-tertiary);
  }

  h3 {
    margin: 4px 0 0;
    font-size: 20px;
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: var(--tracking-display);
  }

  p {
    margin: 4px 0 0;
    color: var(--text-tertiary);
    font-size: 11px;
  }
}

.hot-tracks-card__list {
  display: flex;
  flex-direction: column;
}

.hot-track {
  display: grid;
  grid-template-columns: 22px 44px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-width: 0;
  padding: 7px 6px;
  color: inherit;
  font: inherit;
  text-align: left;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--n-text-color) 7%, transparent);
  background: transparent;
  cursor: pointer;
  transition: background-color var(--duration-200) var(--ease-out);

  img {
    display: block;
    width: 44px;
    height: 44px;
    object-fit: cover;
    border-radius: var(--radius-sm);
  }

  &:focus-visible {
    background: color-mix(in srgb, var(--n-text-color) 6%, transparent);

    .hot-track__play,
    strong {
      color: var(--main-color);
    }
  }

  @media (hover: hover) {
    &:hover {
      background: color-mix(in srgb, var(--n-text-color) 6%, transparent);

      .hot-track__play,
      strong {
        color: var(--main-color);
      }
    }
  }
}

.hot-track__index {
  color: var(--text-tertiary);
  font-size: var(--font-size-caption);
}

.hot-track__copy {
  display: flex;
  flex-direction: column;
  min-width: 0;

  strong,
  small {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  strong {
    font-size: 13px;
    font-weight: 600;
    transition: color var(--duration-200) var(--ease-out);
  }

  small {
    margin-top: 2px;
    color: var(--text-tertiary);
    font-size: 11px;
  }
}

.hot-track__play {
  color: var(--text-tertiary);
  transition: color var(--duration-200) var(--ease-out);
}

@container home (max-width: 520px) {
  .hot-tracks-card {
    grid-column: span 2;
    padding-inline: 10px;
  }

  .hot-track {
    grid-template-columns: 20px 44px minmax(0, 1fr) 28px;

    img {
      width: 44px;
      height: 44px;
    }
  }

  .hot-track__play {
    display: inline-flex;
  }
}

@container home (max-width: 360px) {
  .hot-tracks-card {
    grid-column: span 1;
  }

  .hot-track {
    grid-template-columns: 18px 40px minmax(0, 1fr);

    img {
      width: 40px;
      height: 40px;
    }
  }

  .hot-track__play {
    display: none;
  }
}
</style>
