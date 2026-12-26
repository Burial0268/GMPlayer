import { ref, watch } from "vue";
import { musicStore } from "@/store";
import { useLazyModal } from "@/composables/useLazyModal";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { whenIdle } from "@/utils/ui/whenIdle";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import type BigPlayer from "./BigPlayer/index.vue";

const frameOf = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();

/** Where the bar's parts are on screen, for the phone's player to grow out of. */
export const miniFrames = () => ({
  artwork: frameOf("[data-mobile-player-artwork]"),
  background: frameOf("[data-mobile-player-bg]"),
});

/**
 * When the big player is created. Closed, it still costs some 460 elements and a WebGL canvas (~70 MB
 * in WebKit), so the wide layout creates it when the mouse reaches the mini cover, or on the first
 * open: its slow first frame is then over by the click. A phone's is pulled up by the finger and has
 * to be there by the first touch.
 */
export const useBigPlayer = () => {
  const music = musicStore();
  const { isMobile } = useResponsiveLayout();
  const { component, instance, preload, open } = useLazyModal<InstanceType<typeof BigPlayer>>(
    () => import("./BigPlayer/index.vue"),
  );
  const create = () => open(() => {});
  // Only a head start: whatever fails here is asked for again by the open.
  const warm = () => void create().catch(() => {});

  const appIdle = ref(false);
  whenIdle(() => (appIdle.value = true));
  watch([appIdle, isMobile], ([idle, phone]) => {
    if (idle) (phone ? create() : preload()).catch(() => {});
  });
  // Open already at start-up, or brought back by the history.
  watch(
    () => music.showBigPlayer,
    (shown) => {
      if (shown) void create();
    },
    { immediate: true },
  );

  let opening = false;
  const openFromBar = async () => {
    if (music.showBigPlayer || opening) return;
    opening = true;
    try {
      const fresh = !instance.value;
      await create();
      // Its first frame is the heavy one, and the closed player has to be drawn for it to slide in.
      if (fresh) await yieldToBrowser();
      void instance.value?.openMobileFromMini(miniFrames());
    } finally {
      opening = false;
    }
  };

  return { component, instance, create, warm, openFromBar };
};

export type BigPlayerHost = ReturnType<typeof useBigPlayer>;
