<template>
  <div class="home">
    <header v-content-intro class="home-header home-section">
      <div>
        <span class="date s-label">{{ dateText }}</span>
        <h1>{{ greetingText }}</h1>
      </div>
    </header>

    <section v-if="setting.bannerShow" v-content-intro class="banner-section home-section">
      <Banner />
    </section>

    <section v-content-intro class="featured-section home-section">
      <div class="section-heading">
        <div>
          <span class="section-kicker s-label">{{ $t("home.kicker.featured") }}</span>
          <h2>{{ $t("home.title.forYou") }}</h2>
        </div>
      </div>

      <div class="featured-grid">
        <PaDailySongs class="daily-feature" data-glide />
        <PaPersonalFm class="fm-feature" data-glide />
        <PaRadar class="radar-feature" data-glide />
        <PaLikeSongs class="like-feature" data-glide />
      </div>
    </section>

    <section v-content-intro class="feed-section home-section">
      <div class="section-heading feed-heading">
        <div>
          <span class="section-kicker s-label">{{ $t("home.kicker.explore") }}</span>
          <h2>{{ $t("home.title.exclusive") }}</h2>
        </div>
        <nav class="feed-links" :aria-label="$t('home.title.exclusive')">
          <button
            v-for="link in LINKS"
            :key="link.to"
            type="button"
            @click="navigation.openPage(link.to, { origin: $event })"
          >
            {{ $t(link.title) }}
          </button>
        </nav>
      </div>

      <div v-if="loading" class="feed-grid" aria-hidden="true">
        <n-skeleton
          v-for="index in 8"
          :key="index"
          class="feed-skeleton"
          :class="{ 'is-wide': index === 1 || index === 6 }"
          :sharp="false"
        />
      </div>

      <div v-else class="feed-grid">
        <HotTracks v-if="songs.length" v-masonry-item :songs="songs" />
        <FeedCard
          v-for="(item, index) in items"
          :key="`${item.type}-${item.id}`"
          v-masonry-item
          :item="item"
          :index="index"
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import Banner from "@/components/Banner/index.vue";
import PaDailySongs from "@/components/Personalized/PaDailySongs.vue";
import PaLikeSongs from "@/components/Personalized/PaLikeSongs.vue";
import PaPersonalFm from "@/components/Personalized/PaPersonalFm.vue";
import PaRadar from "@/components/Personalized/PaRadar.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { settingStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import FeedCard from "./FeedCard.vue";
import HotTracks from "./HotTracks.vue";
import { useHomeFeed } from "./useHomeFeed";
import { useMasonry } from "./useMasonry";

const LINKS = [
  { to: "/discover/playlists?page=1", title: "home.title.playlists" },
  { to: "/discover/artists?page=1", title: "home.title.artists" },
  { to: "/new-album?page=1", title: "home.title.newAlbum" },
];

const setting = settingStore();
const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();
const { t, locale } = useI18n();
const { vMasonryItem } = useMasonry();
const { loading, songs, items, load } = useHomeFeed();

const greetingText = computed(() => {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return t("home.greeting.morning");
  if (hour >= 12 && hour < 18) return t("home.greeting.afternoon");
  return t("home.greeting.evening");
});
const dateText = computed(() =>
  new Intl.DateTimeFormat(locale.value, {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date()),
);

onMounted(() => {
  $setSiteTitle(import.meta.env.VITE_SITE_TITLE);
  void load();
});
</script>

<style lang="scss" scoped>
.home {
  container: home / inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-1) 0 var(--space-8);
}

.home-header {
  .date {
    color: var(--text-tertiary);
  }

  h1 {
    margin: 8px 0 0;
    font-size: var(--font-size-large-title);
    font-weight: 700;
    line-height: var(--line-height-heading);
    letter-spacing: var(--tracking-display);
  }
}

.banner-section {
  overflow: hidden;
  border-radius: var(--radius-panel);
}

.section-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;

  h2 {
    margin: 4px 0 0;
    font-size: var(--font-size-title);
    font-weight: 600;
    line-height: var(--line-height-heading);
    letter-spacing: var(--tracking-display);
  }
}

.section-kicker {
  color: var(--text-tertiary);
}

.featured-grid {
  display: grid;
  grid-template-areas:
    "daily fm"
    "radar like";
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  grid-template-rows: minmax(410px, auto) 118px;
  gap: 16px;
  align-items: stretch;

  > * {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .daily-feature {
    grid-area: daily;
  }

  .fm-feature {
    grid-area: fm;
  }

  .radar-feature {
    grid-area: radar;
  }

  .like-feature {
    grid-area: like;
  }
}

.feed-heading {
  margin-bottom: 20px;
}

.feed-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;

  button {
    padding: 7px 11px;
    color: var(--text-secondary);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    border: 0;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--n-text-color) 6%, transparent);
    cursor: pointer;
    transition:
      color var(--duration-200) var(--ease-out),
      background-color var(--duration-200) var(--ease-out);

    &:focus-visible {
      color: var(--n-text-color);
      background: color-mix(in srgb, var(--n-text-color) 11%, transparent);
    }

    @media (hover: hover) {
      &:hover {
        color: var(--n-text-color);
        background: color-mix(in srgb, var(--n-text-color) 11%, transparent);
      }
    }
  }
}

.feed-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-auto-flow: dense;
  grid-auto-rows: 8px;
  align-items: start;
  gap: 8px 16px;
}

.feed-skeleton {
  grid-row: span 32;
  width: 100%;
  height: 260px;
  border-radius: var(--radius-panel);

  &.is-wide {
    grid-column: span 2;
    grid-row: span 24;
    height: 190px;
  }
}

@container home (max-width: 1100px) {
  .featured-grid {
    grid-template-rows: minmax(380px, auto) 118px;
  }

  .feed-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@container home (max-width: 880px) {
  .home {
    gap: 34px;
  }

  .featured-grid {
    grid-template-areas:
      "daily"
      "fm"
      "radar"
      "like";
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;

    .daily-feature,
    .fm-feature,
    .radar-feature,
    .like-feature {
      width: 100%;
    }

    .daily-feature {
      min-height: 320px;
    }

    .fm-feature {
      min-height: 168px;
    }

    .radar-feature,
    .like-feature {
      min-height: 96px;
    }
  }
}

@container home (max-width: 760px) {
  .section-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 12px;
  }

  .feed-heading {
    margin-bottom: 16px;
  }

  .feed-links {
    width: 100%;
    justify-content: flex-start;
    flex-wrap: nowrap;
    padding-bottom: 3px;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    button {
      flex: none;
      min-height: 36px;
    }
  }

  .feed-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 12px;
  }
}

@container home (max-width: 520px) {
  .home {
    gap: 28px;
    padding-bottom: 28px;
  }

  .home-header h1 {
    margin-top: 6px;
    font-size: var(--font-size-large-title);
  }

  .section-heading {
    margin-bottom: 14px;

    h2 {
      font-size: 24px;
    }
  }

  .featured-grid {
    gap: 12px;

    .daily-feature {
      min-height: 280px;
    }
  }

  .feed-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 10px;
  }

  .feed-skeleton.is-wide {
    grid-column: span 2;
  }
}

@container home (max-width: 360px) {
  .feed-grid {
    grid-template-columns: minmax(0, 1fr);
    column-gap: 0;
  }

  .feed-skeleton.is-wide {
    grid-column: span 1;
  }
}
</style>
