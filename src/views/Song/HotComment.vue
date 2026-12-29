<template>
  <button v-if="comment" class="hot-comment" type="button">
    <img
      class="avatar"
      :src="getCoverUrl(comment.user.avatarUrl, 80)"
      alt=""
      loading="lazy"
      data-img-fallback="avatar"
    />
    <span class="who">
      <span class="name text-hidden">{{ comment.user.nickname }}</span>
      <span class="sub">
        {{ getCommentTime(comment.time) }}
        <n-icon class="like" :component="ThumbsUp" />
        {{ formatNumber(comment.likedCount) }}
      </span>
    </span>
    <span class="text">{{ comment.content?.replace(BLANKS, " ").trim() }}</span>
  </button>
  <div v-else class="hot-comment is-skeleton">
    <n-skeleton circle width="44px" height="44px" />
    <span class="who">
      <n-skeleton text style="width: 40%" />
      <n-skeleton text style="width: 25%" />
    </span>
    <span class="text"><n-skeleton text :repeat="2" /></span>
  </div>
</template>

<script setup lang="ts">
/** A comment as the song page previews it, laid out like a song tile. A click leads to them all. */
import { ThumbsUp } from "@icon-park/vue-next";
import getCoverUrl from "@/utils/ncm/getCoverUrl";
import { formatNumber, getCommentTime } from "@/utils/timeTools";

defineProps<{
  /** Left out while it loads. */
  comment?: Record<string, any>;
}>();

// Some space their lines out with braille blanks (U+2800), which `\s` leaves out.
const BLANKS = /[\s\u2800]+/g;
</script>

<style lang="scss" scoped>
.hot-comment {
  appearance: none;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-content: start;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;

  &.is-skeleton {
    cursor: default;

    .who {
      gap: 6px;
    }
  }

  @media (hover: hover) {
    &:not(.is-skeleton):hover .name {
      color: var(--main-color);
    }
  }
}

.avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  object-fit: cover;
}

.who {
  display: grid;
  min-width: 0;
}

.name {
  transition: color var(--duration-150) var(--ease-out);
}

.sub {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-tertiary);
  font-size: 12px;
}

.like {
  margin-left: auto;
}

.text {
  grid-column: 2;
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-height: 24px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
</style>
