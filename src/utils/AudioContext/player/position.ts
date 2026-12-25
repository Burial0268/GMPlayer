import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import { flushMusicPersist, isMusicPersistCheap } from "@/store/musicPersistedData";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";

/**
 * A crash, a killed process, Windows shutdown/logoff (`WM_ENDSESSION`) and
 * macOS Cmd+Q/logout (`applicationWillTerminate`) give the page no usable exit
 * hook — tao runs `RunEvent::Exit` synchronously on the thread the page would
 * have to answer through, then ends the process — so the resume position is
 * only as fresh as this. Cheap since the queue moved to IndexedDB: a checkpoint
 * rewrites only the small `state` record.
 */
const CHECKPOINT_MS = 5_000;
let lastCheckpointAt = 0;

export const usableDuration = (duration: number, fallback = 0): number => {
  if (Number.isFinite(duration) && duration > 0) return duration;
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
};

export const clampPosition = (position: number, duration = 0, fallback = 0): number => {
  const wanted = Math.max(0, Number.isFinite(position) ? position : fallback);
  return duration > 0 ? Math.min(wanted, duration) : wanted;
};

// Saves the store's own time rather than re-reading the sound: that path sets the
// display time without the UI delay, which would nudge the lyrics every 15 s.
// Skipped on the localStorage fallback, where every write re-serializes the whole queue.
export const checkpointPeriodically = (sound: ISound, music: MusicStore): void => {
  if (!sound.playing() || !isMusicPersistCheap()) return;
  const now = Date.now();
  if (now - lastCheckpointAt < CHECKPOINT_MS) return;
  lastCheckpointAt = now;
  music.checkpointPlaySongTime(true);
};

export const checkpointPosition = (sound: ISound, music: MusicStore): void => {
  const duration = usableDuration(sound.duration(), music.getPlaySongTime.duration);
  const position = clampPosition(sound.position, duration, music.getPlaySongPlaybackCurrentTime());
  music.setPlaySongTime({ currentTime: position, duration, displayCurrentTime: position });
  music.checkpointPlaySongTime(true);
};

/**
 * Checkpoint the playing position and write the whole queue store out now,
 * resolving once it is committed. For the moments with no later chance: the
 * page going to the background, and the Tauri exit handshake.
 */
export const persistPlaybackNow = (): Promise<void> => {
  const sound = SoundManager.getCurrentSound();
  if (sound) checkpointPosition(sound, useMusicDataStore());
  return flushMusicPersist();
};
