import { posedGeometry } from "./backSurface";
import type { FlightProxies, InterruptedSurface } from "./interruption";
import type { SourceKind } from "./layers";
import { layerMotion } from "./motion";
import { placeAt, type MotionScope } from "./motionScope";
import { applyDecorationPaint, decorationRect } from "./sourceAppearance";
import { observeSource } from "./sourceLifecycle";
import {
  imagePixelRect,
  isVisibleRect,
  measureGeometry,
  measureTitle,
  rectOf,
  type ArtworkGeometry,
  type SourceGeometry,
  type SurfaceRect,
  type TitleGeometry,
} from "./sources";
import {
  cropClip,
  inExpandedCard,
  projectedCoverFrames,
  projectedRadii,
  sharedImageFrames,
  type CoverShape,
  type SurfaceScale,
} from "./surfaceProjection";

interface FlightOptions {
  back: boolean;
  /** The page that opens out of the source or closes into it. */
  foreground: HTMLElement;
  content: HTMLElement | null;
  previous?: InterruptedSurface;
  corner: number;
  source: SourceGeometry;
  live?: { element: HTMLElement; geometry: SourceGeometry };
  kind: SourceKind;
}

/** A surface as it leaves or lands. */
interface Stop {
  rect: SurfaceRect;
  scale: SurfaceScale;
  transform: string;
}

type Departure = Pick<InterruptedSurface, "cover" | "coverRadius" | "artworks" | "titles">;

interface Flight extends FlightOptions {
  viewport: SurfaceRect;
  /** The page's own artwork and title. */
  detail?: SourceGeometry;
  detailTitle?: TitleGeometry;
  pageCover?: SurfaceRect;
  start: Stop;
  end: Stop;
  /** What the artwork and title leave from, where that is not simply the source or the page. */
  from: Departure;
}

const scaled = ({ x, y }: SurfaceScale) => `scale(${x}, ${y})`;
const settled = (rect: SurfaceRect, scale: SurfaceScale): Stop => ({
  rect,
  scale,
  transform: `translate3d(${rect.x}px, ${rect.y}px, 0px) ${scaled(scale)}`,
});

const union = (a: SurfaceRect, b: SurfaceRect): SurfaceRect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

const sameTitleLayout = (a: TitleGeometry, b: TitleGeometry) =>
  a.fontFamily === b.fontFamily &&
  a.fontSize === b.fontSize &&
  a.fontWeight === b.fontWeight &&
  a.lineHeight === b.lineHeight &&
  a.letterSpacing === b.letterSpacing &&
  a.color === b.color &&
  a.whiteSpace === b.whiteSpace &&
  a.textAlign === b.textAlign &&
  a.lineClamp === b.lineClamp &&
  Math.abs(a.rect.width - b.rect.width) < 0.1;

/**
 * The page's own artwork may be scrolled away, not loaded, or missing, and so may its title. The
 * source's then fade in where the page shows them, or else where the page would as an enlarged
 * card, rather than flying in from off screen.
 */
function borrowFromSource(
  from: Departure,
  source: SourceGeometry,
  { detail, detailTitle, pageCover }: Pick<Flight, "detail" | "detailTitle" | "pageCover">,
  card: SurfaceRect,
  surface: SurfaceRect,
): Departure {
  const placed = (rect: SurfaceRect) => inExpandedCard(rect, card, surface);
  const borrowed = { ...from };
  const shown = pageCover && isVisibleRect(pageCover) ? (from.cover ?? pageCover) : undefined;
  if (source.cover && source.artworks.length && (!shown || !detail?.artworks.length)) {
    const radius = shown
      ? (from.coverRadius ?? detail!.coverRadius)
      : source.coverRadius * (surface.width / card.width);
    borrowed.cover = shown ?? placed(source.cover);
    borrowed.coverRadius = radius;
    borrowed.artworks = source.artworks.map((artwork) => ({
      ...artwork,
      opacity: 0,
      rect: shown
        ? imagePixelRect(shown, artwork.size, source.fit, source.position)
        : placed(artwork.rect),
      shape: artwork.shape && { rect: shown ?? placed(artwork.shape.rect), radius },
    }));
  }
  if (source.title && !(detailTitle && isVisibleRect(detailTitle.rect))) {
    const { x, y } = placed(source.title.rect);
    borrowed.titles = [
      { geometry: { ...source.title, rect: { ...source.title.rect, x, y } }, opacity: 0 },
    ];
  }
  return borrowed;
}

