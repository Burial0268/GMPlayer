import { animateMini } from "motion-v";
import { layerMotion, motionDuration } from "./motion";
import { holdPageChrome, pageHold } from "./pageChrome";
import { rectOf, type SourceGeometry, type SurfaceRect, type TitleGeometry } from "./sources";
import { screenCornerRadius } from "@/utils/ui/screenCorner";

/** The page as a back gesture holds it once lifted, before it is scaled. */
export interface BackSheet {
  width: number;
  height: number;
  corner: number;
}

/** Where a back gesture holds the page, in viewport pixels from the viewport's top left corner. */
export interface BackPose {
  x: number;
  y: number;
  scale: number;
  radius: number;
  /** How far the lower edge has come up from the screen's to the top of the bottom chrome, 0–1. */
  lift: number;
}

export const REST: BackPose = { x: 0, y: 0, scale: 1, radius: 0, lift: 0 };
// Material's predictive back for a full-screen surface, but held closer to the finger: Android lets
// the card drift a few pixels, which reads as not following.
const MIN_SCALE = 0.9;
const CORNER = 28; // where the screen's own radius is unknown
const PULL = 0.35; // of the viewport width, the furthest the card is drawn sideways
const EXIT_SHIFT = 96;
const SCRIM = 0.32;

/** Follows 1:1 at first and gives less and less towards `limit`. */
const resist = (distance: number, limit: number) =>
  Math.sign(distance) * limit * (1 - Math.exp(-Math.abs(distance) / limit));

/**
 * The page shrinks into a card drawn along by the finger, mirrored for the right edge. `finger` is
 * the distance from where it came down, `x` growing into the screen from either edge.
 */
export function predictivePose(
  finger: { x: number; y: number },
  fromRight: boolean,
  { width, height, corner }: BackSheet,
): BackPose {
  const limit = width * PULL;
  const pull = resist(Math.max(0, finger.x), limit);
  const depth = pull / limit;
  const scale = 1 - (1 - MIN_SCALE) * depth;
  const gapY = (height * (1 - scale)) / 2;
  const lift = Math.min(1, depth * 3);
  return {
    x: (width * (1 - scale)) / 2 + (fromRight ? -pull : pull),
    // Up or down only within the gap the shrinking has opened.
    y: gapY + (gapY > 0 ? resist(finger.y, height * PULL) * (gapY / (height * PULL)) : 0),
    scale,
    radius: corner * scale * lift,
    lift,
  };
}

/** A released card drifts on and fades; a page that followed the finger slides out. */
export const exitPose = (pose: BackPose, card: boolean, fromRight: boolean, width: number) =>
  card ? { ...pose, x: pose.x + (fromRight ? -EXIT_SHIFT : EXIT_SHIFT) } : { ...pose, x: width };

export const poseTransform = ({ x, y, scale }: BackPose) =>
  `translate3d(${x}px, ${y}px, 0px) scale(${scale})`;

export const scaleOf = ({ scale, radius }: BackPose) => ({
  x: scale,
  y: scale,
  radiusX: radius,
  radiusY: radius,
});

/** The page's artwork and title as the pose shows them, for the flight back into the source. */
export function posedGeometry(pose: BackPose, detail?: SourceGeometry, title?: TitleGeometry) {
  const { x, y, scale } = pose;
  const place = (rect: SurfaceRect): SurfaceRect => ({
    x: x + rect.x * scale,
    y: y + rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  });
  const px = (value: string) =>
    value.endsWith("px") ? `${Number.parseFloat(value) * scale}px` : value;
  const cover = detail?.cover ?? detail?.surface;
  return {
    cover: cover && place(cover),
    coverRadius: detail && detail.coverRadius * scale,
    artworks: detail?.artworks.map((artwork) => ({
      ...artwork,
      rect: place(artwork.rect),
      shape: artwork.shape && {
        rect: place(artwork.shape.rect),
        radius: artwork.shape.radius * scale,
      },
    })),
    titles: title && [
      {
        geometry: {
          ...title,
          rect: place(title.rect),
          fontSize: px(title.fontSize),
          lineHeight: px(title.lineHeight),
          letterSpacing: px(title.letterSpacing),
        },
        opacity: 1,
      },
    ],
  };
}

export const originAtViewport = (rest: SurfaceRect) => `${-rest.x}px ${-rest.y}px`;

/**
 * Everything a back gesture moves as one: the page, which is already a sheet the size of the
 * viewport with its own background and scroller, its back control and the glass over its top, over a
 * scrim for a card.
 */
