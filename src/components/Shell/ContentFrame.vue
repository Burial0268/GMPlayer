<template>
  <!-- The accent's gradient takes the shell's tokens, not the ones the frame sets for itself. -->
  <div class="content-panel-accent" :style="shellAccent">
    <div class="content-panel-frame" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { shellAccent } from "@/composables/useContentPanelAccent";
</script>

<!-- The page's panel: its ground and border, behind the content that scrolls inside it. -->
<style lang="scss" scoped>
.content-panel-accent {
  display: contents;
}

.content-panel-frame {
  position: absolute;
  // The border is painted inward. Move the outer edge up by 1px so its inner
  // edge aligns with the content clip instead of leaving content above the frame.
  top: calc(var(--content-stage-padding-top) - 1px);
  right: var(--content-stage-padding-right);
  bottom: calc(var(--layout-content-bottom) + var(--content-stage-padding-y));
  left: var(--content-stage-padding-x);
  z-index: 0;
  pointer-events: none;
  border: 1px solid
    color-mix(
      in srgb,
      rgb(var(--content-panel-accent-rgb, 128, 128, 128))
        var(--content-panel-border-accent-strength, 18%),
      var(--content-panel-border-base, rgba(0, 0, 0, 0.12))
    );
  border-radius: var(--radius-panel);
  background:
    var(--content-panel-stage-gradient, linear-gradient(transparent, transparent)),
    var(--content-panel-bg, var(--app-shell-bg, #fff));
  box-shadow: var(
    --content-panel-shadow,
    inset 0 1px 0 rgba(255, 255, 255, 0.32),
    inset 1px 0 0 rgba(255, 255, 255, 0.18)
  );
  transition:
    right var(--shell-shift),
    bottom var(--duration-300) var(--ease-in-out),
    border-color var(--duration-200) var(--ease-out),
    border-radius var(--duration-300) var(--ease-in-out),
    background-color var(--duration-200) var(--ease-out),
    box-shadow var(--duration-200) var(--ease-out);

  &::before,
  &::after {
    content: "";
    position: absolute;
    top: 18px;
    bottom: var(--radius-panel);
    width: 18px;
    pointer-events: none;
    transition: opacity var(--duration-200) var(--ease-out);
  }

  &::before {
    left: -18px;
    background: linear-gradient(to right, transparent, var(--content-panel-edge-shadow));
  }

  &::after {
    right: -18px;
    opacity: 0;
    background: linear-gradient(to left, transparent, var(--content-panel-edge-shadow));
  }

  .app-layout.column-open & {
    right: calc(var(--content-stage-padding-right) + var(--side-column-width));
    border-radius: var(--radius-panel);
  }

  .app-layout.viewport-resizing & {
    transition: none;
  }

  @media (max-width: 768px) {
    display: none;
  }
}

:global(html[data-theme="light"].native-window-effect-root) .content-panel-frame {
  --content-panel-bg: rgba(248, 248, 250, 0.46);
  --content-panel-gradient-overlay: rgba(255, 255, 255, 0.28);
}

:global(html[data-theme="dark"].native-window-effect-root) .content-panel-frame {
  --content-panel-bg: rgba(24, 24, 28, 0.52);
  --content-panel-gradient-overlay: rgba(24, 24, 28, 0.34);
}
</style>