/** Measures both ends before anything moves. */
function planFlight(options: FlightOptions): Flight {
  const { back, foreground, previous, corner, source, kind } = options;
  const viewport = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  // A page let go by a back gesture ends above the bottom chrome.
  const sheet = { ...viewport, height: foreground.offsetHeight };
  const detailCover = foreground.querySelector<HTMLElement>('[data-navigation-cover="page"]');
  const detail = detailCover ? measureGeometry(detailCover, source.imageSize) : undefined;
  const detailHeading = foreground.querySelector<HTMLElement>('[data-navigation-title="page"]');
  const detailTitle = detailHeading ? measureTitle(detailHeading) : undefined;
  const page = { detail, detailTitle, pageCover: detail?.cover ?? detail?.surface };

  const card = kind === "cover" ? (source.cover ?? source.surface) : source.surface;
  const radius = source.radius || source.coverRadius;
  const collapsed = settled(card, {
    x: card.width / sheet.width,
    y: card.height / sheet.height,
    radiusX: radius,
    radiusY: radius,
  });
  const expanded = (rect: SurfaceRect) =>
    settled(rect, { x: 1, y: 1, radiusX: corner, radiusY: corner });

  let start = back ? expanded(sheet) : collapsed;
  if (previous) {
    const { e: x, f: y } = new DOMMatrixReadOnly(previous.transform);
    const { scale, transform } = previous;
    const size = { width: sheet.width * scale.x, height: sheet.height * scale.y };
    start = { rect: { x, y, ...size }, scale, transform };
  }
  let from: Departure = previous?.back
    ? posedGeometry(previous.back.pose, detail, detailTitle)
    : (previous ?? {});
  if (back && (!previous || previous.back))
    from = borrowFromSource(from, source, page, card, start.rect);

  return {
    ...options,
    ...page,
    viewport,
    start,
    end: back ? collapsed : expanded(viewport),
    from,
  };
}

/** The gesture's back control, glass and scrim leave with the page they were held with. */
function releaseGesture(scope: MotionScope, { foreground, previous, end }: Flight) {
  if (!previous?.back) return;
  const { chrome, glass, scrim } = previous.back;
  // The elevation stand-in carries the shadow from here, unscaled.
  scope.override(foreground, { boxShadow: "none" });
  if (scrim)
    scope.animate(scrim, { opacity: [Number(scrim.style.opacity), 0] }, layerMotion.shared * 0.55);
  for (const rider of [chrome, glass])
    if (rider) scope.fly(rider, { transform: [previous.transform, end.transform] });
  if (chrome) scope.animate(chrome, { opacity: [1, 0] }, layerMotion.cardDetails.hide);
}

/** Projects the whole surface like the App Store card. */
function flySurface(scope: MotionScope, flight: Flight) {
  const { back, foreground, content, previous, viewport, start, end } = flight;
  scope.override(foreground, { zIndex: "3", transformOrigin: "0 0", willChange: "transform" });
  scope.fly(foreground, {
    transform: [start.transform, end.transform],
    borderRadius: projectedRadii(start.scale, end.scale),
  });
  releaseGesture(scope, flight);

  const backdrop = scope.proxy("navigation-scrim", viewport, "2");
  backdrop.dataset.navigationBase = "";
  backdrop.style.background = "var(--app-shell-bg, #fff)";
  // Coverage belongs to the page transition, regardless of artwork or card type.
  scope.animate(
    backdrop,
    { opacity: [previous?.backdropOpacity ?? 1, back ? 0 : 1] },
    layerMotion.shared,
  );

  const elevation = scope.proxy("navigation-surface-elevation", start.rect, "3");
  Object.assign(elevation.style, {
    boxSizing: "border-box",
    border: "1px solid var(--border-strong)",
    boxShadow: "var(--shadow-3)",
    contain: "layout style",
  });
  const ends = [start, end];
  // Keep the edge in screen pixels; scaling a shadow stretches it with the page.
  scope.fly(elevation, {
    transform: ends.map(({ rect }) => placeAt(rect, scope.hostRect)),
    width: ends.map(({ rect }) => rect.width),
    height: ends.map(({ rect }) => rect.height),
    borderRadius: ends.map(({ scale }) => `${scale.radiusX}px / ${scale.radiusY}px`),
    opacity: [previous?.elevationOpacity ?? 0, 1, 0],
  });

  if (content)
    scope.animate(
      content,
      { opacity: [Number(previous?.contentOpacity ?? (back ? 1 : 0)), back ? 0 : 1] },
      layerMotion.shared * 0.55,
      { delay: back ? 0 : layerMotion.shared * 0.3 },
    );
  return { backdrop, elevation };
}

interface CoverFlight {
  element: HTMLElement;
  /** The crop's corners on the way, where the images do not carry their own. */
  radii?: string[];
  artworks: FlightProxies["artworks"];
}

