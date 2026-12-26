import { onBeforeUnmount, onMounted } from "vue";

/**
 * Android's predictive back. MainActivity reports a gesture as `start`, any number of `move`s, then
 * either `cancel` or the back itself (`commit`). The surface back would close claims the gesture on
 * its first move and follows it, so what is previewed is what closes.
 */

/** How far a surface gives way when it does not follow the finger itself: a hint of its exit. */
export const BACK_PREVIEW_DEPTH = 0.3;

/**
 * What back acts on, topmost first: naive's own popups and modals (nothing to preview), a sheet
 * (`.action-sheet`), or the navigation's top layer.
 */
export type BackTarget = "modal" | "sheet" | "layer";

/** How far the finger is from where it came down, in CSS pixels; `x` grows into the screen. */
export interface BackFinger {
  x: number;
  y: number;
}

export interface BackPreview {
  /** 0–1 from the system, which smooths it: it trails `finger`, where there is one. */
  move: (progress: number, finger?: BackFinger) => void;
  /** Return to rest. */
  cancel: () => void;
  /** Runs before the back itself; `true` means the surface has gone back on its own. */
  commit?: () => boolean | void;
}
/** Take the gesture, or decline when this surface is not what back would close. */
export type BackClaim = (gesture: { fromRight: boolean }) => BackPreview | undefined;

interface Surface {
  claim: BackClaim;
  target: BackTarget;
}
interface Gesture {
  fromRight: boolean;
  /** `undefined` until a surface takes it; `null` once nothing may. */
  owner?: Surface | null;
  preview?: BackPreview;
}

const surfaces = new Set<Surface>();
let gesture: Gesture | undefined;

/** The surface returns to rest and nothing follows the rest of this gesture. */
export function abandonBackPreview() {
  if (!gesture) return;
  // Nothing has moved yet: whatever comes to the top may still take it.
  if (!gesture.owner) return;
  const { preview } = gesture;
  gesture.owner = null;
  gesture.preview = undefined;
  preview?.cancel();
}

export function startBackPreview(fromRight = false) {
  // A gesture whose end never arrived must not leave its surface hanging.
  abandonBackPreview();
  gesture = { fromRight };
}

export function moveBackPreview(progress: number, resolve: () => BackTarget, finger?: BackFinger) {
  if (!gesture) return;
  if (gesture.owner === undefined) {
    // The back button starts a gesture that never moves: it needs no preview.
    if (progress <= 0) return;
    const target = resolve();
    if (target === "modal") {
      gesture.owner = null;
      return;
    }
    // Declined, it asks again on the next move: a page opened a moment ago may not be up yet.
    for (const surface of surfaces) {
      if (surface.target !== target) continue;
      const preview = surface.claim(gesture);
      if (!preview) continue;
      gesture.owner = surface;
      gesture.preview = preview;
      break;
    }
  }
  gesture.preview?.move(Math.min(1, Math.max(0, progress)), finger);
}

export function cancelBackPreview() {
  abandonBackPreview();
  gesture = undefined;
}

/**
 * The back is about to act on `target`. True when the claimed surface has already gone back; one
 * that something has since covered (a sheet opening mid-gesture) returns to rest instead.
 */
export function commitBackPreview(target: BackTarget): boolean {
  if (gesture?.owner && gesture.owner.target !== target) abandonBackPreview();
  const preview = gesture?.preview;
  gesture = undefined;
  return preview?.commit?.() === true;
}

export function offerBackPreview(claim: BackClaim, target: BackTarget = "layer") {
  const surface = { claim, target };
  surfaces.add(surface);
  return () => {
    surfaces.delete(surface);
    if (gesture?.owner === surface) abandonBackPreview();
  };
}

/** Let the component's surface follow the system back gesture while it is what back closes. */
export function useBackPreview(claim: BackClaim, target?: BackTarget) {
  let withdraw: (() => void) | undefined;
  onMounted(() => (withdraw = offerBackPreview(claim, target)));
  onBeforeUnmount(() => withdraw?.());
}
