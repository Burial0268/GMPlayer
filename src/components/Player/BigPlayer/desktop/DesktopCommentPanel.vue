<template>
  <aside :class="['desktop-comment-panel', { 'view-fade': viewTimelines }]" aria-live="polite">
    <CommentPanelHeader
      :loading="loading"
      :busy="loading || loadingMore"
      @refresh="refreshComments"
      @close="$emit('close')"
    />

    <div class="comment-tabs" role="tablist" :aria-label="$t('general.name.comment')">
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'hot'"
        :class="{ active: activeTab === 'hot' }"
        @click="activeTab = 'hot'"
      >
        {{ $t("general.name.hotComments") }}
        <span v-if="hotComments.length">{{ hotComments.length }}</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'all'"
        :class="{ active: activeTab === 'all' }"
        @click="activeTab = 'all'"
      >
        {{ $t("general.name.allComments") }}
        <span v-if="commentsCount">{{ commentsCount }}</span>
      </button>
    </div>

    <div class="comment-scroll" :aria-busy="waiting">
      <div v-if="waiting" class="comment-grid skeleton-grid">
        <n-skeleton v-for="index in 6" :key="index" class="comment-skeleton" />
      </div>

      <div v-else-if="loadError" class="comment-state">
        <n-icon size="34" :component="ErrorOutlineRound" />
        <span>{{ $t("general.message.acquisitionFailed") }}</span>
        <button type="button" @click="refreshComments">{{ $t("general.name.reload") }}</button>
      </div>

      <template v-else>
        <div v-if="visibleComments.length" class="comment-grid">
          <CommentRows :key="activeTab" :comments="visibleComments" :songId="songId" />
          <button
            v-if="activeTab === 'all' && hasMore"
            class="load-more"
            type="button"
            :disabled="loadingMore"
            @click="loadMore"
          >
            <n-spin v-if="loadingMore" :size="16" />
            <span>{{ $t("general.name.loadMore") }}</span>
          </button>
        </div>

        <div v-else class="comment-state empty-state">
          <n-icon size="34" :component="ChatBubbleOutlineRound" />
          <span>{{ $t("general.name.allComments") }} · 0</span>
        </div>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { ChatBubbleOutlineRound, ErrorOutlineRound } from "@vicons/material";
import { useCommentThread } from "@/composables/useCommentThread";
import { musicStore } from "@/store";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import CommentPanelHeader from "./CommentPanelHeader.vue";
import CommentRows from "./CommentRows.vue";

defineEmits<{
  close: [];
}>();

const music = musicStore();
const songId = computed(() => Number(music.getPlaySongData?.id || 0));
// An imported local file has no Netease thread: the composable shows the empty state without asking.
// Checked by its source, since `songId` cannot say it: a local id is a negative hash, not a falsy one.
const threadId = computed(() => (music.getPlaySongData?.local?.uri ? null : songId.value || null));
const {
  tab: activeTab,
  hot: hotComments,
  visible: visibleComments,
  total: commentsCount,
  hasMore,
  loading,
  loadingMore,
  error: loadError,
  refresh,
  loadMore,
} = useCommentThread(threadId);
const refreshComments = () => void refresh(true);

// The rows wait until most of the cover's flight is over (CommentRows). An error or an empty thread
// shows at once.
const landed = ref(false);
const landing = setTimeout(() => (landed.value = true), 600);
onBeforeUnmount(() => clearTimeout(landing));
const waiting = computed(
  () => loading.value || (!landed.value && visibleComments.value.length > 0),
);
</script>

<style lang="scss" scoped>
@use "./stage-box" as *;

.desktop-comment-panel {
  width: 100%;
  height: 100%;
  min-height: 0;
  position: relative;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  color: var(--main-cover-color);
  background: transparent;
  overflow: hidden;
}

.comment-tabs,
.skeleton-grid,
.comment-state,
.load-more {
  @include stage-box;
  mix-blend-mode: plus-lighter;
}

// A box's own dim, registered so the load-more hover can transition it while the stage fade,
// which shares the opacity, still applies frame by frame.
@property --comment-box-opacity {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

.comment-tabs {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 0 4px 9px;
  border-bottom: 1px solid color-mix(in srgb, var(--main-cover-color) 9%, transparent);

  button {
    position: relative;
    appearance: none;
    border: none;
    padding: 7px 0;
    color: inherit;
    background: transparent;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    opacity: 0.46;
    cursor: pointer;
    transition: opacity var(--duration-150) var(--ease-out);

    span {
      margin-left: 4px;
      font-size: 0.68rem;
      font-variant-numeric: tabular-nums;
      opacity: 0.64;
    }

    &::after {
      content: "";
      position: absolute;
      right: 0;
      bottom: 0;
      left: 0;
      height: 2px;
      border-radius: 2px;
      background: currentColor;
      opacity: 0;
      transform: scaleX(0.4);
      transition:
        opacity var(--duration-200) var(--ease-out),
        transform var(--duration-200) var(--ease-out);
    }

    &:focus-visible,
    &.active {
      opacity: 0.94;
    }

    @media (hover: hover) {
      &:hover {
        opacity: 0.94;
      }
    }

    &.active::after {
      opacity: 0.72;
      transform: scaleX(1);
    }
  }
}

.comment-scroll {
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0 4px;
}

.comment-grid {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;

  &.skeleton-grid {
    gap: 8px;
  }
}

.comment-skeleton {
  height: 116px;
  border-radius: var(--radius-md);
  // A row's tint: naive's own grey is near white in the light theme, a flash over the cover's colour.
  background-color: color-mix(in srgb, var(--main-cover-color) 12%, transparent);
}

.comment-state {
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  --comment-box-opacity: 0.58;

  button {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--main-cover-color) 16%, transparent);
    border-radius: var(--radius-sm);
    padding: 7px 12px;
    color: inherit;
    background: color-mix(in srgb, var(--main-cover-color) 8%, transparent);
    cursor: pointer;
  }
}

.load-more {
  appearance: none;
  min-width: 112px;
  min-height: 34px;
  margin: 14px auto 0;
  padding: 7px 14px;
  border: 1px solid color-mix(in srgb, var(--main-cover-color) 12%, transparent);
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: inherit;
  background: color-mix(in srgb, var(--main-cover-color) 7%, transparent);
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
  --comment-box-opacity: 0.68;
  transition:
    --comment-box-opacity var(--duration-150) var(--ease-out),
    background-color var(--duration-150) var(--ease-out);

  &:focus-visible {
    --comment-box-opacity: 1;
    background: color-mix(in srgb, var(--main-cover-color) 12%, transparent);
  }

  @media (hover: hover) {
    &:hover {
      --comment-box-opacity: 1;
      background: color-mix(in srgb, var(--main-cover-color) 12%, transparent);
    }
  }
}
</style>
