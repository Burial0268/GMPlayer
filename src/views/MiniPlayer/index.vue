<template>
  <n-config-provider :theme="setting.getSiteTheme === 'dark' ? darkTheme : null" abstract>
    <div
      :class="['mini-player-shell', { expanded, tinted }]"
      :style="shellStyle"
      @mousedown="startWindowDrag($event, NOT_BY)"
      @contextmenu.prevent
    >
      <!-- Full-bleed player background, matching BigPlayer (no z-index so plus-lighter blends through) -->
      <div :class="['mini-background-visual', { 'is-webgl': isWebglBackground }]">
        <BigPlayerBackground
          :backgroundImageShow="backgroundMode"
          :hasPlayData="Boolean(state.songId || state.coverUrl)"
          :coverImageUrl="coverUrl"
          :staticMode="!pageVisible"
        />
      </div>

      <MiniExpanded
        v-if="expanded"
        :bridge="bridge"
        :artists="artists"
        :cover-url="coverUrl"
        @collapse="toggleExpand"
        @open-main="openMain"
        @close="closeWindow"
      />
      <MiniCompact
        v-else
        :bridge="bridge"
        :artists="artists"
        @expand="toggleExpand"
        @open-main="openMain"
        @close="closeWindow"
      />
    </div>
  </n-config-provider>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { darkTheme } from "naive-ui";
import { useI18n } from "vue-i18n";
import BigPlayerBackground from "@/components/Player/BigPlayer/BigPlayerBackground.vue";
import useSettingDataStore from "@/store/settingData";
import useSiteDataStore from "@/store/siteData";
import { usePlayerBridge } from "@/utils/tauri/player/bridge";
import { CONTROLS, startWindowDrag } from "@/utils/tauri/window/drag";
import MiniCompact from "./MiniCompact.vue";
import MiniExpanded from "./MiniExpanded.vue";
import { useMiniWindow } from "./useMiniWindow";

const NOT_BY = [
  CONTROLS,
  ".mini-cover-frame",
  ".compact-cover",
  ".mini-lyric-player",
  ".mini-no-lyrics",
  ".mini-controls-motion",
  ".mini-header-actions",
  // Tauri's own drag listener has these.
  "[data-tauri-drag-region]",
].join(",");

const { t } = useI18n();
const setting = useSettingDataStore();
const site = useSiteDataStore();
const bridge = usePlayerBridge();
const { state } = bridge;
const { expanded, toggleExpand, openMain, closeWindow } = useMiniWindow();

// Keep html[data-theme] synced with the app theme so teleported glass overlays
// (GlassSheet / ActionMenu used by OutputDeviceButton) inherit the same tokens as main.
watch(
  () => setting.getSiteTheme,
  (siteTheme) => {
    document.documentElement.dataset.theme = siteTheme;
    document.documentElement.style.colorScheme = siteTheme;
  },
  { immediate: true },
);

const backgroundMode = computed(() => setting.backgroundImageShow || "eplor");
const isWebglBackground = computed(
  () => backgroundMode.value === "eplor" || backgroundMode.value === "blur",
);
const tinted = computed(() => Boolean(setting.immersivePlayer));
const accentRgb = computed(() => state.accentColor || site.songPicColor || "239, 239, 239");
const songPicGradient = computed(
  () => site.songPicGradient || `linear-gradient(-45deg, rgb(${accentRgb.value}), #111)`,
);
const coverUrl = computed(() => state.coverUrlLarge || state.coverUrl || "/images/pic/default.png");
// Pause WebGL only when hidden (same as BigPlayer): pausing on `!state.isPlaying` prevents
// `setAlbum()` and compact↔expanded resizes from drawing a frame, leaving the canvas blank.
const pageVisible = ref(document.visibilityState === "visible");
const syncVisible = () => (pageVisible.value = document.visibilityState === "visible");
onMounted(() => document.addEventListener("visibilitychange", syncVisible));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", syncVisible));

const shellStyle = computed(() => ({
  "--cover-bg": songPicGradient.value,
  "--main-cover-color": `rgb(${tinted.value ? accentRgb.value : "255,255,255"})`,
  "--main-cover-mix-color": tinted.value
    ? `color-mix(in srgb, rgb(${accentRgb.value}) 72%, rgb(239, 239, 239) 28%)`
    : "rgb(239, 239, 239)",
}));

const artists = computed(() => {
  const names = state.artistList?.length
    ? state.artistList.map((a) => a.name).join(" / ")
    : state.artist || "";
  // The main window's "过渡" tag: an AutoMix is playing into this song.
  return state.mixing && names ? `${t("player.autoMixTransition")} · ${names}` : names;
});
</script>

<style lang="scss" scoped>
.mini-player-shell {
  --mini-title-opacity: 1;
  --mini-artists-opacity: 0.7;
  --mini-time-opacity: 0.5;

  &.tinted {
    --mini-title-opacity: 0.85;
    --mini-artists-opacity: 0.6;
    --mini-time-opacity: 0.6;
  }

  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
  color: var(--main-cover-color, #fff);
  font-family: var(--font-family-ui);
  user-select: none;
  box-sizing: border-box;
}

// Same rule as BigPlayer/index.vue: pure black behind WebGL canvas avoids grey banding,
// and no z-index here keeps the sibling content's plus-lighter chain intact.
.mini-background-visual {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;

  &.is-webgl {
    background: #000;
  }

  :deep(.big-player-background) {
    z-index: 0;
  }
}
</style>
