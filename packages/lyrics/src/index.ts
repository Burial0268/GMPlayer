/** Lyrics: from what a source answers to what the player shows. */

export type * from "./types";
export { detectWordTimedLyricFormat } from "./timeUtils";
export { createEmptyLyricResult, parseLyricData } from "./lyricParser";
export {
  getLyricEmptyNoticeKey,
  hasRealLyrics,
  isLyricsPending,
  resolveLyricStatus,
} from "./status";
export { getProcessedLyrics } from "./processor";
