import type { BackSurface } from "./backSurface";
import type { InterruptedDecoration } from "./sourceAppearance";
import {
  imagePixelRect,
  imageShapeOf,
  measureTitle,
  rectOf,
  type ArtworkGeometry,
  type SurfaceRect,
  type TitleGeometry,
} from "./sources";
import type { SurfaceScale } from "./surfaceProjection";

/** Where a transition stood when another one cut it short, for that one to go on from. */
export interface InterruptedSurface {
  element: HTMLElement;
  transform: string;
  contentOpacity: string;
  backdropOpacity?: number;
  elevationOpacity?: number;
  cover?: SurfaceRect;
  coverRadius?: number;
  artworks?: ArtworkGeometry[];
  titles?: { geometry: TitleGeometry; opacity: number }[];
  scale: SurfaceScale;
  decorations?: InterruptedDecoration[];
  /** Released from a back gesture, whose pose it leaves from. */
  back?: BackSurface;
}

/** The stand-ins of a flight between a source and its page. */
export interface FlightProxies {
  backdrop: HTMLElement;
  elevation: HTMLElement;
  cover?: HTMLElement;
  artworks: { element: HTMLImageElement; artwork: ArtworkGeometry }[];
  titles: HTMLElement[];
  decorations: { element: HTMLElement; key: string }[];
}

const opacityOf = (element: Element) => Number(getComputedStyle(element).opacity);

const paintedCrop = (element: HTMLElement): SurfaceRect => {
  const bounds = rectOf(element);
  const inset = getComputedStyle(element).clipPath.match(/^inset\((.*?)(?: round|\))/)?.[1];
  if (!inset) return bounds;
  const edges = inset.split(" ").map(Number.parseFloat);
  const [top, right = top, bottom = top, left = right] = edges;
  return {
    x: bounds.x + left,
    y: bounds.y + top,
    width: bounds.width - left - right,
    height: bounds.height - top - bottom,
  };
};

const artworkNow = ({ element, artwork }: FlightProxies["artworks"][number]): ArtworkGeometry => {
  const { opacity, objectFit, objectPosition } = getComputedStyle(element);
  return {
    ...artwork,
    rect: imagePixelRect(rectOf(element), artwork.size, objectFit, objectPosition),
    opacity: Number(opacity),
    shape: element.hasAttribute("data-navigation-shared-image") ? imageShapeOf(element) : undefined,
  };
};

const flightNow = ({
  backdrop,
  elevation,
  cover,
  ...proxies
}: FlightProxies): Partial<InterruptedSurface> => {
  const artworks = proxies.artworks.map(artworkNow);
  const shape =
    artworks.find((artwork) => artwork.shape)?.shape ??
    (cover && {
      rect: paintedCrop(cover),
      radius: Number.parseFloat(getComputedStyle(cover).clipPath.split("round ")[1]) || 0,
    });
  return {
    backdropOpacity: opacityOf(backdrop),
    elevationOpacity: opacityOf(elevation),
    cover: shape?.rect,
    coverRadius: shape?.radius,
    artworks,
    titles: proxies.titles.flatMap((element) => {
      const geometry = measureTitle(element);
      return geometry ? [{ geometry, opacity: opacityOf(element) }] : [];
    }),
    decorations: proxies.decorations.map(({ element, key }) => ({
      key,
      rect: rectOf(element),
      opacity: opacityOf(element),
      radius: getComputedStyle(element).borderRadius,
    })),
  };
};

export function captureInterruption(
  element: HTMLElement,
  content: HTMLElement | null,
  proxies?: FlightProxies,
): InterruptedSurface {
  const { transform, borderRadius } = getComputedStyle(element);
  const matrix = new DOMMatrixReadOnly(transform);
  const radii = borderRadius.split("/").map(Number.parseFloat);
  return {
    ...(proxies ? flightNow(proxies) : { artworks: [], titles: [], decorations: [] }),
    element,
    transform,
    scale: {
      x: matrix.a,
      y: matrix.d,
      radiusX: radii[0] * matrix.a,
      radiusY: (radii[1] ?? radii[0]) * matrix.d,
    },
    contentOpacity: content ? getComputedStyle(content).opacity : "1",
  };
}
