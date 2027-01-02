<template>
  <div class="detail-page">
    <div :class="['detail-header', { 'with-disc': $slots.disc }]" :style="accent">
      <RouteArtwork v-slot="{ imageProps }" class="detail-cover" data-navigation-cover="page">
        <slot name="cover">
          <n-image
            show-toolbar-tooltip
            class="cover-image"
            :img-props="imageProps"
            :src="cover"
            :previewed-img-props="{ style: { borderRadius: 'var(--radius-md)' } }"
            :preview-src="coverPreview ?? cover"
            fallback-src="/images/pic/default.png"
            @load="emit('coverLoad', $event)"
          />
        </slot>
        <slot name="disc"><RouteShadow class="cover-shadow" :src="cover" /></slot>
        <slot name="badge" />
      </RouteArtwork>
      <div class="detail-meta">
        <div class="detail-title selectable">
          <span v-content-intro class="detail-kind">{{ kind }}</span>
          <n-text class="name" data-navigation-title="page">
            <OverflowMarquee :key="title">{{ title }}</OverflowMarquee>
          </n-text>
          <div v-if="$slots.creator" v-content-intro class="creator"><slot name="creator" /></div>
        </div>
        <div v-if="$slots.stats" v-content-intro class="detail-stats"><slot name="stats" /></div>
        <div
          v-if="description"
          v-content-intro
          :class="['detail-description', { cut: descriptionCut }]"
        >
          <span ref="descriptionRef" class="text text-hidden selectable">{{ description }}</span>
          <n-button
            v-if="descriptionCut"
            class="touch-target"
            text
            strong
            @click="descriptionShown = true"
          >
            {{ $t("home.title.more") }}
          </n-button>
        </div>
        <div v-content-intro class="detail-actions">
          <slot name="actions" />
        </div>
      </div>
    </div>
    <slot />
    <GlassSheet v-model:show="descriptionShown" :title="descriptionTitle">
      <n-text class="selectable long-text">{{ description }}</n-text>
    </GlassSheet>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import RouteArtwork from "@/components/Navigation/RouteArtwork.vue";
import RouteShadow from "@/components/Navigation/RouteShadow.vue";
import { useContentIntro } from "@/composables/useContentIntro";
import { usePageAccent } from "@/composables/useContentPanelAccent";
import { useTextOverflow } from "@/composables/useTextOverflow";

/**
 * The page of one playlist, album, artist or song: its header, and below it (default slot) what
 * the page is about. `DetailPageSkeleton` is the same page while it loads.
 */
const props = defineProps<{
  /** The line above the title: what this is a page of. */
  kind: string;
  title: string;
  cover: string;
  /** The larger picture the cover opens to. */
  coverPreview?: string;
  description?: string;
  /** The title of the sheet a long description opens in. */
  descriptionTitle?: string;
}>();

const emit = defineEmits<{ coverLoad: [event: Event] }>();

defineSlots<{
  default?(): unknown;
  /** In place of the cover's picture. */
  cover?(): unknown;
  /** A record looking out from behind the cover, in place of its shadow. */
  disc?(): unknown;
  /** Laid over the cover. */
  badge?(): unknown;
  creator?(): unknown;
  /** `DetailStat`s, and a badge or two (`n-tag`). */
  stats?(): unknown;
  /** Buttons; one that shows only an icon takes the class `icon-action`. */
  actions?(): unknown;
}>();

const { vContentIntro } = useContentIntro();
const accent = usePageAccent();
const descriptionShown = ref(false);
const descriptionRef = ref<HTMLElement | null>(null);
const descriptionCut = useTextOverflow(descriptionRef, () => props.description);
</script>

<style lang="scss" scoped>
@use "@/style/detail-artwork" as artwork;
@use "@/style/detail-header";
@use "@/style/mask" as *;

.detail-page {
  @include detail-header.page;
}

.detail-header {
  @include detail-header.columns;

  &.with-disc {
    @include artwork.album(".detail-cover");
  }
}

