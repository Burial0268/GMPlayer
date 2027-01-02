<!--
  The big player at phone width: a sheet that rises out of the mini bar (`usePlayerSheet`), carrying
  the artwork and the song's name with it (`useSharedElements`).
-->
<template>
  <div ref="scrim" class="mobile-scrim"></div>
  <div ref="shell" :class="['mobile-player-shell', { settled: sheet.settledOpen.value }]">
    <div ref="backdrop" class="mobile-background-visual">
      <!-- Still while the sheet moves: it is the largest thing the GPU draws. -->
      <BigPlayerBackground
        ref="background"
        :backgroundImageShow="setting.backgroundImageShow"
        :coverImageUrl="coverImageUrl"
        :staticMode="!music.showBigPlayer || travelling"
      />
    </div>

    <MobilePlayerLayout :class="['share-fade', { 'share-hidden': shareOpen }]" />

    <Spectrum
      v-if="setting.musicFrequency && pages.page.value !== 'queue' && !shareOpen && !travelling"
      :height="60"
      :show="music.showBigPlayer"
    />
  </div>
  <MobilePlayerMenu v-model:show="menuOpen" @openPage="openPage" />
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import type { RouteLocationRaw } from "vue-router";
import { musicStore, settingStore } from "@/store";
import { useLayerNavigation, type OpenPageOptions } from "@/utils/navigation";
import Spectrum from "../../Spectrum.vue";
import BigPlayerBackground from "../BigPlayerBackground.vue";
import MobilePlayerLayout from "./MobilePlayerLayout.vue";
import MobilePlayerMenu from "./MobilePlayerMenu.vue";
import { provideMobilePlayer } from "./context";
import { usePlayerMotion } from "./playerMotion";
import { useControlsReveal } from "./useControlsReveal";
import { useMiniBar } from "./useMiniBar";
import { useMobilePages } from "./useMobilePages";
import { usePlayerSheet } from "./usePlayerSheet";
import { useSharedElements } from "./useSharedElements";

defineProps<{ coverImageUrl: string }>();

const music = musicStore();
const setting = settingStore();
const navigation = useLayerNavigation();
const background = useTemplateRef<InstanceType<typeof BigPlayerBackground>>("background");
const shareOpen = navigation.playerShareVisible;

const travelling = ref(false);
const switching = ref(false);
const visible = computed(() => music.showBigPlayer || travelling.value);
const motion = usePlayerMotion();
const bar = useMiniBar(motion);
const pages = useMobilePages(motion, visible, switching);
const shared = useSharedElements(motion, travelling, switching, bar);
const sheet = usePlayerSheet(motion, travelling, pages, shared, bar);
const { shell, scrim, background: backdrop } = sheet.elements;
const controls = useControlsReveal(pages.page);

const menuOpen = ref(false);
// The menu belongs to this player session: it must not reopen over the next one.
watch(
  () => music.showBigPlayer,
  (open) => {
    if (!open) menuOpen.value = false;
  },
);

const openPage = async (to: RouteLocationRaw, options?: OpenPageOptions) => {
  if (await sheet.retract()) navigation.openPage(to, options);
};
const openComments = () => {
  // A local file has no comment thread, and `/comment?id=-N` would ask Netease for one anyway. The
  // button is hidden for local tracks; this is for the paths that reach here directly.
  if (music.getPlaySongData?.local?.uri) return;
  // Read before the player retracts: the track can change meanwhile.
  void openPage({ path: "/comment", query: { id: music.getPlaySongData?.id ?? null } });
};

provideMobilePlayer({
  visible,
  travelling,
  switching,
  motion,
  pages,
  sheet,
  shared,
  controls,
  openMenu: () => (menuOpen.value = true),
  openComments,
});

defineExpose({ sheet, captureStill: () => background.value?.captureStill() });
</script>

<style lang="scss" scoped>
.mobile-scrim {
  position: absolute;
  inset: 0;
  background: #000;
  opacity: 0;
  pointer-events: none;
}

// The sheet: background and content move as one layer, like the queue drawer's panel.
.mobile-player-shell {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: grid;
  grid-template-rows: [thumb] calc(var(--app-safe-area-top, 0px) + 30px) [main-view] 1fr;
  grid-template-columns: 1fr;
  transform-origin: bottom center;
  will-change: transform, opacity;
  isolation: isolate;

  // Backstop for the open sheet (e.g. the handle row beside .mobile-thumb), so taps cannot fall
  // through to the page behind it.
  &.settled {
    pointer-events: auto;
  }
}

// 不设 z-index：靠 DOM 顺序垫在 .mobile-pages 之下。若在此抬 z-index，.mobile-pages 就得跟着抬，
// 从而变成 stacking context、隔断歌词层的 plus-lighter 与背景画布的混合。
.mobile-background-visual {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: rgb(0 0 0);
  pointer-events: none;
  // 这一层裹着背景画布，保持单独的合成层。
  will-change: opacity;

  :deep(.big-player-background) {
    z-index: 0;
    will-change: transform, opacity;
  }
}
</style>
