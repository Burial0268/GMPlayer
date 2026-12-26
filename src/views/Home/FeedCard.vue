<template>
  <article
    :class="['feed-card', item.type, layout]"
    role="link"
    tabindex="0"
    :data-navigation-identity="identity"
    :data-navigation-decoration="isArtist ? 'surface' : undefined"
    @click="open"
    @keydown.enter="open"
    @keydown.space.prevent="open"
  >
    <div class="feed-artwork" data-navigation-cover>
      <img
        :src="homeCover(item.cover, SHOWN_WIDTH[layout])"
        :alt="item.name"
        :data-navigation-shared-image="isArtist ? '' : undefined"
        loading="lazy"
        decoding="async"
        data-img-fallback="none"
        @error="useFallbackCover"
      />
      <span class="type-label" data-navigation-decoration="cover-top-left">{{ typeLabel }}</span>
      <template v-if="!isArtist">
        <span class="open-cue" data-navigation-decoration="cover-top-right" aria-hidden="true"
          >↗</span
        >
        <span class="artwork-edge" data-navigation-decoration="cover" aria-hidden="true" />
        <div class="media-overlay" data-navigation-decoration="cover-bottom">
          <h3 data-navigation-title>{{ item.name }}</h3>
          <span v-if="item.meta" data-navigation-decoration="cover-bottom-left">{{
            item.meta
          }}</span>
        </div>
      </template>
    </div>
    <div v-if="isArtist" class="feed-copy">
      <h3 data-navigation-title>{{ item.name }}</h3>
      <span v-if="item.meta" data-navigation-decoration="title-bottom">{{ item.meta }}</span>
    </div>
  </article>
</template>

<script setup lang="ts">
/** A playlist or album (a picture with its name on it) or an artist (a row) in the home page's grid. */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useLayerNavigation } from "@/utils/navigation";
import { homeCover, useFallbackCover } from "./homeCover";
import type { FeedItem } from "./useHomeFeed";

const { item, index } = defineProps<{
  item: FeedItem;
  /** Its place in the grid. */ index: number;
}>();

const { t } = useI18n();
const navigation = useLayerNavigation();

const TYPE_LABELS = {
  album: "general.name.album",
  artist: "home.title.artists",
  playlist: "general.name.playlist",
};
/** How wide a layout shows its square cover on a desktop. The tall card cuts its sides off. */
const SHOWN_WIDTH = { "is-wide": 576, "is-tall": 350, "is-standard": 280, "is-compact": 68 };
const isArtist = computed(() => item.type === "artist");
const typeLabel = computed(() => t(TYPE_LABELS[item.type]));
const identity = computed(() => `${item.type}:${item.id}`);
const layout = computed(() => {
  if (isArtist.value) return "is-compact";
  if (index % 9 === 0) return "is-wide";
  return index % 5 === 2 ? "is-tall" : "is-standard";
});

const open = (origin: Event) => {
  const { type, id } = item;
  void navigation.openPage(
    { path: `/${type}`, query: type === "playlist" ? { id, page: 1 } : { id } },
    { origin, kind: "card", identity: identity.value },
  );
};
</script>