/** The artwork has its own geometry, so it does not inherit the page's uneven scale. */
function flyCover(
  scope: MotionScope,
  { back, foreground, source, detail, pageCover, from }: Flight,
  start: SurfaceRect | undefined,
): CoverFlight | undefined {
  const end = back ? source.cover : pageCover;
  const leaving = from.artworks ?? (back ? detail?.artworks : source.artworks) ?? [];
  if (!start || !end || !leaving.length) return;

  const destination = back ? source : detail;
  const fit = destination?.fit ?? "cover";
  const position = destination?.position ?? "50% 50%";
  const landing = destination?.artworks.length
    ? destination.artworks
    : leaving.map((artwork) => ({
        ...artwork,
        shape: artwork.shape && { rect: end, radius: destination?.coverRadius ?? 0 },
        rect: imagePixelRect(end, artwork.size, fit, position),
      }));
  const pageRadius = detail?.coverRadius ?? detail?.radius ?? 0;
  const startShape = {
    rect: start,
    radius: from.coverRadius ?? (back ? pageRadius : source.coverRadius),
  };
  const endShape = { rect: end, radius: back ? source.coverRadius : pageRadius };
  const imageOwned = source.coverMode === "image" && detail?.coverMode === "image";
  const bounds = union(start, end);
  const element = scope.proxy("navigation-cover-proxy", bounds);
  element.style.isolation = "isolate";

  const flyPicture = (src: string) => {
    const before = leaving.find((artwork) => artwork.src === src);
    const after = landing.find((artwork) => artwork.src === src);
    const artwork: ArtworkGeometry = (before ?? after)!;
    const fromPixels = before?.rect ?? imagePixelRect(start, artwork.size, "cover", "50% 50%");
    const toPixels = after?.rect ?? imagePixelRect(end, artwork.size, fit, position);
    const toShape: CoverShape = after?.shape ?? endShape;
    const box = imageOwned ? toShape.rect : toPixels;
    const picture = document.createElement("img");
    picture.src = src;
    picture.alt = "";
    if (imageOwned) picture.dataset.navigationSharedImage = "";
    Object.assign(picture.style, {
      position: "absolute",
      left: "0",
      top: "0",
      display: "block",
      maxWidth: "none",
      width: `${box.width}px`,
      height: `${box.height}px`,
      transformOrigin: "0 0",
      mixBlendMode: "plus-lighter",
      ...(imageOwned ? { objectFit: "cover", objectPosition: position } : {}),
    });
    element.append(picture);
    const pixelTransform = (pixels: SurfaceRect) =>
      `${placeAt(pixels, bounds)} scale(${pixels.width / toPixels.width}, ${pixels.height / toPixels.height})`;
    // Each photo keeps its own aspect ratio while the shared crop moves.
    scope.fly(picture, {
      ...(imageOwned
        ? sharedImageFrames(before?.shape ?? startShape, toShape, bounds)
        : { transform: [pixelTransform(fromPixels), pixelTransform(toPixels)] }),
      opacity: [before?.opacity ?? 0, after?.opacity ?? 0],
    });
    return { element: picture, artwork };
  };
  const artworks = [...new Set([...leaving, ...landing].map(({ src }) => src))].map(flyPicture);

  let radii: string[] | undefined;
  if (!imageOwned) {
    element.style.willChange = "clip-path";
    const frames = projectedCoverFrames(startShape, endShape);
    radii = frames.map(({ radius }) => `${radius}px`);
    scope.fly(element, {
      clipPath: frames.map(({ rect, radius }) => cropClip(rect, bounds, radius)),
    });
  }
  scope.mark(foreground, "navigationCoverHidden");
  return { element, radii, artworks };
}

/** The badges, frames and labels drawn on the source, which the page has none of. */
function flyDecorations(
  scope: MotionScope,
  { back, previous, corner, source, detail, detailTitle, pageCover, viewport, start }: Flight,
  coverStart: SurfaceRect | undefined,
  titleStart: TitleGeometry | undefined,
  cover: CoverFlight | undefined,
) {
  const pageLayout = back
    ? { surface: start.rect, cover: coverStart, title: titleStart }
    : { surface: viewport, cover: pageCover, title: detailTitle };
  const { show, hide, delay } = layerMotion.cardDetails;
  return source.decorations.map((decoration) => {
    const { key, placement } = decoration;
    const onPage = decorationRect(decoration, source, pageLayout);
    const before = previous?.decorations?.find((value) => value.key === key);
    const from = before?.rect ?? (back ? onPage : decoration.rect);
    const to = back ? decoration.rect : onPage;
    const container = placement.startsWith("cover") ? cover?.element : undefined;
    const origin = container ? rectOf(container) : scope.hostRect;
    const isFrame = placement === "surface" || placement === "cover";
    const under = placement === "surface" || (container && placement === "cover");
    const element = scope.proxy(
      "navigation-decoration-proxy",
      from,
      under ? "3" : container ? "1" : "4",
      container,
    );
    applyDecorationPaint(element, decoration);
    const sourceRadius = placement === "surface" ? source.radius : source.coverRadius;
    const pageRadius = placement === "surface" ? corner : (detail?.coverRadius ?? 0);
    const radii = [
      before?.radius ?? `${back ? pageRadius : sourceRadius}px`,
      `${back ? sourceRadius : pageRadius}px`,
    ];
    scope.fly(element, {
      transform: [placeAt(from, origin), placeAt(to, origin)],
      // Only empty paint boxes resize; text retains its measured layout.
      ...(decoration.text
        ? {}
        : { width: [from.width, to.width], height: [from.height, to.height] }),
      ...(isFrame ? { borderRadius: (placement === "cover" && cover?.radii) || radii } : {}),
    });
    scope.animate(
      element,
      {
        opacity: [
          before?.opacity ?? (back ? 0 : decoration.opacity),
          back ? decoration.opacity : 0,
        ],
      },
      back ? show : hide,
      { delay: back && !before?.opacity ? delay : 0 },
    );
    return { element, key };
  });
}

