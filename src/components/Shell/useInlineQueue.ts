import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { useRecentChange } from "@/composables/useRecentChange";
import { musicStore } from "@/store";
import { glideCards } from "@/utils/ui/glide";
import { INLINE_QUEUE_MEDIA_QUERY } from "@/utils/ui/playlistLayout";

const LEAVE_MS = 300;

/** The queue as a column beside the page, in a window wide enough for it. */
export const useInlineQueue = (page: Ref<HTMLElement | null>) => {
  const music = musicStore();
  const fits = useMediaQuery(INLINE_QUEUE_MEDIA_QUERY);
  const open = computed(() => fits.value && music.showPlayList);

  const root = document.documentElement.classList;
  watch(open, (shown) => void root.toggle("inline-queue-open", shown), { immediate: true });
  onBeforeUnmount(() => root.remove("inline-queue-open"));

  const moving = useRecentChange(open, LEAVE_MS);
  /** The page changed width in one step under its gliding cards, instead of easing to it. */
  const glides = ref(false);
  watch(open, () => {
    // Before the render that moves the cards.
    glides.value = !!page.value && glideCards(page.value);
  });
  const stageClasses = computed(() => ({
    "queue-open": open.value,
    "queue-leaving": moving.value && !open.value,
    glided: glides.value,
  }));

  return { fits, open, stageClasses };
};
