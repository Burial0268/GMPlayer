<template>
  <div class="detail-skeleton" :class="kind" aria-busy="true">
    <div class="detail-header">
      <div class="detail-cover" data-navigation-cover="page">
        <img
          v-if="preview?.image"
          :src="preview.image"
          :data-navigation-shared-image="kind === 'artist' ? '' : undefined"
          :data-img-fallback="kind === 'artist' ? 'avatar' : 'cover'"
          alt=""
        />
        <n-skeleton v-else :sharp="false" width="100%" height="100%" />
      </div>
      <div class="detail-meta">
        <span class="detail-kind">{{
          label ?? $t(kind === "artist" ? "general.name.artists" : `general.name.${kind}`)
        }}</span>
        <span v-if="preview?.title" class="detail-name" data-navigation-title="page">{{
          preview.title.text
        }}</span>
        <n-skeleton v-else class="detail-name-placeholder" :sharp="false" />
        <n-skeleton class="creator-placeholder" width="160px" height="23px" />
        <n-skeleton class="stats-placeholder" width="220px" height="20px" />
        <div v-if="kind !== 'song'" class="description-placeholder">
          <n-skeleton text :repeat="2" />
        </div>
        <div class="actions-placeholder">
          <n-skeleton :sharp="false" width="112px" height="100%" />
          <n-skeleton class="icon-placeholder" :sharp="false" height="100%" />
        </div>
      </div>
    </div>
    <!-- What the page has below its header, if that is not a list of songs. -->
    <slot>
      <div class="detail-rows">
        <div v-for="row in 8" :key="row" class="detail-row">
          <n-skeleton :sharp="false" width="42px" height="42px" />
          <div class="row-text"><n-skeleton text width="70%" /><n-skeleton text width="44%" /></div>
        </div>
      </div>
    </slot>
  </div>
</template>

<script setup lang="ts">
import { inject } from "vue";
import { pageSourceKey } from "@/utils/navigation/sources";

defineProps<{
  kind: "album" | "playlist" | "artist" | "song";
  /** In place of the kind's own name. */
  label?: string;
}>();
const preview = inject(pageSourceKey, undefined);
</script>

<style scoped lang="scss">
@use "@/style/detail-artwork" as artwork;
@use "@/style/detail-header";

.detail-skeleton {
  @include detail-header.page;
}
.detail-header {
  @include detail-header.columns;
}
.detail-cover {
  @include detail-header.cover;
  overflow: hidden;
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}
.detail-skeleton.artist .detail-cover {
  overflow: visible;
  border-radius: 0;
  img {
    border-radius: var(--radius-md);
  }
}
.detail-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.detail-kind {
  @include detail-header.eyebrow;
}
// One line like the page's own title (which scrolls when it does not fit), so the shared title
// does not change line count when the page replaces the skeleton.
.detail-name {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: detail-header.$title-artwork;
  font-weight: 700;
  line-height: normal;
}
// From here on, each as tall as what it stands for: the header is centred, so a difference in
// height would move the title when the page replaces the skeleton.
.detail-name-placeholder {
  width: 80%;
  height: 65px;
}
.creator-placeholder {
  margin-top: 10px;
}
.stats-placeholder {
  margin-top: 33px;
}
.description-placeholder {
  height: 44px;
  margin-top: 14px;
  line-height: 22px;
}
.actions-placeholder {
  display: flex;
  height: 34px;
  gap: 12px;
  margin-top: 16px;
}
.icon-placeholder {
  width: auto;
  aspect-ratio: 1;
}
.detail-rows {
  overflow: hidden;
  border-radius: var(--radius-md);
}
.detail-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 9px 6px;
  min-height: 58px;
  &:nth-child(odd) {
    background: color-mix(in srgb, var(--n-text-color) 3%, transparent);
  }
  &:nth-child(even) {
    background: color-mix(in srgb, var(--n-text-color) 6%, transparent);
  }
}
.row-text {
  flex: 1;
  min-width: 0;
}
@media (max-width: 768px) {
  .detail-name {
    font-size: detail-header.$title-compact;
  }
  .detail-name-placeholder {
    height: 36px;
  }
  .actions-placeholder {
    height: 38px;
  }
  .creator-placeholder {
    margin-top: 9px;
  }
}
@media (pointer: coarse) {
  .actions-placeholder {
    height: var(--control-touch-size);
  }
}

.detail-skeleton.album .detail-header {
  @include artwork.album(".detail-cover");
}
</style>
