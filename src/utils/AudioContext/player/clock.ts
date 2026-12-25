import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import { getAutoMixEngine } from "../AutoMix/AutoMixService";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { auditBackend } from "./backendSync";
import { isPageVisible } from "./pageVisibility";
import { checkpointPeriodically } from "./position";

const PRESENTATION_INTERVAL_MS = 1000 / 30;
const BACKGROUND_INTERVAL_MS = 1000;

type Presentation = { currentTime: number; duration: number };

let loopTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let presentTimer: ReturnType<typeof setTimeout> | null = null;
let pending: Presentation | null = null;
let backgroundTimer: ReturnType<typeof setInterval> | null = null;

/** Drops a position that was read but not shown yet: a seek has overtaken it. */
export const dropPendingPresentation = (): void => {
  pending = null;
  if (presentTimer !== null) clearTimeout(presentTimer);
  presentTimer = null;
};

export const stopClock = (): void => {
  generation++;
  dropPendingPresentation();
  if (loopTimer !== null) clearTimeout(loopTimer);
  loopTimer = null;
};

const present = (sound: ISound, music: MusicStore, mine: number): void => {
  if (!sound.playing()) return;
  checkpointPeriodically(sound, music);
  auditBackend(sound, music, true);
  pending = { currentTime: sound.position, duration: sound.duration() };
  if (presentTimer !== null) return;

  presentTimer = setTimeout(() => {
    presentTimer = null;
    const shown = pending;
    pending = null;
    if (!shown || mine !== generation || SoundManager.getCurrentSound() !== sound) return;
    music.setPlaySongTime(shown);
  }, 0);
};

/** Shows the sound's position in the store, thirty times a second, while it is the current one. */
export const startClock = (sound: ISound, music: MusicStore): void => {
  stopClock();
  const mine = generation;

  // A timer, not `requestAnimationFrame`: asking for a frame makes the page render one, and at
  // 240 Hz an empty loop alone took 16% of a core for the 30 updates a second wanted here.
  const tick = (): void => {
    if (mine !== generation || SoundManager.getCurrentSound() !== sound) return;
    present(sound, music, mine);
    loopTimer = setTimeout(tick, PRESENTATION_INTERVAL_MS);
  };

  tick();
  if (!isPageVisible()) startBackgroundMonitor();
};

/** Reads the sound's position into the store once, for a page that has just been shown. */
export const readClockNow = (sound: ISound, music: MusicStore): void => {
  if (!sound.playing()) return;
  auditBackend(sound, music, false);
  music.setPlaySongTime({ currentTime: sound.position, duration: sound.duration() });
};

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
