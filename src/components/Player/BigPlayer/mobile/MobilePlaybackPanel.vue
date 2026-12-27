<!-- Progress, transport, volume and the bottom bar: up on the cover and the queue, on call over the
     lyrics (`useControlsReveal`). -->
<template>
  <div
    ref="panel"
    :class="[
      'mobile-controls-motion',
      { 'controls-hidden': hidden, 'controls-following': following },
    ]"
    :inert="hidden"
    :aria-hidden="hidden"
    @pointerdown.capture="controls.hold"
    @click.capture="controls.hideSoon"
    @focusin="controls.keep"
    @focusout="controls.hideSoon"
  >
    <SongProgress class="mobile-progress" />
    <MobileControls @toComment="openComments" />
    <!-- Apple Music's bottom bar: lyrics and queue are peer toggles over the cover. -->
    <div class="mobile-bottom-bar">
      <button
        type="button"
        :aria-pressed="page === 'lyrics'"
        :disabled="lyricsUnavailable"
        :aria-label="$t('player.controls.lyrics')"
        @click.stop="page === 'lyrics' ? pages.leaveLayer2() : pages.openLyrics()"
      >
        <component :is="page === 'lyrics' ? IconLyricsOn : IconLyricsOff" />
      </button>
      <!-- The output menu drives the native backend; the web player has no device list to offer. -->
      <OutputDeviceButton v-if="nativeOutput" @update:show="controls.menuToggled" />
      <button
        type="button"
        :aria-pressed="page === 'queue'"
        :aria-label="$t('general.name.playlists')"
        @click.stop="page === 'queue' ? pages.leaveLayer2() : pages.openQueue()"
      >
        <component :is="page === 'queue' ? IconPlaylistOn : IconPlaylistOff" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import IconLyricsOff from "../../icons/IconLyricsOff.vue";
import IconLyricsOn from "../../icons/IconLyricsOn.vue";
import IconPlaylistOff from "../../icons/IconPlaylistOff.vue";
import IconPlaylistOn from "../../icons/IconPlaylistOn.vue";
import OutputDeviceButton from "../OutputDeviceButton.vue";
import SongProgress from "../SongProgress.vue";
import MobileControls from "./MobileControls.vue";
import { useMobilePlayer } from "./context";

const { motion, switching, pages, controls, openComments } = useMobilePlayer();
const { page, lyricsUnavailable } = pages;
const { panel, hidden } = controls;
const nativeOutput = isTauri();

// Pulling the lyrics down toward the cover while the controls are away brings them back in step. The
// page changes on the way, and with it `hidden`: what counts is how they were over the lyrics.
const away = ref(false);
watch(
  [hidden, page, switching],
  () => {
    if (page.value === "lyrics") away.value = hidden.value;
    else if (!switching.value) away.value = false;
  },
  { flush: "sync" },
);
const following = computed(() => away.value && switching.value);
motion.track(
  () => [panel.value],
  ({ compact }) =>
    following.value
      ? { opacity: 1 - compact, transform: `translate3d(0, ${compact * 12}px, 0)` }
      : {},
);
</script>

<style lang="scss" scoped>
.mobile-controls-motion {
  will-change: transform, opacity;
  pointer-events: none;
  transition:
    opacity var(--duration-500) var(--ease-out),
    transform var(--duration-500) var(--ease-out);

  .mobile-pages.interactive &:not(.controls-hidden) {
    pointer-events: auto;
  }

  // Hidden controls sit a little low and rise into place, so they read as arriving.
  &.controls-hidden {
    opacity: 0;
    transform: translate3d(0, 12px, 0);
  }

  &.controls-following {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    &.controls-hidden {
      transform: none;
    }
  }
}

// The three gaps grow with the screen like Apple Music's: on a 402x874pt iPhone the bar, transport,
// volume and bottom bar sit 90/90/53pt apart. The px floors keep short screens as they were;
// landscape sets its own.
.mobile-progress {
  --progress-gap: 8px;
  --progress-font: max(1.2vh, 0.7rem);
  --progress-opacity: var(--mobile-time-opacity);
  margin-bottom: max(calc(16 * var(--mobile-px)), 2.45vh);
}

// Same five columns as the transport row (MobileControls): lyrics, output and queue sit under
// its first, middle and last buttons. Adjacent columns crowded the three together.
.mobile-bottom-bar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  justify-items: center;
  margin-top: max(calc(12 * var(--mobile-px)), 2.2vh);

  > :first-child {
    grid-column: 1;
  }

  > :last-child {
    grid-column: 5;
  }

  :deep(.output-device-button) {
    grid-column: 3;
  }

  // The output button renders inside n-popselect, out of reach of the scoped attribute.
  button,
  :deep(.output-device-button) {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(44 * var(--mobile-px));
    height: calc(44 * var(--mobile-px));
    padding: 0;
    border: none;
    background: transparent;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.6;
    cursor: pointer;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    &[aria-pressed="true"] {
      opacity: 1;
    }

    &:disabled {
      opacity: 0.25;
      cursor: default;
    }

    &:active:not(:disabled) {
      transform: scale(0.92);
    }
  }

  // Flat, not nested in the list above: a `:deep()` nested inside `:deep()` compiles to an
  // invalid selector, which would drop the whole rule.
  button :deep(svg),
  :deep(.output-device-button svg) {
    width: calc(34 * var(--mobile-px));
    height: calc(34 * var(--mobile-px));
  }
}

@media (orientation: landscape) {
  .mobile-progress {
    margin-bottom: 8px;
  }

  .mobile-bottom-bar {
    margin-top: 0;
  }
}
</style>
