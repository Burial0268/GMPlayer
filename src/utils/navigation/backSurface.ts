import { animateMini } from "motion-v";
import { layerMotion, motionDuration } from "./motion";
import { holdPageChrome } from "./pageChrome";
import { rectOf, type SourceGeometry, type SurfaceRect, type TitleGeometry } from "./sources";
import { projectedSurfaceClips } from "./surfaceProjection";

/** Where a back gesture holds the page, in viewport pixels from the viewport's top left corner. */
export interface BackPose {
  x: number;
  y: number;
  scale: number;
  radius: number;
}

const REST: BackPose = { x: 0, y: 0, scale: 1, radius: 0 };
// Material's predictive back for a full-screen surface, but held closer to the finger: Android lets
// the card drift a few pixels, which reads as not following.
const MIN_SCALE = 0.9;
const CORNER = 28;
const PULL = 0.35; // of the viewport width, the furthest the card is drawn sideways
const EXIT_SHIFT = 96;
const SCRIM = 0.16;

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
  viewport: { width: number; height: number },
): BackPose {
  const limit = viewport.width * PULL;
  const pull = resist(Math.max(0, finger.x), limit);
  const depth = pull / limit;
  const scale = 1 - (1 - MIN_SCALE) * depth;
  const gapY = (viewport.height * (1 - scale)) / 2;
  return {
    x: (viewport.width * (1 - scale)) / 2 + (fromRight ? -pull : pull),
    // Up or down only within the gap the shrinking has opened.
    y:
      gapY +
      (gapY > 0 ? resist(finger.y, viewport.height * PULL) * (gapY / (viewport.height * PULL)) : 0),
    scale,
    radius: CORNER * Math.min(1, depth * 2),
  };
}

/** A released card drifts on and fades; a page that followed the finger slides out. */
export const exitPose = (pose: BackPose, card: boolean, fromRight: boolean, width: number) =>
  card ? { ...pose, x: pose.x + (fromRight ? -EXIT_SHIFT : EXIT_SHIFT) } : { ...pose, x: width };

export const poseTransform = ({ x, y, scale }: BackPose) =>
  `translate3d(${x}px, ${y}px, 0px) scale(${scale})`;

const viewportRect = (): SurfaceRect => ({
  x: 0,
  y: 0,
  width: window.innerWidth,
  height: window.innerHeight,
});
export const scaleOf = ({ scale, radius }: BackPose) => ({
  x: scale,
  y: scale,
  radiusX: radius,
  radiusY: radius,
});
export const poseClips = (rest: SurfaceRect, from: BackPose, to: BackPose) =>
  projectedSurfaceClips(viewportRect(), rest, scaleOf(from), scaleOf(to));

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
 * Everything a back gesture moves as one: the page, its back control and, for a card, the shadow
 * and the scrim over the page below. All share one transform about the viewport's corner.
 */
export function createBackSurface(
  page: HTMLElement,
  host: HTMLElement,
  options: { card: boolean; fromRight: boolean },
) {
  const { card, fromRight } = options;
  const rest = rectOf(page);
  const chrome = holdPageChrome();
  const viewport = viewportRect();
  const hostRect = rectOf(host);
  const layer = (style: Partial<CSSStyleDeclaration>) => {
    const element = document.createElement("div");
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "absolute",
      left: `${-hostRect.x}px`,
      top: `${-hostRect.y}px`,
      width: `${viewport.width}px`,
      height: `${viewport.height}px`,
      pointerEvents: "none",
      zIndex: "2",
      ...style,
    });
    page.before(element);
    return element;
  };
  const scrim = card ? layer({ background: "#000", opacity: "0" }) : undefined;
  // The page is clipped to its corners, which would cut its own shadow off.
  const shadow = card ? layer({ boxShadow: "var(--shadow-3)", transformOrigin: "0 0" }) : undefined;
  const riders = [chrome?.element, shadow].filter((element) => element !== undefined);

  page.style.transformOrigin = originAtViewport(rest);
  page.style.willChange = "transform";
  if (chrome) {
    const { style } = chrome.element;
    style.transformOrigin = originAtViewport(rectOf(chrome.element));
    style.willChange = "transform";
    style.pointerEvents = "none";
  }
  let pose = REST;
  let animations: ReturnType<typeof animateMini>[] = [];

  return {
    rest,
    card,
    get pose() {
      return pose;
    },
    exit: () => exitPose(pose, card, fromRight, viewport.width),
    /** What moves with the page: its back control and its shadow. */
    riders,
    chrome: chrome?.element,
    shadow,
    /** Only fades. */
    scrim,
    paint(next: BackPose) {
      pose = next;
      for (const element of [page, ...riders]) element.style.transform = poseTransform(next);
      if (!card) return;
      page.style.clipPath = poseClips(rest, next, next)[0]!;
      shadow!.style.borderRadius = `${next.radius / next.scale}px`;
      scrim!.style.opacity = String((SCRIM * (1 - next.scale)) / (1 - MIN_SCALE));
    },
    /** Return to rest from the current pose. */
    async settle() {
      const timing = { duration: motionDuration(layerMotion.page), ease: layerMotion.ease };
      const transform = [poseTransform(pose), poseTransform(REST)];
      animations = [page, ...riders].map((element) => animateMini(element, { transform }, timing));
      if (card) {
        animations.push(
          animateMini(page, { clipPath: poseClips(rest, pose, REST) }, timing),
          animateMini(
            shadow!,
            { borderRadius: [shadow!.style.borderRadius, "0px"], opacity: [1, 0] },
            timing,
          ),
          animateMini(scrim!, { opacity: [Number(scrim!.style.opacity), 0] }, timing),
        );
      }
      await Promise.all(animations.map((animation) => Promise.resolve(animation)));
    },
    /** Take away all but the page, whose own style belongs to its host. */
    dispose() {
      animations.forEach((animation) => animation.cancel());
      animations = [];
      chrome?.release();
      shadow?.remove();
      scrim?.remove();
    },
  };
}

export type BackSurface = ReturnType<typeof createBackSurface>;
