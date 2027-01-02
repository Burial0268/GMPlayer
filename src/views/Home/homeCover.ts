import { cardCoverUrl } from "@/utils/ncm/coverUrl";

const FALLBACK_COVER = "/images/pic/pic.jpg";

/** `width` is how wide the picture is shown. */
export const homeCover = (url: string | undefined, width: number) =>
  url ? cardCoverUrl(url, width) : FALLBACK_COVER;

/** For an image's `error`. */
export const useFallbackCover = ({ currentTarget: image }: Event) => {
  if (image instanceof HTMLImageElement && !image.src.endsWith(FALLBACK_COVER)) {
    image.src = FALLBACK_COVER;
  }
};
