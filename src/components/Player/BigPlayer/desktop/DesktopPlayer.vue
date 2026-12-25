<!-- The big player above the phone width: the background, one of three layouts, and the toggles. -->
<template>
  <BigPlayerBackground
    ref="background"
    :backgroundImageShow="setting.backgroundImageShow"
    :hasPlayData="!!music.getPlaySongData"
    :coverImageUrl="coverImageUrl"
    :staticMode="!music.showBigPlayer"
  />

  <DesktopTopBar :class="fade" :showLyricLayers="hasLyrics && lyricsVisible" />

  <DesktopPlayerLayout
    ref="layoutRef"
    :class="fade"
    :hasLyrics="hasLyrics"
    :lyricsVisible="lyricsVisible"
    :queueOpen="queueOpen"
    :commentsOpen="commentsOpen"
    @openComments="openComments"
    @closeComments="commentsOpen = false"
    @openSettings="openLyricSetting((modal) => modal.openLyricSetting())"
  />

  <DesktopToggleControls
    :class="fade"
    :lyricsVisible="lyricsVisible && hasLyrics"
    :queueOpen="queueOpen"
    :hasLyrics="hasLyrics"
    @toggleLyrics="toggleLyrics"
    @toggleQueue="toggleQueue"
  />

  <Spectrum v-if="setting.musicFrequency && !shareOpen" :height="60" :show="music.showBigPlayer" />

  <!-- 首次点开设置才拉取：它经 SettingsWorkspace 拖进整个 n-color-picker 分包，
       而它只是个模态框，不参与大播放器的开合动画。 -->
  <component :is="LyricSetting" v-if="LyricSetting" ref="lyricSettingRef" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { useLazyModal } from "@/composables/useLazyModal";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore, settingStore } from "@/store";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import { useLayerNavigation } from "@/utils/navigation";
import Spectrum from "../../Spectrum.vue";
import BigPlayerBackground from "../BigPlayerBackground.vue";
import { usePlayerResuming } from "../playerLayer";
import DesktopPlayerLayout from "./DesktopPlayerLayout.vue";
import DesktopToggleControls from "./DesktopToggleControls.vue";
import DesktopTopBar from "./DesktopTopBar.vue";
import { usePlayerEnter } from "./usePlayerEnter";

defineProps<{ coverImageUrl: string }>();

const music = musicStore();
const setting = settingStore();
const navigation = useLayerNavigation();
const resuming = usePlayerResuming();

const background = useTemplateRef<InstanceType<typeof BigPlayerBackground>>("background");
const layoutRef = ref<InstanceType<typeof DesktopPlayerLayout> | null>(null);

const shareOpen = navigation.playerShareVisible;
const fade = computed(() => ["share-fade", { "share-hidden": shareOpen.value }]);
const hasLyrics = computed(() => hasRealLyrics(music.getPlaySongLyric));
const queueOpen = navigation.playerQueueVisible;
const lyricsVisible = ref(true);
const commentsOpen = ref(false);

const enter = usePlayerEnter(() => layoutRef.value?.columns() ?? {});
useMotionInterruption(enter.stop);
onBeforeUnmount(enter.stop);

const openComments = () => {
  if (!music.getPlaySongData?.id) return;
  if (navigation.current.value?.kind === "queue") navigation.closeQueue();
  // Still running, it would hold the artwork over its own way out.
  enter.stopLeft();
  commentsOpen.value = true;
  if (hasLyrics.value) lyricsVisible.value = true;
};

const toggleQueue = () => {
  if (queueOpen.value) return void navigation.closeQueue();
  navigation.openQueue();
  commentsOpen.value = false;
};

const toggleLyrics = () => {
  enter.stopRight();
  lyricsVisible.value = !lyricsVisible.value;
};

const {
  component: LyricSetting,
  instance: lyricSettingRef,
  open: openLyricSetting,
} = useLazyModal<{ openLyricSetting: () => void }>(
  () => import("@/components/DataModal/LyricSetting.vue"),
);

watch(
  () => music.showBigPlayer,
  (open) => {
    // Buried under a page the comments stay as they are while the player slides away.
    if (open || !navigation.hasLayer("player")) commentsOpen.value = false;
    // At once rather than a frame later, or the contents paint one frame in place first.
    if (open && !resuming.value) enter.play();
  },
);

defineExpose({ captureStill: () => background.value?.captureStill() });
</script>
