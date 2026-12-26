import { onBeforeUnmount, onMounted, watch } from "vue";
import { useBackControls } from "@/composables/useBackControls";
import { useLayerFocus } from "@/composables/useLayerFocus";
import { musicStore, siteStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";

/** What the layers on the back stack mean for the rest of the window. */
export function useLayerPresentation() {
  const navigation = useLayerNavigation();
  const music = musicStore();
  const site = siteStore();

  // Compatibility fields are projections. UI actions only write through navigation.
  watch(
    [navigation.playerVisible, navigation.queueVisible, navigation.searchVisible],
    ([player, queue, search]) => {
      music.setBigPlayerState(player);
      music.showPlayList = queue;
      site.searchInputActive = search;
    },
    { immediate: true, flush: "sync" },
  );
  useLayerFocus();
  useBackControls();

  const queueMedia = window.matchMedia("(min-width: 1041px)");
  const queueLayoutChanged = () => navigation.syncQueueLayout(queueMedia.matches);
  onMounted(() => queueMedia.addEventListener("change", queueLayoutChanged));
  onBeforeUnmount(() => queueMedia.removeEventListener("change", queueLayoutChanged));
}
