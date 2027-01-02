<template>
  <Transition name="show">
    <div
      v-show="music.getPlaylists[0] && music.showPlayBar"
      class="player"
      data-mobile-player-bg
      :style="shellAccent"
      @click.stop="setting.bottomClick && bigPlayer.openFromBar()"
      v-bind="listeners"
    >
      <BarProgress />
      <div class="all">
        <BarTrack ref="trackRef" @open="bigPlayer.openFromBar()" @warm="bigPlayer.warm()" />
        <BarControls />
        <BarMenu ref="menuRef" />
      </div>
    </div>
  </Transition>
  <!-- Beside the bar, not in it: the phone's queue is a sheet over the page and does not teleport. -->
  <PlayListDrawer :anchor="menuRef?.queueButton" />
</template>

<script setup lang="ts">
import PlayListDrawer from "@/components/DataModal/PlayListDrawer.vue";
import { shellAccent } from "@/composables/useContentPanelAccent";
import { musicStore, settingStore } from "@/store";
import type { BigPlayerHost } from "../useBigPlayer";
import BarControls from "./BarControls.vue";
import BarMenu from "./BarMenu.vue";
import BarProgress from "./BarProgress.vue";
import BarTrack from "./BarTrack.vue";
import { useBarPull } from "./useBarPull";

const { bigPlayer } = defineProps<{ bigPlayer: BigPlayerHost }>();

const music = musicStore();
const setting = settingStore();
const menuRef = ref<InstanceType<typeof BarMenu> | null>(null);
const trackRef = ref<InstanceType<typeof BarTrack> | null>(null);
const { listeners } = useBarPull(bigPlayer, (touch) => trackRef.value?.startSwipe(touch));
</script>

<style lang="scss" scoped>
.show-enter-active,
.show-leave-active {
  transform: translateY(0);
  transition: all var(--duration-300) cubic-bezier(0.65, 0.05, 0.36, 1);
}

.show-enter-from,
.show-leave-to {
  transform: translateY(80px);
}

.player {
  --player-page-accent-rgb: var(--content-panel-accent-rgb, var(--app-shell-rgb, 242, 242, 244));
  --player-accent-color: color-mix(
    in srgb,
    var(--main-color) 72%,
    rgb(var(--player-page-accent-rgb)) 28%
  );
  --player-accent-strong: color-mix(
    in srgb,
    var(--main-color) 58%,
    rgb(var(--player-page-accent-rgb)) 42%
  );
  --player-rail-color: color-mix(
    in srgb,
    rgb(var(--player-page-accent-rgb)) 22%,
    var(--border-color) 78%
  );
  // 已缓冲但未播放的一段：介于轨道与已播放之间。
  --player-buffered-color: color-mix(
    in srgb,
    var(--player-accent-color) 38%,
    var(--player-rail-color) 62%
  );
  // 外壳底色保持素色，与 sidebar / QueuePanel 完全一致(var(--app-shell-bg))，不再叠加封面取色，
  // 让 sidebar · 播放栏 · 队列 连成同一块连续的中性外壳。
  --player-surface-bg: var(--app-shell-bg, var(--layout-bg, #fff));
  --player-surface-border: var(--acrylic-border, rgba(0, 0, 0, 0.06));
  --player-time-chip-bg: var(--app-shell-bg, var(--layout-bg, #fff));
  --player-time-chip-border: var(--border-color);
  --player-data-edge-inset: 14px;
  --player-control-edge-inset: 14px;
  --player-slider-edge-inset: 0px;

  height: var(--app-player-bar-height);
  // Content box: the bar's surface runs to the window bottom, its controls stay above the edge.
  padding-bottom: var(--app-shell-edge-bottom);
  position: fixed;
  bottom: 0;
  left: var(--sidebar-width, 240px);
  width: calc(100% - var(--sidebar-width, 240px) - var(--player-right-inset, 0px));
  z-index: 2;
  transition:
    left var(--shell-shift),
    width var(--shell-shift),
    opacity 0.18s ease,
    translate 0.22s ease;

  // Default surface for Web and mobile runtimes.
  background-color: var(
    --player-surface-bg,
    var(--app-shell-bg, var(--layout-bg, #fff))
  ) !important;
  border-top: 1px solid var(--player-surface-border);

  // Mobile: player sits above tab bar, no sidebar
  @media (max-width: 768px) {
    // Sit on top of the tab bar. --app-tab-bar-height already includes
    // --app-safe-area-bottom (the tab bar reserves the home indicator strip inside its
    // own box), so adding the inset again here would offset the mini player by a second
    // copy of it.
    bottom: var(--app-tab-bar-height);
    left: 0;
    width: 100%;
    --n-border-color: transparent !important;
    --n-border-radius: 0 !important;
    touch-action: none;
    isolation: isolate;
    will-change: transform;
    --player-data-edge-inset: 12px;
    --player-control-edge-inset: 12px;
    --player-slider-edge-inset: 0px;
    // The mini bar and the tab bar share one glass surface (.bottom-glass in Shell/BottomGlass.vue),
    // so neither paints its own fill here — that shared layer is what removes the color
    // step and the divider line that used to sit between them.
    background-color: transparent !important;
    border: none !important;
    outline: none !important;
    box-shadow: none;
    overflow: visible !important;

    // The phone's player rises out of it: the bar rides the sheet's edge and fades, both inline
    // (useMiniBar), and what the player has taken over is gone from it in one frame.
    &[data-lifted] {
      z-index: 2102;
      pointer-events: none;
      transition: none;

      :deep([data-mobile-player-artwork]) {
        opacity: 0;
      }
    }

    &[data-lifted~="name"] :deep([data-mobile-player-title]),
    &[data-lifted~="artists"] :deep([data-mobile-player-artists]) {
      opacity: 0;
    }
  }

  .all {
    container: player-bar / inline-size;
    height: 100%;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    align-items: center;
    max-width: 1400px;
    margin: 0 auto;
    position: relative;
    z-index: 1;

    @media (max-width: 620px) {
      display: flex;
      flex-direction: row;
      justify-content: space-between;
    }
  }
}
</style>
