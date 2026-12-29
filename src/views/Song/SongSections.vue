<template>
  <div class="song-sections">
    <section v-if="!related?.similar || related.similar.length">
      <n-h6 class="section-title">{{ $t("general.name.similarSongs") }}</n-h6>
      <PageLoadState v-if="related?.failed" error @retry="related.load()" />
      <SongTiles v-else :songs="related?.similar ?? null" :shown="6" show-artist plain />
    </section>
    <section v-if="showFacts">
      <n-h6 class="section-title">{{ $t("general.name.aboutSong") }}</n-h6>
      <div v-if="wiki" v-content-intro class="facts">
        <div v-for="fact in wiki.facts" :key="fact.type" class="fact">
          <n-text class="label" :depth="3">{{ fact.label }}</n-text>
          <n-text class="value selectable">{{ fact.values.join(" / ") }}</n-text>
        </div>
      </div>
      <div v-else class="facts" aria-busy="true">
        <div v-for="n in 5" :key="n" class="fact">
          <span class="label"><n-skeleton text style="width: 32px" /></span>
          <span class="value"><n-skeleton text style="width: 60%" /></span>
        </div>
      </div>
    </section>
    <section v-if="showComments">
      <n-h6 class="section-title">
        <button class="section-link" type="button" @click="openComments">
          {{ $t("general.name.hotComments") }}
          <n-icon :component="ChevronRightRound" />
        </button>
      </n-h6>
      <PageLoadState v-if="comments?.error" error @retry="comments.refresh(true)" />
      <div v-else-if="!comments || comments.loading" class="comments" aria-busy="true">
        <HotComment v-for="n in 3" :key="n" />
      </div>
      <div v-else v-content-intro class="comments">
        <HotComment
          v-for="item in comments.hot.slice(0, 3)"
          :key="item.commentId"
          :comment="item"
          @click="openComments"
        />
      </div>
    </section>
    <!-- One row of covers, whichever fills it. -->
    <section v-if="related?.artist && (!related.albums || related.albums.length)">
      <n-h6 class="section-title">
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
        columns="3 m:6"
        gridCollapsed
        :gridCollapsedRows="1"
      />
    </section>
    <section v-else-if="wiki ? playlists.length : !related?.failed">
      <n-h6 class="section-title">{{ $t("general.name.relatedPlaylists") }}</n-h6>
      <CoverLists
        :listData="playlists"
        :loading="!wiki"
        :loadingNum="6"
        columns="3 m:6"
        gridCollapsed
        :gridCollapsedRows="1"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronRightRound } from "@vicons/material";
import CoverLists from "@/components/DataList/CoverLists.vue";
import SongTiles from "@/components/DataList/SongTiles.vue";
import PageLoadState from "@/components/Navigation/PageLoadState.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { useLayerNavigation } from "@/utils/navigation";
import { formatNumber } from "@/utils/timeTools";
import HotComment from "./HotComment.vue";
import type { useSongRelated } from "./useSongRelated";

const { related } = defineProps<{
  /** Left out under the page's own skeleton: every part is one too. */
  related?: ReturnType<typeof useSongRelated>;
}>();

const { t } = useI18n();
const navigation = useLayerNavigation();
const { vContentIntro } = useContentIntro();

const wiki = computed(() => related?.wiki);
const comments = computed(() => related?.comments);
const playlists = computed(() =>
  (wiki.value?.playlists ?? []).map(({ playCount, ...item }) => ({
    ...item,
    caption: t("general.name.playCount", { count: formatNumber(playCount) }),
  })),
);

// A part with nothing in it goes; without the wiki, only the similar songs say so.
const showFacts = computed(() => (wiki.value ? wiki.value.facts.length > 0 : !related?.failed));
const showComments = computed(() => {
  const thread = comments.value;
  return !thread || thread.loading || thread.error || thread.hot.length > 0;
});

const openAlbums = (origin: Event) =>
  navigation.openPage(`/artist/albums?id=${related?.artist.id}&page=1`, { origin });
const openComments = (origin: Event) =>
  navigation.openPage(`/comment?id=${related?.id}&page=1`, { origin });
</script>

<style lang="scss" scoped>
// One grid: everything starts at the left edge or at one of three columns, which are also two
// covers of the last row each. Only space parts the sections, far more of it than there is inside
// them. Only a title is bold.
.song-sections {
  container: song-sections / inline-size;
  display: flex;
  flex-direction: column;
  gap: 56px;
  min-width: 0;
  // The header's own inset.
  padding: 0 2px;
  margin-top: 24px;

  @media (max-width: 768px) {
    gap: 40px;
    padding: 0;
    margin-top: 8px;
  }
}

.section-title {
  margin: 0 0 16px;
  font-size: 18px;
  font-weight: 700;
  // The height of the arrow.
  line-height: 22px;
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

.comments {
  display: grid;
  gap: 26px 20px;
}

.facts {
  display: grid;
  gap: 14px 20px;
}

.fact {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 15px;

  // As wide as a cover, which four characters fill, so the values start where the songs' names do.
  .label {
    flex: none;
    min-width: 44px;
    font-size: 11px;
    white-space: nowrap;
  }

  .value {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}

// The song tiles have three columns from this width on.
@container song-sections (min-width: 700px) {
  .comments,
  .facts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .facts {
    row-gap: 22px;
  }

  .fact {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;

    .label {
      font-size: 12px;
    }

    .value {
      flex: none;
    }
  }
}
</style>
