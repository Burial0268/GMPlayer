<template>
  <Teleport to="body">
    <div
      data-navigation-layer="player"
      role="dialog"
      :aria-modal="music.showBigPlayer || undefined"
      :aria-label="$t('navigation.player')"
      :inert="!layered && (isMobile || settled)"
      :class="[
        'bplayer',
        `bplayer-${setting.backgroundImageShow}`,
        isMobile ? 'mobile-player' : 'desktop-player',
        {
          opened: !isMobile && music.showBigPlayer,
          'desktop-parked': parked,
          'navigation-suspended': suspended,
          'navigation-resuming': resuming,
        },
      ]"
      :style="{
        '--cover-bg': songPicGradient,
        '--main-cover-color': `rgb(${setting.immersivePlayer ? songPicColor : '255,255,255'})`,
        '--main-cover-mix-color': setting.immersivePlayer
          ? `color-mix(in srgb, rgb(${songPicColor}) 72%, rgb(239, 239, 239) 28%)`
          : 'rgb(239, 239, 239)',
      }"
      @mousedown="dragWindow"
      @transitionend.self="onTransitionEnd"
    >
      <MobilePlayer v-if="isMobile" ref="phone" :coverImageUrl="coverImageUrl" />
      <DesktopPlayer v-else ref="desktop" :coverImageUrl="coverImageUrl" :parked="parked" />
      <LyricShare :captureStill="captureStill" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { usePwaThemeColor } from "@/composables/usePwaThemeColor";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { musicStore, settingStore, siteStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { useLayerNavigation } from "@/utils/navigation";
import type { DragFollower } from "@/utils/ui/verticalDrag";
import "../icons/icon-animations.css";
import LyricShare from "../LyricShare/index.vue";
import DesktopPlayer from "./desktop/DesktopPlayer.vue";
import { useDesktopSlide } from "./desktop/useDesktopSlide";
import { dragWindow } from "./desktop/windowDrag";
import MobilePlayer from "./mobile/MobilePlayer.vue";
import { miniBarElement } from "./mobile/useMiniBar";
import { usePlayerResuming } from "./playerLayer";

const music = musicStore();
const setting = settingStore();
const navigation = useLayerNavigation();
const { songPicGradient, songPicColor } = storeToRefs(siteStore());
const { isMobile } = useResponsiveLayout();
const { changePwaColor } = usePwaThemeColor();
const { settled, onTransitionEnd } = useDesktopSlide(isMobile);
/** The desktop player is closed, and its slide over. */
const parked = computed(() => !isMobile.value && !music.showBigPlayer && settled.value);

const phone = ref<InstanceType<typeof MobilePlayer> | null>(null);
const desktop = ref<InstanceType<typeof DesktopPlayer> | null>(null);

// Hides a player buried under a page (back returns to it). Not on desktop: a closed desktop
// shell slides off screen and parks, so it is out of sight anyway, and hiding it at once cut the
// slide — opening a page from the player, or closing one reopened above a buried player, showed
// only its text moving with no background. Mobile does not translate the shell away.
const suspended = computed(() => {
  if (!isMobile.value) return false;
  if (!navigation.hasLayer("player") || navigation.playerVisible.value) return false;
  const { direction, from } = navigation.transition.value;
  return !(direction === "pop" && from.at(-1)?.kind === "player");
});
const resuming = usePlayerResuming();
// `inert` restyles every element of the player, so closing leaves it for the end of the slide; the
// pointer already passes through.
const layered = computed(() => navigation.overlays.value.some((layer) => layer.kind === "player"));

// Past the equal-power point of an AutoMix crossfade the incoming song leads: the background
// takes only a URL, so it switches there with its own transition, and when the store catches up
// at the end of the mix the URL is already the one it holds.
const mix = useAutoMixVisual();
// Both renderers blur it: an original can be 2048 px and over, decoded in full on every song change.
// AMLL shrinks it to 32×32, so it shares the 256 px copy the palette is read from.
const coverImageUrl = computed(() => {
  const song = (mix.pastMidpoint.value && mix.incoming.value) || music.getPlaySongData;
  return coverUrl(song?.album?.picUrl, setting.backgroundImageShow === "eplor" ? 256 : 512);
});
const captureStill = async () => (phone.value ?? desktop.value)?.captureStill();

// The desktop player has no lyrics page.
watch(isMobile, (mobile) => {
  if (!mobile) navigation.closeLyrics();
});

onMounted(() => {
  music.bigPlayerMounted = true;
  if (music.showBigPlayer) changePwaColor();
});
onBeforeUnmount(() => (music.bigPlayerMounted = false));

const openDesktop = () => void navigation.openPlayer(miniBarElement());
/** In the wide layout no sheet follows the finger: half the screen or a flick opens the player. */
const pullDesktop = (): DragFollower => {
  let last = { at: performance.now(), distance: 0, speed: 0 };
  return {
    move: (distance) => {
      const at = performance.now();
      last = { at, distance, speed: (distance - last.distance) / Math.max(1, at - last.at) };
    },
    end: () => {
      if (last.speed < -0.42 || -last.distance > window.innerHeight / 2) openDesktop();
    },
    cancel: () => {},
  };
};
defineExpose({
  openFromBar: () => (phone.value ? void phone.value.sheet.openFromBar() : openDesktop()),
  /** What follows a finger that pulls the bar up. */
  pullFromBar: () => phone.value?.sheet.pullUp() ?? pullDesktop(),
});
</script>

<style lang="scss" scoped>
.bplayer {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: var(--z-big-player);
  overflow: hidden;
  color: var(--main-cover-color);
  background-repeat: no-repeat;
  background-position: center;
  display: flex;
  justify-content: center;
  will-change: transform;
  // The right rail: the toggle row and the queue end on it, and the translation button
  // and the lyric offset column centre on its outer button. Top and bottom share one inset.
  --bplayer-rail-right: calc(clamp(24px, 4vw, 64px) + var(--app-shell-edge-right));
  --bplayer-rail-y: clamp(22px, 4vh, 44px);
  --bplayer-rail-top: calc(var(--app-safe-area-top, 0px) + var(--bplayer-rail-y));
  --bplayer-rail-button: 3rem;

  // The window controls take a 32 px strip along the top; keep clear of it when the window is too
  // short for --bplayer-rail-y alone to do so.
  html.has-floating-titlebar & {
    --bplayer-rail-top: max(calc(var(--app-safe-area-top, 0px) + var(--bplayer-rail-y)), 38px);
  }

  @media screen and (max-width: 1600px), (max-height: 1000px) {
    --bplayer-rail-button: 2.8rem;
  }

  // AMLL-style slide-up transition (closed state)
  pointer-events: none;
  transform: translateY(100%);
  // All four corners, though the lower two never reach the screen rounded: WebKit clips a uniform
  // radius with the layer's own cornerRadius, and any other through a window-sized shape mask.
  // Held while it moves and dropped once it covers the window: ramped, it repainted all of it.
  border-radius: 1em;
  transition: transform var(--duration-500) cubic-bezier(0.25, 1, 0.5, 1);

  &.opened {
    pointer-events: auto;
    transform: translateY(0%);
    border-radius: 0;
    transition:
      border-radius 0s 0.4s,
      transform var(--duration-500) cubic-bezier(0.25, 1, 0.5, 1);
  }

  &.desktop-parked {
    content-visibility: hidden;

    // One started in here (a new song without lyrics moves the columns) never gets to its end, and
    // Chromium asked for 60 frames a second waiting for it, until the next open.
    :deep(*) {
      transition: none !important;
      animation-duration: 0s !important;
    }
  }

  // eplor/blur 的 WebGL 画布每帧清屏为透明且 alpha 随低频音量在 0.5~1 间浮动，
  // 页面底色会透过画布混合：灰色会抬亮暗部并把着色器抖动压到 1 LSB 以下，
  // 产生色带条纹；必须保持纯黑（与 AMLL 参考实现一致）。手机布局的底色在 sheet 里。
  &.desktop-player:is(.bplayer-eplor, .bplayer-blur) {
    background-color: #000;
  }

  // On the phone the root only holds the sheet, which moves by itself (MobilePlayer).
  &.mobile-player {
    z-index: var(--z-mobile-player);
    display: block;
    transform: none;
    border-radius: 0;
    transition: none;

    :deep(.lyric-share:not(.lyric-share-leave-active)) {
      pointer-events: auto;
    }
  }

  &.navigation-suspended {
    visibility: hidden;
    pointer-events: none;
  }

  &.navigation-resuming {
    transition: none;
  }
}

// The lyric share layer is a page of the player: everything but the background steps aside for it.
:deep(.share-fade) {
  transition: opacity 0.25s ease-out;
}

:deep(.share-hidden) {
  opacity: 0;
  pointer-events: none;
}
</style>
