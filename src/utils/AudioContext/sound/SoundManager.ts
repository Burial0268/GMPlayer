/**
 * SoundManager - the one owner of the current sound instance.
 *
 * `activeSound` is the same slot, read-only and reactive: the manager's current
 * sound used to live beside a separately written `window.$player` global, and
 * every guard had to compare against both. There is no global any more.
 */

import { shallowRef, type ShallowRef } from "vue";
import type { ISound } from "./types";

const current = shallowRef<ISound | undefined>();

/** The current sound. Changes only through `SoundManager`. */
export const activeSound: Readonly<ShallowRef<ISound | undefined>> = current;

const IS_DEV = import.meta.env?.DEV ?? false;

/**
 * SoundManager - Static manager to replace Howler global
 * Supports dual sound instances for AutoMix crossfade transitions.
 */
class SoundManagerClass {
  private get _currentSound(): ISound | null {
    return current.value ?? null;
  }
  private set _currentSound(sound: ISound | null) {
    current.value = sound ?? undefined;
  }
  private _outgoingSound: ISound | null = null;
  private _currentSongId: number | null = null;
  private _outgoingSongId: number | null = null;

  unload({ preserveBackend = false }: { preserveBackend?: boolean } = {}): void {
    if (this._outgoingSound) {
      if (IS_DEV) {
        console.log("SoundManager: unloading outgoing sound");
      }
      this._outgoingSound.unload();
      this._outgoingSound = null;
      this._outgoingSongId = null;
    }
    if (this._currentSound) {
      const currentSound = this._currentSound;
      if (IS_DEV) {
        console.log("SoundManager: unloading current sound");
      }
      // A mirrored room clear is already in Rust's FIFO. A second pause from a
      // delayed renderer could land after the next room track started.
      if (preserveBackend) this._currentSound = null;
      currentSound.unload();
      this._currentSound = null;
      this._currentSongId = null;
    }
  }

  setCurrentSound(sound: ISound, songId?: number | null): void {
    this._currentSound = sound;
    this._currentSongId = this._normalizeSongId(songId);
  }

  getCurrentSound(): ISound | null {
    return this._currentSound;
  }

  setCurrentSongId(songId: number | null | undefined, sound = this._currentSound): void {
    if (!sound) return;
    const normalized = this._normalizeSongId(songId);
    if (sound === this._currentSound) {
      this._currentSongId = normalized;
    } else if (sound === this._outgoingSound) {
      this._outgoingSongId = normalized;
    }
  }

  getSongId(sound = this._currentSound): number | null {
    if (!sound) return null;
    if (sound === this._currentSound) return this._currentSongId;
    if (sound === this._outgoingSound) return this._outgoingSongId;
    return null;
  }

  isCurrentSoundForSong(sound: ISound, songId: number | null | undefined): boolean {
    return sound === this._currentSound && this._currentSongId === this._normalizeSongId(songId);
  }

  unloadIfCurrent(sound: ISound): boolean {
    if (sound !== this._currentSound) return false;
    sound.unload();
    this._currentSound = null;
    this._currentSongId = null;
    return true;
  }

  /**
   * Begin a crossfade transition: move current sound to outgoing,
   * set the new sound as current.
   */
  beginTransition(newSound: ISound, songId?: number | null): void {
    if (IS_DEV) {
      console.log("SoundManager: beginTransition — current → outgoing");
    }
    // If there's already an outgoing sound, unload it first
    if (this._outgoingSound) {
      this._outgoingSound.unload();
    }
    this._outgoingSound = this._currentSound;
    this._outgoingSongId = this._currentSongId;
    this._currentSound = newSound;
    this._currentSongId = this._normalizeSongId(songId);
  }

  /**
   * Unload the outgoing sound after crossfade completes.
   */
  unloadOutgoing(): void {
    if (this._outgoingSound) {
      if (IS_DEV) {
        console.log("SoundManager: unloading outgoing sound");
      }
      this._outgoingSound.unload();
      this._outgoingSound = null;
      this._outgoingSongId = null;
    }
  }

  /**
   * Revert a crossfade transition: move outgoing back to current,
   * stop and unload the current (incoming) sound.
   * Used by AutoMixEngine.cancelCrossfade() when transition needs to be undone.
   */
  revertTransition(): void {
    if (!this._outgoingSound) return;
    if (IS_DEV) {
      console.log("SoundManager: revertTransition — incoming → unloaded, outgoing → current");
    }
    if (this._currentSound) {
      this._currentSound.stop();
      this._currentSound.unload();
    }
    this._currentSound = this._outgoingSound;
    this._currentSongId = this._outgoingSongId;
    this._outgoingSound = null;
    this._outgoingSongId = null;
  }

  /**
   * Get the outgoing sound (during crossfade)
   */
  getOutgoingSound(): ISound | null {
    return this._outgoingSound;
  }

  /**
   * Check if a sound is currently loaded
   */
  hasSound(): boolean {
    return this._currentSound !== null;
  }

  /**
   * Check if currently playing
   */
  isPlaying(): boolean {
    return this._currentSound?.playing() ?? false;
  }

  /**
   * Normalize a song id for identity comparison.
   *
   * Accepts **negative** ids: an imported local file's `SongData.id` is a
   * negative hash of its path (`local::index::local_song_id`), so a
   * positive-only filter turned every local track's id into `null` — which made
   * `isCurrentSoundForSong` answer for the wrong sound and, through
   * `isCurrentLoadOwner`, had the load handler discard the sound it had just
   * loaded. The symptom was a local track that spun forever and never played.
   *
   * `0` is still rejected: it is what an absent or unparsable id coerces to, and
   * treating that as an identity would let two unrelated sounds match.
   */
  private _normalizeSongId(songId: number | null | undefined): number | null {
    const value = Number(songId);
    return Number.isFinite(value) && value !== 0 ? value : null;
  }
}

export const SoundManager = new SoundManagerClass();
