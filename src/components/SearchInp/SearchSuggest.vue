<template>
  <div v-if="Object.keys(suggest).length === 0" class="suggest-tip">
    <n-icon size="16" :component="Find" />
    <span>{{ $t("nav.search.noSuggestions") }}</span>
  </div>
  <div v-else class="suggest-all">
    <div v-show="!suggest.order" class="loading">
      <n-icon size="16" :component="Find" />
      <span>{{ $t("nav.search.searchTip") }}</span>
    </div>
    <div v-for="group in shown" :key="group.key" class="suggest-item">
      <div class="type">
        <n-icon size="18">
          <component :is="group.icon" theme="filled" />
        </n-icon>
        <span class="name">{{ $t(`nav.search.${group.key}`) }}</span>
      </div>
      <span
        v-for="item in suggest[group.key]"
        :key="item.id"
        class="names"
        role="link"
        tabindex="0"
        @keydown.enter="$emit('open', group.path, item.id, $event)"
        @click="$emit('open', group.path, item.id, $event)"
      >
        {{ group.text(item) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
/** What the typed text may mean: songs, artists, albums and playlists, each a link to its page. */
import { computed } from "vue";
import { Find, MusicOne, Record as Vinyl, RecordDisc, Voice } from "@icon-park/vue-next";

const { suggest } = defineProps<{
  /** The search-suggest response as the API returns it (songs, artists, …, order). */
  suggest: Record<string, any>;
}>();
defineEmits<{ open: [path: string, id: number, event: Event] }>();

const GROUPS = [
  {
    key: "songs",
    path: "/song",
    icon: MusicOne,
    text: ({ name, artists }) => (artists?.[0]?.name ? `${name} - ${artists[0].name}` : name),
  },
  { key: "artists", path: "/artist", icon: Voice, text: ({ name }) => name },
  {
    key: "albums",
    path: "/album",
    icon: RecordDisc,
    text: ({ name, artist }) => `${name} - ${artist.name}`,
  },
  { key: "playlists", path: "/playlist", icon: Vinyl, text: ({ name }) => name },
];
const shown = computed(() => GROUPS.filter(({ key }) => suggest[key]));
</script>

<style lang="scss" scoped>
.suggest-tip {
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  .n-icon {
    margin-right: 6px;
  }
}
.suggest-all {
  .loading {
    display: flex;
    flex-direction: row;
    justify-content: center;
    align-items: center;
    .n-icon {
      margin-right: 6px;
    }
  }
  .suggest-item {
    margin-bottom: 10px;
    &:nth-last-of-type(1) {
      margin-bottom: 0;
    }
    .type {
      color: var(--main-color);
      display: flex;
      flex-direction: row;
      align-items: center;
      margin-bottom: 4px;
      .n-icon {
        margin-bottom: 2px;
      }
      .name {
        font-size: 13px;
        margin-left: 4px;
      }
    }
    .names {
      display: block;
      padding: 10px 12px 10px 16px;
      font-size: 13px;
      cursor: pointer;
      transition: all var(--duration-300) var(--ease-out);
      border-radius: var(--radius-md);
      // "name - artist" runs long; clip to one line with an ellipsis
      // rather than wrapping to two and overflowing the row height.
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      @media (hover: hover) {
        &:hover {
          background-color: var(--n-border-color);
        }
      }
    }
  }
}
</style>
