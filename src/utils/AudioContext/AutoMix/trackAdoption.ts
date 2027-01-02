import type { ISound } from "../sound/types";

/**
 * What AutoMix has the player do with the song it mixed into. The player drives AutoMix, so
 * AutoMix cannot import it back: `player/adoptTrack.ts` fills this in.
 */
export interface TrackAdoption {
  /** Makes the web mix's incoming sound, already playing, the player's own. */
  adoptIncomingSound(sound: ISound): void;
  /** Brings the page in step after the backend moved on by itself, on the same sound object. */
  syncBackendTrack(sound: ISound): Promise<void>;
  /** After a web mix on a build with the native backend: that one plays on. */
  handOffToBackend(sound: ISound, sourceUrl: string | null | undefined): Promise<boolean>;
}

export const trackAdoption = {} as TrackAdoption;
