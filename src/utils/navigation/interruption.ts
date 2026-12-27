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
  opacity?: number;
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
  /** Where the images do not carry their own corners. */
  crop?: HTMLElement;
  artworks: { element: HTMLImageElement; artwork: ArtworkGeometry }[];
  titles: HTMLElement[];
  decorations: { element: HTMLElement; key: string }[];
}

const opacityOf = (element: Element) => Number(getComputedStyle(element).opacity);

const cropNow = (crop: HTMLElement) => {
  const rect = rectOf(crop);
  const radius = Number.parseFloat(getComputedStyle(crop).borderRadius) || 0;
  return { rect, radius: (radius * rect.width) / crop.offsetWidth };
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
  crop,
  ...proxies
}: FlightProxies): Partial<InterruptedSurface> => {
  const artworks = proxies.artworks.map(artworkNow);
  const shape = artworks.find((artwork) => artwork.shape)?.shape ?? (crop && cropNow(crop));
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
    })),
  };
};

export function captureInterruption(
  element: HTMLElement,
  content: HTMLElement | null,
  proxies?: FlightProxies,
): InterruptedSurface {
  const { transform, borderRadius, opacity } = getComputedStyle(element);
  const matrix = new DOMMatrixReadOnly(transform);
  const radii = borderRadius.split("/").map(Number.parseFloat);
  return {
    ...(proxies ? flightNow(proxies) : { artworks: [], titles: [], decorations: [] }),
    element,
    transform,
    opacity: Number(opacity),
    scale: {
      x: matrix.a,
      y: matrix.d,
      radiusX: radii[0] * matrix.a,
      radiusY: (radii[1] ?? radii[0]) * matrix.d,
    },
    contentOpacity: content ? getComputedStyle(content).opacity : "1",
  };
}