export function createBackSurface(
  page: HTMLElement,
  options: { card: boolean; fromRight: boolean; glass?: HTMLElement | null },
) {
  const { card, fromRight, glass } = options;
  const chrome = holdPageChrome();
  pageHold.value = "held";
  const corner = screenCornerRadius();
  const full = page.offsetHeight;
  // The scroller keeps its size while the card's edge moves, so nothing in it is laid out again.
  const scroller = card ? page.querySelector<HTMLElement>(":scope > .route-surface-scroll") : null;
  const covered = scroller ? parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0 : 0;
  if (scroller) scroller.style.height = `${full}px`;
  const sheet: BackSheet = {
    width: window.innerWidth,
    // A lifted card ends above the bottom chrome, which would hide its lower corners.
    height: full - covered,
    corner: corner || CORNER,
  };
  // The bottom chrome is glass and shows what is behind it, so the edge travels there and back
  // instead of jumping, and trails a smear of the page that is gone at both ends of the way.
  const heightAt = (lift: number) => `${(full - covered * lift).toFixed(2)}px`;
  const shadowAt = (lift: number) => {
    const smear = (covered * lift * (1 - lift)).toFixed(2);
    return `0 0 0 1px var(--border-strong), var(--shadow-3), 0 ${2 * Number(smear)}px ${smear}px -${smear}px var(--app-shell-bg, #fff)`;
  };
  // The top corners are the screen's own throughout, which hides them at rest. Nothing hides the
  // lower ones there, so they round as the card lifts off; past that no radius changes, since each
  // change repaints the page. Rounded, or it would never quite stop changing.
  const radii = ({ radius, scale }: BackPose) => {
    const lower = `${(radius / scale).toFixed(2)}px`;
    const upper = corner ? `${corner}px` : lower;
    return `${upper} ${upper} ${lower} ${lower}`;
  };
  const scrim = card ? document.createElement("div") : undefined;
  if (scrim) {
    scrim.setAttribute("aria-hidden", "true");
    Object.assign(scrim.style, {
      position: "absolute",
      inset: "0",
      background: "#000",
      opacity: "0",
      willChange: "opacity",
      pointerEvents: "none",
      zIndex: "2",
    });
    page.before(scrim);
  }
  Object.assign(page.style, {
    zIndex: "3",
    // The hairline is what sets a card apart on a dark page.
    boxShadow: card ? shadowAt(0) : "var(--shadow-3)",
    transformOrigin: "0 0",
    willChange: "transform",
    ...(corner ? { borderRadius: `${corner}px` } : {}),
  });
  if (chrome) {
    const { style } = chrome.element;
    style.transformOrigin = originAtViewport(rectOf(chrome.element));
    style.willChange = "transform";
    style.pointerEvents = "none";
  }
  if (glass) {
    Object.assign(glass.style, {
      transformOrigin: originAtViewport(rectOf(glass)),
      willChange: "transform",
      ...(corner ? { borderRadius: `${corner}px` } : {}),
    });
  }
  const riders = [chrome?.element, glass].filter((element) => !!element);
  // What has the card's corners.
  const rounded = glass ? [page, glass] : [page];
  let pose = REST;
  let animations: ReturnType<typeof animateMini>[] = [];

  return {
    card,
    sheet,
    get pose() {
      return pose;
    },
    exit: () => exitPose(pose, card, fromRight, window.innerWidth),
    /** The back control, which moves with the page. */
    chrome: chrome?.element,
    /** The glass over the page's top. It fades by itself (Shell/TopGlass.vue) once the page is let go. */
    glass,
    /** Only fades. */
    scrim,
    paint(next: BackPose) {
      pose = next;
      for (const element of [page, ...riders]) element.style.transform = poseTransform(next);
      if (!card) return;
      page.style.height = heightAt(next.lift);
      page.style.boxShadow = shadowAt(next.lift);
      for (const element of rounded) element.style.borderRadius = radii(next);
      scrim!.style.opacity = String((SCRIM * (1 - next.scale)) / (1 - MIN_SCALE));
    },
    /** Return to rest from the current pose. */
    async settle() {
      const timing = { duration: motionDuration(layerMotion.page), ease: layerMotion.ease };
      const transform = [poseTransform(pose), poseTransform(REST)];
      animations = [page, ...riders].map((element) => animateMini(element, { transform }, timing));
      if (card) {
        const borderRadius = [radii(pose), radii(REST)];
        const { lift } = pose;
        const edge = {
          height: [heightAt(lift), heightAt(0)],
          boxShadow: [shadowAt(lift), shadowAt(lift / 2), shadowAt(0)],
        };
        animations.push(
          animateMini(page, edge, timing),
          ...rounded.map((element) => animateMini(element, { borderRadius }, timing)),
          animateMini(scrim!, { opacity: [Number(scrim!.style.opacity), 0] }, timing),
        );
      }
      await Promise.all(animations.map((animation) => Promise.resolve(animation)));
    },
    /** Undo all but the page's own style, which belongs to its host. */
    dispose() {
      animations.forEach((animation) => animation.cancel());
      animations = [];
      chrome?.release();
      scrim?.remove();
      scroller?.style.removeProperty("height");
      for (const name of ["transform", "transform-origin", "will-change", "border-radius"])
        glass?.style.removeProperty(name);
      pageHold.value = undefined;
    },
  };
}

export type BackSurface = ReturnType<typeof createBackSurface>;
