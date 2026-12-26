import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { isMac, isWindows } from "@/utils/app/platform";
import {
  getDesktopEnvironment,
  isMobile,
  isMobileDevice,
  isTauri,
  type DesktopEnvironment,
} from "@/utils/tauri";
import { windowButtonLayout } from "@/utils/tauri/window/buttonLayout";

/** What the system's window changes about the shell: its own title bar, a see-through ground. */
export const useWindowChrome = () => {
  const environment = ref<DesktopEnvironment | null>(null);
  /** The app draws the window's drag region and buttons. */
  const drawsTitleBar = ref(isTauri() && !isMobileDevice());

  const seeThrough = computed(
    () =>
      drawsTitleBar.value &&
      (environment.value?.isMacos || environment.value?.os === "windows" || isWindows || isMac),
  );
  const bodyClasses = computed(() => {
    const desktop = environment.value;
    const nativeLights = desktop?.usesNativeTrafficLights ?? false;
    return {
      "native-window-effect": seeThrough.value,
      "native-traffic-lights": nativeLights,
      // TitleBar's floating controls sit top-left (GNOME's button-layout) instead of top-right.
      "titlebar-left":
        desktop !== null && !nativeLights && windowButtonLayout(desktop).side === "left",
      "hyprland-shell": desktop?.isHyprland ?? false,
      "linux-shell": desktop?.isLinux ?? false,
    };
  });

  const root = document.documentElement.classList;
  watch(
    seeThrough,
    (enabled) => {
      root.toggle("native-window-effect-root", enabled);
      // Gate the native acrylic tint to Windows so macOS vibrancy is untouched.
      root.toggle("windows-native-effect-root", enabled && isWindows);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => root.remove("native-window-effect-root", "windows-native-effect-root"));

  onMounted(async () => {
    if (!isTauri()) return;
    root.add("tauri-app");
    try {
      drawsTitleBar.value = !(await isMobile());
      if (drawsTitleBar.value) environment.value = await getDesktopEnvironment();
    } catch {
      // What the user agent says stands.
    }
  });

  return { drawsTitleBar, seeThrough, bodyClasses };
};
