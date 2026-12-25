import { nextTick } from "vue";
import { cancelLayerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { setRootVariables, shellColors, type SiteTheme } from "./shellColors";

/** Where the circle opens: at the button that asked for it (Nav), or in the middle. */
function circleOrigin(root: HTMLElement) {
  const { innerWidth: width, innerHeight: height } = window;
  const left = (name: string) => Number.parseFloat(root.style.getPropertyValue(name));
  const custom = root.dataset.themeTransitionOrigin === "custom";
  const x = custom ? left("--theme-transition-x") : NaN;
  const y = custom ? left("--theme-transition-y") : NaN;
  return {
    x: Number.isFinite(x) ? x : width / 2,
    y: Number.isFinite(y) ? y : height / 2,
  };
}

function reveal(root: HTMLElement, apply: () => void, target: SiteTheme, syncWindow: () => void) {
  const { x, y } = circleOrigin(root);
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const shown = getComputedStyle(root).getPropertyValue("--app-shell-bg").trim();
  const other = target === "dark" ? "light" : "dark";
  setRootVariables({
    "--theme-transition-x": `${x}px`,
    "--theme-transition-y": `${y}px`,
    "--theme-transition-radius": `${radius}px`,
    "--theme-transition-old-bg": shown || shellColors[other]["--app-shell-bg"],
    "--theme-transition-new-bg": shellColors[target]["--app-shell-bg"],
  });
  delete root.dataset.themeTransitionOrigin;
  const classes = ["theme-view-transition", `theme-transition-to-${target}`];
  root.classList.add(...classes);

  const transition = document.startViewTransition(async () => {
    apply();
    await nextTick();
  });
  // The native material is not part of the WebView snapshot. Update it in
  // parallel once the main-frame snapshots are ready so Rust never blocks
  // the transition callback and the sidebar never participates in the mask.
  void transition.ready.then(syncWindow, syncWindow);
  transition.finished.finally(() => {
    root.classList.remove(
      "theme-view-transition",
      "theme-transition-to-dark",
      "theme-transition-to-light",
    );
    root.style.removeProperty("--theme-transition-old-bg");
    root.style.removeProperty("--theme-transition-new-bg");
  });
}

/** Applies a theme under an opening circle, or as a fade where the engine has no view transitions. */
export function runThemeTransition(options: {
  apply: () => void;
  target: SiteTheme;
  animated: boolean;
  /** The desktop window's own material follows the page. */
  syncWindow: () => void;
}) {
  const { apply, target, syncWindow } = options;
  cancelLayerMotion();
  if (!options.animated || prefersReducedMotion()) {
    apply();
    syncWindow();
    return;
  }
  const root = document.documentElement;
  if (document.startViewTransition) return reveal(root, apply, target, syncWindow);
  root.classList.add("theme-transitioning");
  requestAnimationFrame(() => {
    apply();
    syncWindow();
    window.setTimeout(() => root.classList.remove("theme-transitioning"), 260);
  });
}