function flyTitle(
  scope: MotionScope,
  { back, foreground, source, detailTitle, from }: Flight,
  start: TitleGeometry | undefined,
): HTMLElement[] {
  const end = back ? source.title : detailTitle;
  if (!start || !end || start.text !== end.text) return [];
  const titles = from.titles?.filter((title) => title.opacity > 0) ?? [
    { geometry: start, opacity: 1 },
  ];
  if (!titles.some((title) => sameTitleLayout(title.geometry, end))) {
    const { x, y } = start.rect;
    titles.push({ geometry: { ...end, rect: { ...end.rect, x, y } }, opacity: 0 });
  }
  scope.mark(foreground, "navigationTitleHidden");
  return titles.map(({ geometry: title, opacity }) => {
    const { rect, text, lineClamp, ...font } = title;
    const lands = sameTitleLayout(title, end);
    const element = scope.proxy("navigation-title-proxy", rect);
    element.dataset.navigationTitle = "";
    element.textContent = text;
    Object.assign(element.style, {
      ...font,
      display: "-webkit-box",
      WebkitBoxOrient: "vertical",
      WebkitLineClamp: lineClamp,
      overflow: "hidden",
      overflowWrap: "anywhere",
      willChange: "transform, opacity",
    });
    // Keep both endpoint layouts fixed; changing type size rewraps long titles mid-flight.
    scope.fly(element, {
      transform: [placeAt(rect, scope.hostRect), placeAt(end.rect, scope.hostRect)],
    });
    scope.animate(
      element,
      { opacity: [opacity, lands ? 1 : 0] },
      layerMotion.shared * (lands ? 0.45 : 0.3),
      { delay: lands && !opacity ? layerMotion.shared * 0.18 : 0 },
    );
    return element;
  });
}

/** Takes the source out while its stand-ins fly, and brings the rest of it back in at the end. */
function takeOutSource(scope: MotionScope, { live, back, foreground, kind }: Flight) {
  if (!live) return;
  const { element, geometry } = live;
  const { inert } = element;
  scope.override(element, { transition: "none", opacity: "0", pointerEvents: "none" });
  if (back) {
    // Only its artwork, title and marked decorations fly. The rest of it comes in as the card
    // closes on it, instead of all at once when the transition is over.
    const { duration, delay } = layerMotion.home;
    scope.animate(element, { opacity: [0, 1] }, duration, { delay });
    if (kind === "card") scope.animate(foreground, { opacity: [1, 0] }, duration, { delay });
  }
  element.inert = true;
  scope.onEnd(() => {
    element.inert = inert;
  });
  // Re-measure after disabling transitions and setting inert: a card releasing an `:active` or
  // `:hover` transform (e.g. toplists official cards) snaps to its resting rect here, which
  // would otherwise make observeSource's ResizeObserver cancel the transition on frame 1.
  const resting = { ...geometry, surface: rectOf(element) };
  scope.onEnd(observeSource(element, resting, scope.end));
}

/** Opens a page out of the card, cover or row it came from, or closes it back into that. */
export function flyBetween(scope: MotionScope, options: FlightOptions): FlightProxies {
  const flight = planFlight(options);
  const { back, source, detailTitle, pageCover, from } = flight;
  const surface = flySurface(scope, flight);
  const coverStart = from.cover ?? (back ? pageCover : source.cover);
  const titleStart = back ? (from.titles?.[0]?.geometry ?? detailTitle) : source.title;
  const cover = flyCover(scope, flight, coverStart);
  const decorations = flyDecorations(scope, flight, coverStart, titleStart, cover);
  const titles = flyTitle(scope, flight, titleStart);
  takeOutSource(scope, flight);
  return {
    ...surface,
    cover: cover?.element,
    artworks: cover?.artworks ?? [],
    titles,
    decorations,
  };
}
