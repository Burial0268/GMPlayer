import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import { getAutoMixEngine } from "../AutoMix/AutoMixEngine";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { auditBackend } from "./backendSync";
import { isPageVisible } from "./pageVisibility";
import { checkpointPeriodically } from "./position";

const PRESENTATION_INTERVAL_MS = 1000 / 30;
const BACKGROUND_INTERVAL_MS = 1000;

let loopTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let backgroundTimer: ReturnType<typeof setInterval> | null = null;

export const stopClock = (): void => {
  generation++;
  if (loopTimer !== null) clearTimeout(loopTimer);
  loopTimer = null;
};

// Read and written in one step: put off by a timer, even one of 0 ms, a hidden page writes it a second
// late, and the other windows are told a second-old time as the time now.
const present = (sound: ISound, music: MusicStore, whileHidden: boolean): void => {
  if (!sound.playing()) return;
  auditBackend(sound, music, whileHidden);
  music.setPlaySongTime({ currentTime: sound.position, duration: sound.duration() });
};

/** Shows the sound's position in the store, thirty times a second, while it is the current one. */
export const startClock = (sound: ISound, music: MusicStore): void => {
  stopClock();
  const mine = generation;

  // A timer, not `requestAnimationFrame`: asking for a frame makes the page render one, and at
  // 240 Hz an empty loop alone took 16% of a core for the 30 updates a second wanted here.
  const tick = (): void => {
    if (mine !== generation || SoundManager.getCurrentSound() !== sound) return;
    loopTimer = setTimeout(tick, PRESENTATION_INTERVAL_MS);
    checkpointPeriodically(sound, music);
    present(sound, music, true);
  };

  tick();
  if (!isPageVisible()) startBackgroundMonitor();
};

/** Reads the sound's position into the store once, for a page that has just been shown. */
export const readClockNow = (sound: ISound, music: MusicStore): void =>
  present(sound, music, false);

/**
 * RAF is paused in a hidden page, but an interval still fires about once a second. This keeps
 * AutoMix, the time and the resume checkpoint alive there.
 */
export const startBackgroundMonitor = (): void => {
  if (backgroundTimer !== null) return;
  backgroundTimer = setInterval(() => {
    const sound = SoundManager.getCurrentSound();
    if (!sound) {
      stopBackgroundMonitor();
      return;
    }
    const music = useMusicDataStore();
    getAutoMixEngine().monitorPlayback(sound);
    readClockNow(sound, music);
    checkpointPeriodically(sound, music);
  }, BACKGROUND_INTERVAL_MS);
};

export const stopBackgroundMonitor = (): void => {
  if (backgroundTimer !== null) clearInterval(backgroundTimer);
  backgroundTimer = null;
};
