<template>
  <aside
    ref="panelRef"
    :class="['desktop-queue-panel', { show: shown, parked: !show && !shown && !fading }]"
    :aria-hidden="!show"
    :inert="!show"
    data-navigation-layer="queue-player"
  >
    <div class="queue-surface" aria-hidden="true"></div>
    <div :class="['queue-content', { fading }]">
      <PlayerQueueList
        v-if="music.getPlaylists.length"
        ref="queueListRef"
        class="queue-list"
        row-prefix="desktop-queue"
      />
      <div class="queue-empty" v-else>
        {{ $t("other.playlistEmpty") }}
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { musicStore } from "@/store";
import { useRecentChange } from "@/composables/useRecentChange";
import { frameShown } from "@/utils/ui/yieldToBrowser";
import { useLayerNavigation } from "@/utils/navigation";
import PlayerQueueList from "../queue/PlayerQueueList.vue";

const props = defineProps<{
  show: boolean;
}>();

const music = musicStore();
// The panel comes in once its first frame, drawn out of sight, is on screen: that one is slow
// (50–90 ms on macOS), and a transition started with it was mostly over by the next.
const shown = ref(props.show);
watch(
  () => props.show,
  async (show) => {
    if (show) await frameShown();
    shown.value = props.show;
  },
);
// As long as the panel takes to come or go (`.fading`): at rest the rows' edge fades have to follow the scroll.
const fading = useRecentChange(shown, 480);
const queueListRef = ref<InstanceType<typeof PlayerQueueList> | null>(null);
const scrollTimer = ref<number | null>(null);
const scrollCurrentQueueSong = (smooth = false) => queueListRef.value?.scrollToCurrent(smooth);

watch(
  () => [props.show, music.persistData.playSongIndex] as const,
  ([show], [wasShown]) => {
    if (scrollTimer.value) window.clearTimeout(scrollTimer.value);
    if (!show) return;
    // 刚打开就对准：面板一直挂着，滑入过程中看到的已经是当前行。打开期间切歌则稍后跟过去。
    if (!wasShown) nextTick(() => scrollCurrentQueueSong());
    else scrollTimer.value = window.setTimeout(() => scrollCurrentQueueSong(true), 360);
  },
);

// A press anywhere outside closes the panel, as a popover does; the press still lands on what it
// was aimed at. Not the toggle (it would close here, then reopen on its click), nor what Naive
// teleports out of the player (the output menu, dialogs, toasts), nor the window controls.
const navigation = useLayerNavigation();
const panelRef = ref<HTMLElement | null>(null);
const KEEP_OPEN =
  ".desktop-toggle-controls, .glass-sheet, .action-sheet, .v-binder-follower-container, .n-modal-container, .n-drawer-container, .n-message-container, .titlebar-area--floating";
const closeOnOutsidePress = (event: PointerEvent) => {
  const target = event.target;
  if (event.button !== 0 || !(target instanceof Element)) return;
  if (panelRef.value?.contains(target) || target.closest(KEEP_OPEN)) return;
  navigation.closeQueue();
};
watch(
  () => props.show,
  (show) => {
    if (show) window.addEventListener("pointerdown", closeOnOutsidePress, true);
    else window.removeEventListener("pointerdown", closeOnOutsidePress, true);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (scrollTimer.value) window.clearTimeout(scrollTimer.value);
  window.removeEventListener("pointerdown", closeOnOutsidePress, true);
});
</script>

<style lang="scss" scoped>
.desktop-queue-panel {
  position: absolute;
  top: clamp(86px, 10vh, 116px);
  right: var(--bplayer-rail-right);
  bottom: clamp(88px, 12vh, 118px);
  width: clamp(340px, 28vw, 430px);
  box-sizing: border-box;
  pointer-events: none;

  // 面板自己不挂 opacity / transform / filter / z-index：那是 stacking context，
  // 里面的 plus-lighter 在滑入期间混不出去，落定才突然加亮。毛玻璃和文字拆成同级，
  // 各自套同一套显隐；文字自己带混合，自己动不隔断。
  &.show {
    pointer-events: auto;

    .queue-surface {
      opacity: 1;
      transform: none;
    }
  }
}

