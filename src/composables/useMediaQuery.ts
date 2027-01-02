import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

/** Whether a media query matches; false until the component is mounted. */
export const useMediaQuery = (query: string): Ref<boolean> => {
  const matches = ref(false);
  const list = window.matchMedia(query);
  const update = () => {
    matches.value = list.matches;
  };
  onMounted(() => {
    update();
    list.addEventListener("change", update);
  });
  onBeforeUnmount(() => list.removeEventListener("change", update));
  return matches;
};
