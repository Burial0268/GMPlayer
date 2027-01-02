import { tGlobal } from "@/locale";
import { isTauri } from "../../tauri/core/runtime";
import { getAutoMixEngine } from "../AutoMix/AutoMixEngine";
import { NativeRustSound } from "../sound/NativeRustSound";
import { SoundManager } from "../sound/SoundManager";
import { adoptBackendTrack } from "./adoptTrack";
import { stopClock } from "./clock";
import {
  applyCover,
  displayForSongId,
  followSound,
  handOverQueue,
  publishToBackend,
  recordPlay,
  unfollowSound,
} from "./current";
import { scheduleListenReport } from "./listenReport";
import { clearRetries, type LoadContext, SoundLoad } from "./load";
import { updateMediaSession } from "./mediaSession";
import { checkpointPosition } from "./position";

/**
 * On Tauri the backend's phase owns play state and loading (`adoptBackendPlaybackPhase`); the
 * WASM backend has no phase, so there the handlers below mirror the sound into the store.
 */
const mirrorPlayState = ({ music }: SoundLoad, playing: boolean): void => {
  if (!isTauri()) music.setPlayState(playing);
};

/**
 * A backend track change (e.g. MediaSession Next) adopted this live sound onto the new current
 * track before the old load settled.
 */
const adoptedAnotherTrack = ({ music, sound, songId }: SoundLoad): boolean => {
  const currentId = Number(music.getPlaySongData?.id);
  return (
    SoundManager.getCurrentSound() === sound &&
    Number.isFinite(currentId) &&
    currentId !== 0 &&
    currentId !== songId &&
    SoundManager.getSongId(sound) === currentId
  );
};

/** As `discardIfStale`, but a sound that adopted another track lives on: skip only the handler. */
const isObsolete = (load: SoundLoad): boolean =>
  (!load.isCurrent() && adoptedAnotherTrack(load)) || load.discardIfStale();

const onPlay = (load: SoundLoad): void => {
  const { music, sound } = load;
  const autoMix = getAutoMixEngine();
  if (autoMix.isCrossfading()) {
    // Native AutoMix shares one `NativeRustSound` controller; a `"play"`
    // during crossfade/finishing is a real backend resume (e.g. MediaSession).
    autoMix.syncNativePauseState(false);
    mirrorPlayState(load, true);
    followSound(sound, music);
    return;
  }

  stopClock();
  const song = music.getPlaySongData;
  if (!Object.keys(song).length) {
    window.$message.error(tGlobal("runtime.songLoadError"));
    return;
  }
  // A backend-initiated advance reuses this `NativeRustSound` across tracks,
  // so `load.songId` belongs to the first track it loaded, not the current one.
  const songId = SoundManager.getSongId(sound) ?? Number(song.id);
  if (Number.isFinite(songId) && songId !== 0) {
    clearRetries(songId);
    music.playingSongId = songId;
  }
  mirrorPlayState(load, true);
  updateMediaSession(music);
  handOverQueue();
  if (song.id) autoMix.onTrackStarted(sound, song.id);
  recordPlay(music, song);
  followSound(sound, music);
};

const onPause = (load: SoundLoad): void => {
  const { music, sound } = load;
  // Native AutoMix has only one `NativeRustSound`; a `"pause"` here is the
  // whole backend pausing (e.g. OS MediaSession), never an outgoing deck.
  const autoMix = getAutoMixEngine();
  if (autoMix.isCrossfading()) autoMix.syncNativePauseState(true);
  // The store already moved to another song: this is a switch stopping the
  // old track, not a pause. Playback is still wanted, and the store's time
  // and loading state now belong to the new song.
  const leaving = SoundManager.getSongId(sound) !== Number(music.getPlaySongData?.id);
  if (!leaving) checkpointPosition(sound, music);
  unfollowSound();
  if (leaving) return;
  mirrorPlayState(load, false);
  window.$setSiteTitle("");
};

const onEnd = ({ music }: SoundLoad): void => {
  unfollowSound();
  if (!getAutoMixEngine().isCrossfading()) music.setPlaySongIndex("next", "ended");
};

const startPlaying = (load: SoundLoad, sound: NativeRustSound): void => {
  if (isTauri() && sound.wasPausedByBackendDuringLoad()) {
    // An OS media-session pause arrived before this load settled: honour it
    // instead of force-resuming behind the user's back. The phase already
    // carried the pause to the store.
    publishToBackend();
    return;
  }
  const alreadyPlaying = sound.playing();
  sound.play();
  if (alreadyPlaying && SoundManager.getCurrentSound() === sound) onPlay(load);
};

