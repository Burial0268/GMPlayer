import type { TrackIdentity } from "@gmplayer/audio-protocol";
import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import useSettingDataStore from "@/store/settingData";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { clampPosition, usableDuration } from "./position";

const LOAD_TIMEOUT_MS = 15_000;
const MAX_RETRIES = 4;
/** Songs that error a few times but never succeed leave entries behind —
 * keep the map bounded over long sessions by evicting the oldest entry. */
const MAX_RETRY_ENTRIES = 64;

export interface LoadContext {
  songId?: number;
  /** An explicit room jump also applies with saved-position resume disabled. */
  initialPosition?: number;
  /**
   * Attach to a track the backend is already playing instead of loading it,
   * matched on stable identity. Set by the boot path after
   * `adoptNativeBackendSession()` — see `NativeSessionAdopt.ts`.
   */
  attachIdentity?: TrackIdentity | null;
}

let attempts = 0;
const retries = new Map<number, number>();

/** Every load started later supersedes this one. */
export const beginLoadAttempt = (): number => ++attempts;

export const clearRetries = (songId: number): void => {
  retries.delete(songId);
};

/** Whether a song that failed to load may be asked for once more. */
export const takeRetry = (songId: number): boolean => {
  const count = retries.get(songId) ?? 0;
  if (count >= MAX_RETRIES) {
    retries.delete(songId);
    return false;
  }
  if (count === 0 && retries.size >= MAX_RETRY_ENTRIES) {
    const oldest = retries.keys().next().value;
    if (oldest !== undefined) retries.delete(oldest);
  }
  retries.set(songId, count + 1);
  return true;
};

/** One sound being loaded for one song. */
export class SoundLoad {
  readonly music: MusicStore = useMusicDataStore();
  readonly songId: number;
  /** Where to resume, when the user has that on; otherwise the saved time is wiped on load. */
  readonly remembers: boolean;
  readonly savedDuration = usableDuration(this.music.getPlaySongTime.duration);
  readonly savedPosition: number;
  private timeout: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly sound: ISound,
    songId: number | undefined,
    private readonly attempt: number,
    initialPosition?: number,
  ) {
    this.remembers =
      initialPosition !== undefined || useSettingDataStore().memoryLastPlaybackPosition;
    this.savedPosition = this.remembers
      ? clampPosition(
          initialPosition ?? this.music.getPlaySongPlaybackCurrentTime(),
          this.savedDuration,
        )
      : 0;
    this.songId = Number(songId ?? this.music.getPlaySongData?.id);
  }

  /**
   * Whether the store still points at the track this load was started for.
   *
   * `!== 0` rather than `> 0`: an imported local file's id is a *negative* hash
   * of its path, so a positive-only test made every local load look stale — the
   * `load` handler then discarded the sound it had just loaded and the track
   * spun forever. `0` stays rejected because that is what a missing id coerces
   * to, and two unrelated loads must not compare equal.
   */
  isRequested(): boolean {
    if (!Number.isFinite(this.songId) || this.songId === 0) return false;
    return Number(this.music.getPlaySongData?.id) === this.songId;
  }

  isCurrent(): boolean {
    return (
      this.attempt === attempts &&
      this.isRequested() &&
      SoundManager.isCurrentSoundForSong(this.sound, this.songId)
    );
  }

  /** Unloads the sound of a load that was superseded. Returns whether it was. */
  discardIfStale(): boolean {
    if (this.isCurrent()) return false;
    if (!SoundManager.unloadIfCurrent(this.sound)) this.sound.unload();
    return true;
  }

  /** Clears the spinner of a load that never answers (a hung request). */
  startTimeout(): void {
    this.timeout = setTimeout(() => {
      this.timeout = null;
      if (!this.isCurrent() || !this.music.isLoadingSong) return;
      console.warn("[createSound] Audio load timeout — force-clearing loading state");
      this.music.isLoadingSong = false;
      this.music.loadingStage = "idle";
    }, LOAD_TIMEOUT_MS);
  }

  stopTimeout(): void {
    if (this.timeout !== null) clearTimeout(this.timeout);
    this.timeout = null;
  }

  /** The saved position as the loaded sound has it, now that its length is known. */
  resumedTime(): { currentTime: number; duration: number } {
    const duration = usableDuration(this.sound.duration(), this.savedDuration);
    const position = this.sound.position || this.savedPosition;
    return { currentTime: clampPosition(position, duration, this.savedPosition), duration };
  }

  /** Asks for the song again, or gives up on it. Returns whether it asked. */
  retry(): boolean {
    if (!takeRetry(this.songId)) return false;
    if (this.music.getPlaylists[0]) window.$getPlaySongData(this.music.getPlaySongData);
    return true;
  }
}
