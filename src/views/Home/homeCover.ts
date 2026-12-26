const FALLBACK_COVER = "/images/pic/pic.jpg";

export const homeCover = (url: string | undefined, size: number) =>
  url ? `${url.replace(/^http:/, "https:")}?param=${size}y${size}` : FALLBACK_COVER;

/** For an image's `error`. */
export const useFallbackCover = ({ currentTarget: image }: Event) => {
  if (image instanceof HTMLImageElement && !image.src.endsWith(FALLBACK_COVER)) {
    image.src = FALLBACK_COVER;
  }
};
