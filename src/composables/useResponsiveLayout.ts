import { ref, onMounted, onBeforeUnmount } from "vue";
import { MOBILE_SHELL_MAX_WIDTH } from "@/utils/ui/breakpoints";

export function useResponsiveLayout(breakpoint = MOBILE_SHELL_MAX_WIDTH) {
  const isMobile = ref(window.innerWidth <= breakpoint);

  const update = () => {
    isMobile.value = window.innerWidth <= breakpoint;
  };

  onMounted(() => {
    update();
    window.addEventListener("resize", update);
  });

  onBeforeUnmount(() => {
    window.removeEventListener("resize", update);
  });

  return { isMobile, updateDeviceStatus: update };
}
