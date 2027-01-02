import { SoundManager } from "../sound/SoundManager";

/**
 * How long a backend-initiated transition (native advance / AutoMix adoption) shields the adopted
 * song from being torn down and re-created by the debounced song watcher. Covers its 500 ms plus
 * async settling.
 */
const HOLD_MS = 4000;

let hold: { songId: number; until: number } | null = null;

export const beginNativeAdvanceHold = (songId: number | undefined | null): void => {
  if (!Number.isFinite(songId as number)) return;
  hold = { songId: Number(songId), until: Date.now() + HOLD_MS };
};

/**
 * True when `songId` was just adopted from a backend-initiated transition:
 * the active native sound is already playing it, so URL resolution and
 * `createSound` must be skipped (lyrics/UI sync only). Not once another song was
 * loaded in between: going back to this one then has to load it.
 */
export const isNativeAdvanceHoldActiveFor = (songId: number | undefined | null): boolean => {
  if (hold && Date.now() > hold.until) hold = null;
  return (
    hold !== null && Number(songId) === hold.songId && SoundManager.getSongId() === hold.songId
  );
};
