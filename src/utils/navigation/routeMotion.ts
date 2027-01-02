import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { screenCornerRadius } from "@/utils/ui/screenCorner";
import { poseTransform, type BackSurface } from "./backSurface";
import { captureInterruption, type FlightProxies, type InterruptedSurface } from "./interruption";
import { ROOTS, type LayerTransition } from "./layers";
import { layerMotion } from "./motion";
import { createMotionScope, type MotionScope } from "./motionScope";
import { flyBetween } from "./sharedMotion";
import { isHome, liveSource, sourceSnapshot } from "./sources";

/** A page let go by a back gesture, with no card to go back to. */
function sendOff({ animate }: MotionScope, page: HTMLElement, surface: BackSurface) {
  const transform = [poseTransform(surface.pose), poseTransform(surface.exit())];
  for (const element of [page, surface.chrome, surface.glass]) {
    if (!element) continue;
    animate(element, { transform }, layerMotion.page);
    // The card is still mostly on screen where it stops, so it has to fade.
    // Evenly: the page's own easing would have it gone before the drift is seen.
    // Not the glass: opacity on it would switch its blur off at once.
    if (surface.card && element !== surface.glass)
      animate(element, { opacity: [1, 0] }, layerMotion.page, { ease: "linear" });
  }
  const { scrim } = surface;
  if (scrim) animate(scrim, { opacity: [Number(scrim.style.opacity), 0] }, layerMotion.page);
}

/** Where the tab bar has the new tab: 1 to the right of the old one, -1 to the left, 0 the same. */
export function tabSide({ direction, from, to }: LayerTransition) {
  const [before, after] = [from.at(-1), to.at(-1)];
  if (direction !== "root" || !before || !after) return 0;
  return Math.sign(ROOTS.indexOf(after.root) - ROOTS.indexOf(before.root));
}

/** One main tab makes room for another, as in a native tab view. */
function slideTabs(
  { animate }: MotionScope,
  side: number,
  incoming: HTMLElement,
  outgoing: HTMLElement,
  interrupted?: InterruptedSurface,
) {
  const { duration, enter, exit, fadeIn, fadeOut } = layerMotion.tabs;
  const at = (share: number) => `translate3d(${share * window.innerWidth}px, 0px, 0px)`;
  // Tapped again on its way in, a page leaves from where it had got to.
  const caught = interrupted?.element === outgoing ? interrupted : undefined;
  animate(incoming, { transform: [at(side * enter), at(0)] }, duration);
  animate(incoming, { opacity: [0, 1] }, fadeIn, { ease: "linear" });
  animate(outgoing, { transform: [caught?.transform ?? at(0), at(-side * exit)] }, duration);
  animate(outgoing, { opacity: [caught?.opacity ?? 1, 0] }, fadeOut, { ease: "linear" });
}

export function animateRouteLayers(options: {
  incoming: HTMLElement;
  outgoing?: HTMLElement;
  host: HTMLElement;
  transition: LayerTransition;
  interrupted?: InterruptedSurface;
  complete: () => void;
}) {
  const { incoming, outgoing, host, transition, interrupted, complete } = options;
  const { direction } = transition;
  const scope = createMotionScope(host, complete);
  if (prefersReducedMotion() || direction === "none") {
    queueMicrotask(scope.end);
    return { cancel: scope.end, snapshot: () => undefined };
  }

  const back = direction === "pop";
  const foreground = back && outgoing ? outgoing : incoming;
  const content = foreground.querySelector<HTMLElement>(".route-surface-content");
  const previous = interrupted?.element === foreground ? interrupted : undefined;
  // The page's own at full size: the screen's, which hides them there.
  const corner = screenCornerRadius();
  const live = liveSource(transition.source, back ? incoming : outgoing);
  const source = back ? live?.geometry : sourceSnapshot(transition.source);
  const side = tabSide(transition);
  let proxies: FlightProxies | undefined;

  if (transition.to.at(-1)?.presentation !== "page") scope.override(incoming, { opacity: "0" });
  // The page below the search was out of sight, and the search is what the new page covers.
  if (outgoing && transition.from.at(-1)?.presentation === "search")
    scope.override(outgoing, { opacity: "0" });

  if (source && isHome(transition.source) && (direction === "push" || back)) {
    const { kind } = transition.source;
    proxies = flyBetween(scope, {
      back,
      foreground,
      content,
      previous,
      corner,
      source,
      live,
      kind,
    });
  } else if (side && outgoing) {
    slideTabs(scope, side, incoming, outgoing, interrupted);
  } else if (direction === "root" || direction === "replace") {
    scope.animate(incoming, { opacity: [0, 1] }, layerMotion.root);
    if (outgoing) scope.animate(outgoing, { opacity: [1, 0] }, layerMotion.root);
  } else if (back && previous?.back) {
    sendOff(scope, foreground, previous.back);
  } else {
    const atRest = "translate3d(0px, 0px, 0px)";
    const offscreen = `translate3d(${window.innerWidth}px, 0px, 0px)`;
    if (corner) scope.override(foreground, { borderRadius: `${corner}px` });
    scope.animate(
      foreground,
      { transform: back ? [previous?.transform ?? atRest, offscreen] : [offscreen, atRest] },
      layerMotion.page,
    );
  }
  scope.endWhenDone();
  return {
    cancel: scope.end,
    snapshot: () => (scope.ended ? undefined : captureInterruption(foreground, content, proxies)),
  };
}