// Closed, and its fade over: nothing in it is rendered until it opens again. Hidden by opacity
// alone it kept its layers, which every frame of anything else in the player walks again (WebKit).
.desktop-queue-panel.parked {
  content-visibility: hidden;

  // The playing song's entrance (PlayerQueueList) cannot run in here, and Chromium asked for 60 frames
  // a second waiting for it. Not `animation: none`: opening the queue would then play it.
  :deep(.queue-now :is(.queue-now-cover, .queue-info)) {
    animation-duration: 0s;
  }
}

// The text must not sit under an opacity or a transform, even mid-animation: either isolates it,
// and its plus-lighter would blend with the panel's transparent box until the panel settled. So
// each box of the list fades and slides by itself, on the compositor, in step with the surface; a
// variable faded above them restyled the whole list on every frame. The surface holds no blend and
// animates as usual.
@mixin queue-boxes {
  .queue-empty,
  :deep(.queue-section),
  :deep(.queue-now::after),
  :deep(.queue-now-cover),
  :deep(.queue-now .queue-info),
  :deep(.queue-mode),
  :deep(.queue-row-body > *),
  :deep(.queue-row-delete) {
    @content;
  }
}

// A `view()` timeline runs on these boxes' opacity (PlayerQueueList), and Chromium starts no
// transition on a property that has an animation: they came and went at once. They fade by a filter
// instead. Not by a variable in the keyframes: the compositor kept its old value, and the first row
// stayed invisible.
@mixin timeline-boxes {
  :deep(.view-fade :is(.queue-section, .queue-row-body > *)) {
    @content;
  }
}

.desktop-queue-panel:not(.show) {
  @include queue-boxes {
    opacity: 0;
    transform: translateX(28px);
  }

  @include timeline-boxes {
    opacity: var(--row-opacity, 1);
    filter: opacity(0);
  }
}

.queue-content.fading {
  @include queue-boxes {
    transition:
      opacity 0.32s cubic-bezier(0.25, 1, 0.5, 1),
      transform 0.46s cubic-bezier(0.25, 1, 0.5, 1);
  }

  @include timeline-boxes {
    transition:
      filter 0.32s cubic-bezier(0.25, 1, 0.5, 1),
      transform 0.46s cubic-bezier(0.25, 1, 0.5, 1);
  }

  // Out of sight, and two in three rows: WebKit paints a layer for every box that fades, all of
  // them in the frame after the click.
  :deep(.queue-row.buffered .queue-row-body > *) {
    transition: none;
  }
}

.queue-surface,
.queue-content {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-md);
}

.queue-surface {
  opacity: 0;
  transform: translate3d(28px, 0, 0);
  // Keeps one layer through the slide, so the blur is not moved between layers at its ends.
  will-change: transform, opacity;
  transition:
    opacity 0.32s cubic-bezier(0.25, 1, 0.5, 1),
    transform 0.46s cubic-bezier(0.25, 1, 0.5, 1);
}

// No z-index on either: a z-index makes the content a stacking context, and the rows' plus-lighter
// would blend with its transparent box instead of the cover. DOM order already puts the panel over
// the lyrics column (DesktopPlayerLayout `.right`) and the text over the surface.
.queue-surface {
  background: rgba(20, 20, 20, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 24px 72px rgba(0, 0, 0, 0.26);
  -webkit-backdrop-filter: blur(36px) saturate(1.2);
  backdrop-filter: blur(36px) saturate(1.2);
  pointer-events: none;
}

.queue-content {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  padding: 18px 14px 14px;
  box-sizing: border-box;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  // 混合不挂在这块上：封面是它的子节点，会跟着被加亮。
  // The list blends its own boxes (PlayerQueueList).
  .queue-empty {
    mix-blend-mode: plus-lighter;
  }
}

.queue-list {
  min-height: 0;
  overflow-x: clip;
  overscroll-behavior: contain;
  padding: 2px 2px 8px;
  // No `contain: paint`: it isolates the list the same way.
}

.queue-empty {
  height: 40vh;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  opacity: 0.56;
}

@media (max-width: 1180px) {
  .desktop-queue-panel {
    width: min(390px, calc(100vw - 2 * var(--bplayer-rail-right)));
  }
}
</style>
