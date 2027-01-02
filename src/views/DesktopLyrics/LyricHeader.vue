<template>
  <div class="header">
    <!-- Keyed by the lock: the locked controls are new ones that start out of sight, not the
         unlocked ones fading away. -->
    <div v-if="locked" key="locked" class="header-left locked-info">
      <svg v-bind="icon(14)"><path :d="PATHS.locked" /></svg>
      <span class="locked-label">{{ $t("desktopLyrics.locked") }}</span>
    </div>
    <div v-else key="song" class="header-left">
      <span class="song-name" :title="title">{{ title || $t("desktopLyrics.noLyrics") }}</span>
    </div>

    <div :key="locked ? 'locked-center' : 'center'" class="header-center">
      <button
        v-for="{ id, label, size } in transport"
        :key="id"
        :class="['ctrl-btn', { resting: restingOn === id }]"
        :data-hit="locked ? id : undefined"
        type="button"
        :title="$t(label)"
        :aria-label="$t(label)"
        @pointerdown.stop
        @click="$emit('action', id)"
      >
        <svg v-bind="icon(size)">
          <path :d="PATHS[id === 'play' && isPlaying ? 'pause' : id]" />
        </svg>
      </button>
    </div>

    <div v-if="locked" key="locked-right" class="header-right">
      <button
        :class="['ctrl-btn', 'unlock-btn', { resting: restingOn === 'unlock' }]"
        data-hit="unlock"
        type="button"
        @pointerdown.stop
        @click="$emit('action', 'unlock')"
      >
        <svg v-bind="icon(14)"><path :d="PATHS.unlock" /></svg>
        {{ $t("desktopLyrics.unlock") }}
      </button>
    </div>
    <div v-else key="right" class="header-right">
      <button
        v-for="{ id, label, sign } in TOOLS"
        :key="id"
        :class="['ctrl-btn', { 'font-btn': sign }]"
        type="button"
        :title="$t(label)"
        @pointerdown.stop
        @click="$emit('action', id)"
      >
        <template v-if="sign"
          >A<span class="font-sign">{{ sign }}</span></template
        >
        <svg v-else v-bind="icon(16)"><path :d="PATHS[id]" /></svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";

export type HeaderAction =
  | "prev"
  | "play"
  | "next"
  | "smaller"
  | "larger"
  | "lock"
  | "close"
  | "unlock";

const props = defineProps<{
  locked: boolean;
  title: string;
  isPlaying: boolean;
  /** The locked button the cursor rests on. */
  restingOn: string | null;
}>();
defineEmits<{ action: [id: HeaderAction] }>();

const PADLOCK =
  "M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z";
const PATHS: Record<string, string> = {
  prev: "M6 6h2v12H6zm3.5 6l8.5 6V6z",
  play: "M8 5v14l11-7z",
  pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  next: "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z",
  lock: PADLOCK,
  locked: PADLOCK,
  unlock:
    "M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm0 12H6V10h12v10z",
  close:
    "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
};
const icon = (size: number) => ({
  viewBox: "0 0 24 24",
  width: size,
  height: size,
  fill: "currentColor",
});

const transport = computed<{ id: HeaderAction; label: string; size: number }[]>(() =>
  props.locked
    ? [
        { id: "prev", label: "player.controls.previous", size: 18 },
        {
          id: "play",
          label: props.isPlaying ? "player.controls.pause" : "player.controls.play",
          size: 22,
        },
        { id: "next", label: "player.controls.next", size: 18 },
      ]
    : [
        { id: "prev", label: "desktopLyrics.prev", size: 18 },
        { id: "play", label: "desktopLyrics.playPause", size: 22 },
        { id: "next", label: "desktopLyrics.next", size: 18 },
      ],
);
const TOOLS: { id: HeaderAction; label: string; sign?: string }[] = [
  { id: "smaller", label: "desktopLyrics.smaller", sign: "-" },
  { id: "larger", label: "desktopLyrics.larger", sign: "+" },
  { id: "lock", label: "desktopLyrics.lock" },
  { id: "close", label: "desktopLyrics.close" },
];
</script>

<style lang="scss" scoped>
// The window's state (`.hovered`, `.locked`, …) is on its root, `.desktop-lyric`.
.header {
  position: relative;
  z-index: 10;
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 12px;
  align-items: center;
  min-height: 36px;
  margin-bottom: 12px;
  border-radius: 12px;
  pointer-events: none;
  transition: background-color var(--duration-300) ease;
}

.header-left,
.header-center,
.header-right {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
}

.header-center {
  justify-content: center;
}

.header-right {
  justify-content: flex-end;
}

.song-name {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 8px;
  overflow: hidden;
  font-family:
    "HarmonyOS Sans SC",
    "Segoe UI",
    system-ui,
    -apple-system,
    sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 36px;
  color: rgba(255, 255, 255, 0.85);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0;
  transition: opacity var(--duration-300) ease;
}

.ctrl-btn {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  padding: 6px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-family: inherit;
  color: rgba(255, 255, 255, 0.9);
  cursor: pointer;
  opacity: 0;
  pointer-events: auto;
  transition:
    opacity var(--duration-300) ease,
    background-color var(--duration-300) ease,
    transform var(--duration-300) ease;

  &:active {
    transform: scale(0.96);
  }
}

.font-btn {
  font-size: 12px;
  font-weight: 700;
}

.font-sign {
  margin-left: 1px;
  font-size: 10px;
}

.unlock-btn {
  gap: 4px;
  padding: 6px 10px;
  border-radius: 12px;
  background-color: rgba(255, 255, 255, 0.12);
  font-size: 12px;
  font-weight: 600;
}

// Fills while the cursor rests on a locked button and is full when the button takes the mouse.
.ctrl-btn.resting {
  background-color: rgba(255, 255, 255, 0.3);
  transition:
    opacity var(--duration-300) ease,
    background-color var(--arm-delay) linear,
    transform var(--duration-300) ease;
}

.locked-info {
  opacity: 0;
  transition: opacity var(--duration-300) ease;
}

.locked-label {
  font-size: 12px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.7);
}

.desktop-lyric:not(.locked) {
  // Locked, Rust's answer lights a button, not `:hover`, which click-through can leave stuck.
  .ctrl-btn:hover {
    background-color: rgba(255, 255, 255, 0.3);
  }

  &.hovered {
    .song-name,
    .ctrl-btn {
      opacity: 1;
    }
  }
}

.desktop-lyric.locked {
  .header {
    padding: 0 6px;
  }

  .ctrl-btn {
    pointer-events: none;
  }

  // The one spot that takes the mouse has to be in sight over anything, or a click there is
  // just lost: until the header shows, the button carries the header's backing.
  &.mouse-by-region:not(.temp-unlocked) .unlock-btn {
    opacity: 0.5;
    background-color: rgba(0, 0, 0, 0.6);
    pointer-events: auto;
  }

  &.hovered,
  &.temp-unlocked {
    // The window stays clear; only the controls get the unlocked window's backing.
    .header {
      pointer-events: auto;
      background-color: rgba(0, 0, 0, 0.6);
    }

    .ctrl-btn,
    .locked-info {
      opacity: 1;
    }

    .ctrl-btn {
      pointer-events: auto;
    }

    // After a click went through, the buttons step back until the cursor leaves the strip.
    &.passed-through .ctrl-btn {
      opacity: 0.4;
    }
  }
}
</style>
