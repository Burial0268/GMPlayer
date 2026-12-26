<template>
  <LayoutGroup id="mobile-player-layout">
    <PlayerBar :big-player="bigPlayer" />
    <component :is="BigPlayerComponent" v-if="BigPlayerComponent" ref="bigPlayerRef" />
  </LayoutGroup>
</template>

<script setup lang="ts">
/**
 * The playback master, mounted once in the main window: the bar, the big player, and what ties the
 * store's playing song to the sound.
 */
import { LayoutGroup } from "motion-v";
import { useNativeMediaControls } from "@/composables/useNativeMediaControls";
import { isTauri } from "@/utils/tauri";
import PlayerBar from "./bar/PlayerBar.vue";
import { useLocalTrackEdits } from "./playback/useLocalTrackEdits";
import { usePlayStateSync } from "./playback/usePlayStateSync";
import { useRoomSync } from "./playback/useRoomSync";
import { useSongLoading } from "./playback/useSongLoading";
import { useSongLyrics } from "./playback/useSongLyrics";
import { useWindowBroadcasts } from "./playback/useWindowBroadcasts";
import { useBigPlayer } from "./useBigPlayer";

const bootAdopting = ref(isTauri());
useNativeMediaControls(computed(() => !bootAdopting.value));

const bigPlayer = useBigPlayer();
const { component: BigPlayerComponent, instance: bigPlayerRef } = bigPlayer;

const { loadNow } = useSongLoading(bootAdopting);
usePlayStateSync(bootAdopting, loadNow);
useSongLyrics();
useWindowBroadcasts();
useRoomSync();
useLocalTrackEdits();
</script>