.detail-cover {
  @include detail-header.cover;
  position: relative;
  display: flex;

  &:active {
    transform: scale(0.95);
  }

  :deep(:is(.cover-image, .route-cover)) {
    z-index: 1;
  }

  .cover-image {
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: var(--radius-md);

    :deep(img) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .cover-shadow {
    position: absolute;
    inset: 10px 0 0;
    z-index: 0;
    width: 100%;
    height: 100%;
    filter: blur(18px) opacity(0.28);
    transform: scale(0.92, 0.94);
  }
}

.detail-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;

  :deep(.n-text) {
    color: inherit;
  }
}

.detail-title {
  @include detail-header.title;

  @media (max-width: 768px) {
    @include detail-header.title-compact;
  }
}

.detail-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin-top: 13px;
  color: var(--text-tertiary);

  // The size it has in a list.
  :deep(.n-tag) {
    height: 18px;
    color: inherit;
    background-color: color-mix(in srgb, currentColor 14%, transparent);
  }
}

.detail-description {
  position: relative;
  max-width: 760px;
  margin-top: 14px;

  .text {
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 22px;
    color: var(--text-tertiary);
  }

  // The second line makes way for the button at its end.
  &.cut .text {
    @include mask(linear-gradient(#000 0 0), linear-gradient(to left, transparent 3em, #000 6em));
    -webkit-mask-position: top, bottom;
    mask-position: top, bottom;
    -webkit-mask-size: 100% 22px;
    mask-size: 100% 22px;
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
  }

  // On the line's own height: `touch-target` is what a finger gets, not global.scss's 44px box.
  .n-button {
    position: absolute;
    right: 0;
    bottom: 0;
    min-width: 0;
    min-height: 0;
    height: 22px;
    font-size: inherit;
  }
}

// Only what is here has a shape; all above it is text. The cover's colour is full on the main
// button and a tint on the rest.
.detail-actions {
  --action: var(--content-panel-button-rgb, 226, 154, 128);
  --on-action: var(--content-panel-on-button-rgb, 18, 18, 22);
  --action-size: 34px;
  --tint: 0.14;

  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 16px;

  html[data-theme="dark"] & {
    --tint: 0.26;
  }

  @media (max-width: 768px) {
    --action-size: 38px;
    gap: 8px;
  }

  // The least height a finger gets everywhere (global.scss); a circle needs it both ways.
  @media (pointer: coarse) {
    --action-size: var(--control-touch-size);
  }

  :deep(.n-button) {
    --n-color: rgba(var(--action), var(--tint));
    --n-color-hover: rgba(var(--action), calc(var(--tint) + 0.1));
    --n-color-pressed: rgba(var(--action), calc(var(--tint) - 0.04));
    --n-color-focus: rgba(var(--action), calc(var(--tint) + 0.06));

    height: var(--action-size);
    font-weight: 500;
  }

  // The one a page marks as its main one: play.
  :deep(.n-button--primary-type) {
    --n-color: rgba(var(--action), 0.86);
    --n-color-hover: rgb(var(--action));
    --n-color-pressed: rgba(var(--action), 0.74);
    --n-color-focus: rgba(var(--action), 0.92);
    --n-text-color: rgb(var(--on-action));
    --n-text-color-hover: rgb(var(--on-action));
    --n-text-color-pressed: rgb(var(--on-action));
    --n-text-color-focus: rgb(var(--on-action));

    min-width: 112px;
    border: 1px solid rgba(var(--on-action), 0.16);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.26),
      inset 0 0 0 1px rgba(var(--action), 0.2),
      0 8px 18px rgba(var(--content-panel-accent-rgb, 0, 0, 0), 0.12);
    font-weight: 700;

    // Play and a song's four circles in the app fit one row on a 360px phone.
    @media (max-width: 420px) {
      min-width: 88px;
      padding-inline: 14px;
    }
  }

  :deep(.n-button.icon-action) {
    width: var(--action-size);
    min-width: var(--action-size);
  }

  // The border above is the button's own.
  :deep(:is(.n-button__border, .n-button__state-border)) {
    border-color: transparent !important;
  }
}
</style>