<style lang="scss" scoped>
.feed-card {
  display: block;
  grid-column: span 1;
  width: 100%;
  min-width: 0;
  cursor: pointer;
  outline: none;

  .feed-artwork {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    aspect-ratio: 1;
    border-radius: var(--radius-panel);
    background: color-mix(in srgb, var(--n-text-color) 6%, transparent);
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform var(--duration-400) var(--ease-out);
  }

  .type-label,
  .open-cue {
    position: absolute;
    z-index: 1;
    color: #fff;
    background: rgba(12, 12, 12, 0.58);
    border: 1px solid rgba(255, 255, 255, 0.13);
    backdrop-filter: var(--badge-glass, blur(10px));
  }

  .type-label {
    top: 10px;
    left: 10px;
    padding: 5px 8px;
    border-radius: var(--radius-pill);
    font-size: var(--font-size-caption);
    font-weight: 700;
  }

  .open-cue {
    right: 10px;
    bottom: 10px;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--radius-pill);
    opacity: 0;
    transform: translateY(5px);
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform var(--duration-200) var(--ease-out);
  }

  .feed-copy {
    padding: 10px 2px 0;

    h3 {
      display: -webkit-box;
      margin: 0;
      overflow: hidden;
      font-size: 14px;
      font-weight: 600;
      line-height: normal;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }

    span {
      display: block;
      margin-top: 3px;
      overflow: hidden;
      color: var(--text-tertiary);
      font-size: 12px;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  }

  &.is-wide {
    grid-column: span 2;

    .feed-artwork {
      aspect-ratio: 16 / 9;
    }
  }

  &.is-tall .feed-artwork {
    aspect-ratio: 4 / 5;
  }

  &.is-compact {
    display: grid;
    grid-template-columns: 68px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 10px;
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--n-text-color) 7%, transparent);
    border-radius: var(--radius-panel);
    background: color-mix(in srgb, var(--n-text-color) 4%, transparent);

    .feed-artwork {
      width: 68px;
      height: 68px;
      aspect-ratio: 1;
      overflow: visible;
      border-radius: 0;
      background: none;
      img {
        border-radius: 50%;
        background: color-mix(in srgb, var(--n-text-color) 6%, transparent);
      }
    }

    .feed-copy {
      min-width: 0;
      padding: 0;
    }

    .type-label {
      display: none;
    }
  }

  &.album,
  &.playlist {
    .feed-artwork {
      color: rgba(255, 255, 255, 0.94);
      border: 0;
      background: #18191c;
      box-shadow: none;
      filter: none;
      box-sizing: border-box;

      .artwork-edge {
        position: absolute;
        inset: 0;
        z-index: 3;
        pointer-events: none;
        border: 1px solid rgba(255, 255, 255, 0.34);
        border-radius: inherit;
        box-sizing: border-box;
        opacity: 0.72;
        mix-blend-mode: soft-light;
      }
    }

    .open-cue {
      top: 10px;
      right: 10px;
      bottom: auto;
    }

    &:focus-visible .media-overlay h3 {
      color: #fff;
    }

    @media (hover: hover) {
      &:hover .media-overlay h3 {
        color: #fff;
      }
    }
  }

  &:focus-visible {
    outline: 2px solid var(--main-color);
    outline-offset: 3px;
  }

  @media (hover: hover) and (pointer: fine) {
    &:hover img {
      transform: scale(1.025);
    }
  }

  &:focus-visible {
    .open-cue {
      opacity: 1;
      transform: translateY(0);
    }

    .feed-copy h3 {
      color: var(--main-color);
    }
  }

  @media (hover: hover) {
    &:hover {
      .open-cue {
        opacity: 1;
        transform: translateY(0);
      }

      .feed-copy h3 {
        color: var(--main-color);
      }
    }
  }
}

.media-overlay {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 1;
  min-width: 0;
  padding: 72px 14px 14px;
  color: #fff;
  background: linear-gradient(
    to bottom,
    transparent,
    rgba(8, 8, 9, 0.34) 30%,
    rgba(8, 8, 9, 0.88) 76%,
    rgba(8, 8, 9, 0.96)
  );

  h3 {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    font-size: clamp(14px, 1.25vw, 18px);
    font-weight: 700;
    line-height: normal;
    letter-spacing: -0.02em;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  span {
    display: block;
    margin-top: 4px;
    overflow: hidden;
    color: rgba(255, 255, 255, 0.66);
    font-size: 12px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}

@container home (max-width: 520px) {
  .feed-card {
    &.is-compact {
      grid-column: span 2;
    }

    &.is-wide {
      grid-column: span 2;

      .feed-artwork {
        aspect-ratio: 4 / 3;
      }
    }

    .type-label {
      top: 7px;
      left: 7px;
    }

    .feed-copy h3 {
      font-size: 13px;
    }

    &.album .open-cue,
    &.playlist .open-cue {
      top: 7px;
      right: 7px;
    }
  }

  .media-overlay {
    padding: 54px 10px 10px;

    h3 {
      font-size: 14px;
    }

    span {
      font-size: 11px;
    }
  }
}

@container home (max-width: 360px) {
  .feed-card.is-compact,
  .feed-card.is-wide {
    grid-column: span 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .feed-card img,
  .feed-card .open-cue {
    transition: none;
  }
}
</style>
