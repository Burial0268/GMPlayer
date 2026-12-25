<template>
  <div class="icon-menu">
    <!-- Apple Music's translation button: the lyrics pane's top-right corner. -->
    <div class="menu-right">
      <LyricLayersButton v-if="showLyricLayers" class="icon" />
    </div>
  </div>
</template>

<script setup lang="ts">
import LyricLayersButton from "../LyricLayersButton.vue";

defineProps<{
  /** The lyrics are on screen; the button itself hides when they carry no extra layer. */
  showLyricLayers: boolean;
}>();
</script>

<style lang="scss" scoped>
.icon-menu {
  position: absolute;
  inset: 0 0 auto 0;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  z-index: 5;
  pointer-events: none;

  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  @media (max-width: 768px) {
    display: none;
  }

  // Matches DesktopToggleControls' bottom inset (--bplayer-rail-y) and right rail so top and
  // bottom buttons sit symmetrically on both web and desktop builds.
  .menu-right {
    position: absolute;
    top: calc(var(--app-safe-area-top, 0px) + var(--bplayer-rail-y));
    right: var(--bplayer-rail-right);
    z-index: 1;
    display: flex;
    align-items: center;
    pointer-events: auto;
  }

  // The translation button is a toggle like DesktopToggleControls': its icon size and opacities,
  // and no hover box behind the tile. At 0.3 the lit tile reads as a grey square on dark covers.
  // `:deep`: the button renders inside ActionMenu, out of reach of the scoped attribute.
  .menu-right :deep(.icon) {
    width: var(--bplayer-rail-button);
    height: var(--bplayer-rail-button);
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0.45;
    border-radius: var(--radius-md);
    transition:
      opacity var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1),
      transform var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
    cursor: pointer;
    will-change: transform, opacity;

    @media (hover: hover) {
      &:hover {
        background-color: transparent;
        transform: scale(1.05);
        opacity: 0.92;
      }
    }

    &:active {
      transform: scale(0.96);
    }
  }

  .menu-right :deep(.icon.is-on) {
    opacity: 0.92;
  }

  .menu-right :deep(.icon svg) {
    width: 2.45rem;
    height: 2.45rem;

    @media screen and (max-width: 1600px), (max-height: 1000px) {
      width: 2.25rem;
      height: 2.25rem;
    }
  }
}
</style>

<style lang="scss">
// The window controls take a 32 px strip along the top; keep the button clear of that strip
// when the window is too short for --bplayer-rail-y alone to clear it. Unscoped: class is on <html>.
html.has-floating-titlebar .icon-menu .menu-right {
  top: max(calc(var(--app-safe-area-top, 0px) + var(--bplayer-rail-y)), 38px);
}
</style>
