import { computed } from "vue";
import { useLayerNavigation } from "@/utils/navigation";

/** Going back from a page opened over the player: it is put back as it was, not opened. */
export const usePlayerResuming = () => {
  const navigation = useLayerNavigation();
  return computed(
    () =>
      navigation.isTransitioning.value &&
      navigation.transition.value.direction === "pop" &&
      navigation.transition.value.from.some((layer) => layer.kind === "player"),
  );
};
