<template>
  <div class="song-sections">
    <div v-if="showSimilar || showFacts" class="overview">
      <section v-if="showSimilar">
        <n-h6 class="section-title" prefix="bar">{{ $t("general.name.similarSongs") }}</n-h6>
        <PageLoadState v-if="related?.failed" error @retry="related.load()" />
        <SongTiles v-else :songs="related?.similar ?? null" show-artist />
      </section>
      <section v-if="showFacts">
        <n-h6 class="section-title" prefix="bar">{{ $t("general.name.aboutSong") }}</n-h6>
        <div v-if="wiki" v-content-intro class="facts">
          <div v-for="fact in wiki.facts" :key="fact.type" class="fact">
            <n-text class="label" :depth="3">{{ fact.label }}</n-text>
            <n-text class="value selectable">{{ fact.values.join(" / ") }}</n-text>
          </div>
        </div>
        <div v-else class="facts" aria-busy="true">
          <div v-for="n in 5" :key="n" class="fact">
            <span class="label"><n-skeleton text style="width: 32px" /></span>
            <span class="value"><n-skeleton text style="width: 70%" /></span>
          </div>
        </div>
      </section>
    </div>
    <section v-if="showPlaylists">
      <n-h6 class="section-title" prefix="bar">{{ $t("general.name.relatedPlaylists") }}</n-h6>
      <CoverLists
        :listData="playlists"
        :loading="!wiki"
        :loadingNum="12"
        gridCollapsed
        :gridCollapsedRows="2"
      />
    </section>
    <section v-if="related?.artist && (!related.albums || related.albums.length)">
      <n-h6 class="section-title" prefix="bar">
        <button class="section-link" type="button" @click="openAlbums">
          {{ $t("general.name.moreByArtist", { name: related.artist.name }) }}
          <n-icon :component="ChevronRightRound" />
        </button>
      </n-h6>
      <CoverLists
        :listData="related.albums ?? []"
        listType="album"
        :loading="!related.albums"
        :loadingNum="6"
        gridCollapsed
        :gridCollapsedRows="1"
      />
    </section>
    <section v-if="!comments || comments.loading || comments.error || comments.hot.length">
      <n-h6 class="section-title" prefix="bar">{{ $t("general.name.hotComments") }}</n-h6>
      <PageLoadState v-if="comments?.error" error @retry="comments.refresh(true)" />
      <div v-else-if="!comments || comments.loading" class="comment-stack" aria-busy="true">
        <n-skeleton v-for="n in 3" :key="n" class="row-skeleton" />
      </div>
      <template v-else>
        <div v-content-intro class="comment-stack">
          <Comment
            v-for="item in comments.hot.slice(0, 3)"
            :key="item.commentId"
            :commentData="item"
            :resourceId="related?.id"
            preview
          />
        </div>
        <div class="all-comments">
          <n-button strong secondary round @click="openComments">
            {{ $t("general.name.allComments") }} · {{ formatNumber(comments.total) }}
          </n-button>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ChevronRightRound } from "@vicons/material";
import Comment from "@/components/Comment/index.vue";
import CoverLists from "@/components/DataList/CoverLists.vue";
import SongTiles from "@/components/DataList/SongTiles.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { useLayerNavigation } from "@/utils/navigation";
import { formatNumber } from "@/utils/timeTools";
import type { useSongRelated } from "./useSongRelated";

const { related } = defineProps<{
  /** Left out under the page's own skeleton: every part is one too. */
  related?: ReturnType<typeof useSongRelated>;
}>();

const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();

const wiki = computed(() => related?.wiki);
const comments = computed(() => related?.comments);
const playlists = computed(() =>
  (wiki.value?.playlists ?? []).map((item) => ({
    ...item,
    playCount: formatNumber(item.playCount),
  })),
);

// A part with nothing in it goes; without the wiki, only the similar songs say so.
const showSimilar = computed(() => !related?.similar || related.similar.length > 0);
const showFacts = computed(() => (wiki.value ? wiki.value.facts.length > 0 : !related?.failed));
const showPlaylists = computed(() => (wiki.value ? playlists.value.length > 0 : !related?.failed));

const openAlbums = (origin: Event) =>
  navigation.openPage(`/artist/albums?id=${related?.artist.id}&page=1`, { origin });
const openComments = (origin: Event) =>
  navigation.openPage(`/comment?id=${related?.id}&page=1`, { origin });
</script>

<style lang="scss" scoped>
// The gaps are the page's own (`detail-header.page`).
.song-sections {
  container: song-sections / inline-size;
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;

  @media (max-width: 768px) {
    gap: 14px;
  }
}

.overview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: inherit;
}

.section-title {
  margin: 0 0 12px;
  font-size: 16px;
  font-weight: 700;
}

// As the titles of the artist page that lead on.
.section-link {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;

  .n-icon {
    color: var(--text-tertiary);
    font-size: 22px;
    transition: transform var(--duration-150) var(--ease-out);
  }

  @media (hover: hover) {
    &:hover {
      color: var(--main-color);

      .n-icon {
        transform: translateX(2px);
      }
    }
  }
}

// As the rows of a local song's details (`LocalSongInfoPane`).
.facts {
  overflow: hidden;
  border-radius: var(--radius-md);
}

.fact {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 9px 12px;
  font-size: 13px;

  &:nth-child(odd) {
    background-color: color-mix(in srgb, var(--n-text-color) 3%, transparent);
  }

  &:nth-child(even) {
    background-color: color-mix(in srgb, var(--n-text-color) 6%, transparent);
  }

  .label {
    flex: 0 0 64px;
    font-size: 12px;
  }

  .value {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}

.row-skeleton {
  height: 82px;
}

.all-comments {
  display: flex;
  justify-content: center;
  margin-top: 20px;
}

@container song-sections (min-width: 820px) {
  .overview:has(> :nth-child(2)) {
    grid-template-columns: minmax(0, 1fr) minmax(240px, 0.4fr);
  }
}
</style>