const stayPaused = (sound: NativeRustSound): void => {
  // Never send `pauseAudio` back to the backend when attaching to an existing session:
  // the backend owns the live state, and a transient stall or notification resume may
  // already have playback active.
  if (!sound.attachedToExistingBackend()) sound.pause();
  // Even a track loaded paused needs the manifest, resolver config and
  // session controls in Rust so OS media Next/Prev/Favourite work before
  // the user ever presses Play in the page.
  if (isTauri()) publishToBackend();
};

const onLoad = (load: SoundLoad, sound: NativeRustSound, autoPlay: boolean): void => {
  load.stopTimeout();
  if (isObsolete(load)) return;
  const { music, songId } = load;
  // The decoder being up is not audio: the backend stays in `loading` until
  // the device renders the track, and its phase clears the spinner then.
  music.settleLoading();
  // The saved position went out with the load itself (`sound.load`): a `seekTo` here raced the
  // first `SyncStatus` and overwrote the optimistic local position.
  if (!load.remembers) music.resetPlaySongTime();
  else if (load.savedPosition > 0) music.setPlaySongTime(load.resumedTime());
  music.playingSongId = songId;
  clearRetries(songId);
  scheduleListenReport("native-load");
  // The backend starts every player at full volume. No fade-in: its volume does not click, and a
  // 0 sent before the real one could arrive after it and stay.
  sound.setVolume(music.persistData.playVolume);
  if (autoPlay) startPlaying(load, sound);
  else stayPaused(sound);
};

const onLoadError = (load: SoundLoad): void => {
  load.stopTimeout();
  if (isObsolete(load)) return;
  load.music.loadingStage = "error";
  if (load.retry()) return;
  window.$message.error(tGlobal("runtime.songLoadTest"), { closable: true, duration: 0 });
  load.music.isLoadingSong = false;
};

const onPlayError = (load: SoundLoad): void => {
  load.stopTimeout();
  if (isObsolete(load)) return;
  const { music } = load;
  music.loadingStage = "error";
  music.setPlayState(false);
  music.isLoadingSong = false;
  window.$message.error(tGlobal("runtime.songPlayError"));
  console.error(tGlobal("runtime.songPlayError"));
};

/** Plays `src` in the Rust backend, native or WebAssembly. */
export const startBackendSound = (
  src: string,
  autoPlay: boolean,
  allowInitialBackendAttach: boolean,
  context: LoadContext,
  attempt: number,
): NativeRustSound => {
  // The backend gets the display metadata up front: it downloads this URL
  // into a temp file, so its own only name would be that temp stem.
  const sound = new NativeRustSound(src, displayForSongId(context.songId));
  const load = new SoundLoad(sound, context.songId, attempt, context.initialPosition);
  const { music } = load;

  /**
   * Whether this sound is the one currently driving playback.
   *
   * Identity, deliberately not `load.songId`. A backend-driven advance
   * *reuses* this sound object for the next track — that is what the
   * native-advance hold exists to allow — so the song it was created for goes
   * stale the moment the backend moves on. Gating the lifecycle handlers on
   * that id meant every `play` / `pause` / `end` silently stopped firing after
   * the first such advance, which is why the UI stopped following the
   * notification's transport buttons a few tracks in. `load.songId` still
   * guards the *load race*, which is what it is actually for.
   */
  const whileActive = (handle: (load: SoundLoad) => void) => () => {
    if (SoundManager.getCurrentSound() === sound) handle(load);
  };
  sound.on("trackchange", (change) => adoptBackendTrack(sound, change));

  SoundManager.setCurrentSound(sound, load.songId);
  if (!isTauri()) {
    music.loadingStage = "buffering";
    // On Tauri a slow download is still `loading` in the backend, and
    // clearing the spinner here would contradict it.
    load.startTimeout();
  }
  applyCover(music.getPlaySongData);
  if (load.savedPosition > 0) {
    music.setPlaySongTime({ currentTime: load.savedPosition, duration: load.savedDuration });
  }

  sound.once("load", () => onLoad(load, sound, autoPlay));
  sound.on("play", whileActive(onPlay));
  sound.on("pause", whileActive(onPause));
  sound.on("end", whileActive(onEnd));
  sound.on("loaderror", () => onLoadError(load));
  sound.on("playerror", () => onPlayError(load));

  // Rust opens the source at the saved position. A separate `seek()` after the load used to race
  // `SyncStatus`, and the progress bar jumped from 0 to the resumed position.
  void sound.load(load.savedPosition, {
    allowInitialBackendAttach,
    attachIdentity: context.attachIdentity ?? null,
    autoplay: autoPlay,
  });
  return sound;
};
