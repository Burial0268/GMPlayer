/**
 * LyricsProcessor Module
 * 歌词处理模块 - 统一导出
 */

// Types
export type {
  LyricLine,
  LyricWord,
  AMLLLine,
  AMLLWord,
  StoredLyricLine,
  LyricData,
  LyricMeta,
  LyricCredits,
  LyricSongInfo,
  LyricStatus,
  SongLyric,
  SettingState,
  ProcessingSettings,
  InputLyricLine,
  InputLyricWord,
  TimeTextEntry,
  ParsedLrcLine,
  ParsedYrcLine,
  RawLyricData,
  ParsedLyricResult,
} from "./types";

// Time utilities
export {
  parseLrcTime,
  formatLrcTime,
  detectYrcType,
  detectWordTimedLyricFormat,
} from "./timeUtils";

// Entry parsing
export {
  parseLrcToEntries,
  buildTimeMap,
  strictTimeMatch,
  strictTimeMatchBinary,
} from "./parser/entryParser";

// Format parsing
export { parseLrcLines, parseYrcLines, buildAMLLData, convertToAMLL } from "./parser/formatParser";

// Alignment
export { alignByIndex, isInterludeLine, buildIndexMatching } from "./alignment";

// Main parser
export { parseLyricData, createEmptyLyricResult } from "./lyricParser";

// Status helpers
export {
  resolveLyricStatus,
  hasRealLyrics,
  isLyricsPending,
  isPureMusicLyric,
  hasNoLyrics,
  getLyricEmptyNoticeKey,
  hasSongLyricLines,
  type LyricStatusSource,
} from "./status";

// Processing
export { processLyrics, preprocessLyrics, getProcessedLyrics } from "./processor";
