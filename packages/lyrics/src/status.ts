/**
 * Lyric status helpers — single source of truth for deciding whether a lyric
 * object (in Pinia or over the cross-window bridge) is pending, has real lines,
 * is instrumental, has no lyrics, or could not be fetched.
 */

import type { AMLLLine, LyricStatus, ParsedLrcLine } from "./types";

export interface LyricStatusSource {
  status?: LyricStatus;
  lrc?: readonly ParsedLrcLine[];
  yrc?: readonly { time: number; TextContent: string }[];
  ttml?: readonly unknown[];
  lrcAMData?: readonly unknown[];
  yrcAMData?: readonly unknown[];
  amllLines?: readonly AMLLLine[];
}

/**
 * Derive canonical status from any store or bridge lyric object.
 * Explicit `status` wins; legacy/minimal objects (e.g. unit-test mocks without
 * `status`) fall back to checking whether any real lines are present.
 */
export function resolveLyricStatus(lyric: LyricStatusSource | null | undefined): LyricStatus {
  if (!lyric) return "loading";
  if (lyric.status) return lyric.status;
  if (
    (lyric.amllLines && lyric.amllLines.length > 0) ||
    (lyric.lrc && lyric.lrc.length > 0) ||
    (lyric.yrc && lyric.yrc.length > 0) ||
    (lyric.ttml && lyric.ttml.length > 0) ||
    (lyric.lrcAMData && lyric.lrcAMData.length > 0) ||
    (lyric.yrcAMData && lyric.yrcAMData.length > 0)
  ) {
    return "lyrics";
  }
  return "loading";
}

export function hasRealLyrics(lyric: LyricStatusSource | null | undefined): boolean {
  return resolveLyricStatus(lyric) === "lyrics";
}

export function isLyricsPending(lyric: LyricStatusSource | null | undefined): boolean {
  return resolveLyricStatus(lyric) === "loading";
}

/**
 * i18n key for surfaces that show an explicit empty-state notice (desktop lyrics, etc.).
 * Returns null while still loading or when real lyrics exist.
 */
export function getLyricEmptyNoticeKey(
  lyric: LyricStatusSource | null | undefined,
): "desktopLyrics.pureMusic" | "desktopLyrics.noLyrics" | "desktopLyrics.loadFailed" | null {
  const status = resolveLyricStatus(lyric);
  if (status === "pureMusic") return "desktopLyrics.pureMusic";
  if (status === "none") return "desktopLyrics.noLyrics";
  if (status === "failed") return "desktopLyrics.loadFailed";
  return null;
}
