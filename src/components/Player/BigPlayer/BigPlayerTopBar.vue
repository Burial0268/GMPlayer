<template>
  <div class="icon-menu">
    <div class="menu-left">
      <div v-if="showLyricSetting" class="icon">
        <n-icon
          v-button
          :aria-label="$t('nav.avatar.setting')"
          class="setting"
          size="30"
          :component="SettingsRound"
          @click="$emit('openSettings')"
        />
      </div>
    </div>
    <!-- Apple Music's translation button: the lyrics pane's top-right corner. -->
    <div class="menu-right">
      <LyricLayersButton v-if="showLyricLayers" class="icon" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import { SettingsRound } from "@vicons/material";
import LyricLayersButton from "./LyricLayersButton.vue";

defineProps<{
  showLyricSetting: boolean;
  /** The lyrics are on screen; the button itself hides when they carry no extra layer. */
  showLyricLayers: boolean;
}>();

defineEmits<{
  openSettings: [];
}>();
</script>

<style lang="scss" scoped>
.icon-menu {
  padding: 20px;
  // On Tauri mobile (tablet ≥ 768px), push icons below the status-bar / notch.
  // --app-safe-area-top is env(safe-area-inset-top) on Tauri mobile, 0px everywhere else.
  padding-top: calc(var(--app-safe-area-top, 0px) + 20px);
  width: 100%;
  height: calc(80px + var(--app-safe-area-top, 0px));
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  align-items: center;
  justify-content: space-between;
  z-index: 5;
  box-sizing: border-box;
  pointer-events: none;

  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  @media (max-width: 768px) {
    display: none;
  }

  .menu-left,
  .menu-right {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    pointer-events: auto;
  }

  // `:deep`: the translation button renders inside ActionMenu, out of reach of the scoped attribute.
  .menu-left .icon,
  .menu-right :deep(.icon) {
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 40px;
    opacity: 0.3;
    border-radius: var(--radius-md);
    transition: all var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
    cursor: pointer;
    // background-color 走重绘，合成器接不了。
    will-change: transform, opacity;

    @media (hover: hover) {
      &:hover {
        background-color: #ffffff20;
        transform: scale(1.05);
        opacity: 1;
      }
    }

    &:active {
      transform: scale(1);
    }

    .setting {
      @media (max-width: 768px) {
        display: none;
      }
    }
  }

  // On the right rail, above the offset column and the toggle row. With no `top` it keeps the
  // flex row's centre, level with the settings icon.
  .menu-right {
    position: absolute;
    right: var(--bplayer-rail-right);
  }

  // The translation button is a toggle like DesktopToggleControls': its icon size and opacities,
  // and no hover box behind the tile. At 0.3 the lit tile reads as a grey square on dark covers.
  .menu-right :deep(.icon) {
    width: var(--bplayer-rail-button);
    height: var(--bplayer-rail-button);
    opacity: 0.45;

    @media (hover: hover) {
      &:hover {
        background-color: transparent;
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

  .menu-left {
    .icon + .icon {
      margin-left: 8px;
    }
  }
}
</style>

<style lang="scss">
// The window controls take a 32 px strip along the top, in the right corner or, under GNOME's
// button-layout, the left one, and while they auto-hide the whole strip catches the pointer to
// reveal them. The icons on both sides move below it. Unscoped, the class is on <html>.
html.has-floating-titlebar .icon-menu {
  top: 20px;
}
</style>
