import { useLazyModal } from "@/composables/useLazyModal";

// A room can outlive both the last song and the player menu that opened it.
export const listenTogetherPanel = useLazyModal<{ open: () => void }>(
  () => import("./ListenTogetherModal.vue"),
);

export const openListenTogether = () => listenTogetherPanel.open((panel) => panel.open());
