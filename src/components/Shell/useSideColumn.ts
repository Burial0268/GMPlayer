import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { useRecentChange } from "@/composables/useRecentChange";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { musicStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { glideCards } from "@/utils/ui/glide";
import { SIDE_COLUMN_MEDIA_QUERY } from "@/utils/ui/playlistLayout";

const LEAVE_MS = 300;

/**
 * The column beside the page, in a window wide enough for it: the queue's or the lyrics', which take
 * each other's place. In a narrower one the lyrics lie over the page.
 */
export const useSideColumn = (page: Ref<HTMLElement | null>, hasPlayBar: Ref<boolean>) => {
  const music = musicStore();
  const navigation = useLayerNavigation();
  const { isMobile } = useResponsiveLayout();
  const fits = useMediaQuery(SIDE_COLUMN_MEDIA_QUERY);
  const queueOpen = computed(() => fits.value && music.showPlayList);
  // Only the bar can close them.
  const lyricsOpen = computed(
    () => !isMobile.value && hasPlayBar.value && navigation.lyricPreviewVisible.value,
  );
  const open = computed(() => queueOpen.value || (fits.value && lyricsOpen.value));

  const root = document.documentElement.classList;
  watch(
    () => open.value || lyricsOpen.value,
    (shown) => void root.toggle("side-column-open", shown),
    { immediate: true },
  );
  onBeforeUnmount(() => root.remove("side-column-open"));

  const moving = useRecentChange(open, LEAVE_MS);
  /** The page changed width in one step under its gliding cards, instead of easing to it. */
  const glides = ref(false);
  watch(open, () => {
    // Before the render that moves the cards.
    glides.value = !!page.value && glideCards(page.value);
  });
  const stageClasses = computed(() => ({
    "column-open": open.value,
    "column-leaving": moving.value && !open.value,
    "queue-open": queueOpen.value,
    glided: glides.value,
  }));

  return { fits, open, queueOpen, lyricsOpen, stageClasses };
};
