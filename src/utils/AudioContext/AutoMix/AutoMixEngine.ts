/**
 * AutoMix: `idle -> analyzing -> waiting -> crossfading -> finishing -> idle`.
 *
 * Follows the playing song and has one of the two mixes take it into the next. On Tauri that is the
 * backend's (`NativeMix`); on the web, one in Web Audio (`WebMix`), planned by `WebPlanner`.
 */
import type { AutoMixState } from "@gmplayer/automix";
import { isNativeAudioBackendAvailable } from "../../tauri/audio/backendRuntime";
import { SoundManager } from "../sound/SoundManager";
import { isBackendSound, type ISound } from "../sound/types";
import { MixStage, songIdOf } from "./MixStage";
import { NativeMix } from "./NativeMix";
import { TrackAnalyses } from "./TrackAnalyses";
import { WebMix } from "./WebMix";
import { WebPlanner } from "./WebPlanner";

const isNativeSound = (sound: ISound | null): boolean =>
  isNativeAudioBackendAvailable() && isBackendSound(sound);

export class AutoMixEngine {
  private readonly stage = new MixStage();
  private readonly analyses = new TrackAnalyses();
  private readonly native = new NativeMix(this.stage);
  private readonly web = new WebMix(this.stage, this.analyses);
  private readonly planner = new WebPlanner(this.stage, this.analyses);
  /** What is prepared for, so that a resume, which plays the same sound again, keeps the plan. */
  private tracked: { sound: ISound | null; songId: number | null; index: number } | null = null;

  getState(): AutoMixState {
    return this.stage.phase;
  }

  isCrossfading(): boolean {
    return this.stage.phase === "crossfading" || this.stage.phase === "finishing";
  }

  isHandoffActive(): boolean {
    return this.isCrossfading() || this.native.isHandingOver || this.stage.transition !== null;
  }

  getActiveGainAdjustment(): number {
    return this.web.activeGain;
  }

  /** A transition exists that has not committed: the page still shows the outgoing song. */
  private get isPending(): boolean {
    return this.stage.phase !== "idle" && this.stage.phase !== "finishing";
  }

  /**
   * A seek ends a transition that has not committed: the bar shows the outgoing song, so that is
   * the song the seek is about, and on the web path the incoming sound is already current until
   * the cancel reverts it. Called before the seek target is resolved. After the commit the seek
   * belongs to the incoming song, and cancelling then would revert it.
   */
  interruptForSeek(): void {
    if (this.isPending) this.cancelCrossfade();
  }

  /**
   * The queue lost the song a transition that has not committed is heading for: end it, the rule
   * `interruptForSeek` follows. Left running, the backend mixed the deleted song in anyway, and
   * its completion then named a song the queue no longer had, so the store adopted whatever had
   * moved into its slot. After the commit the store already shows the incoming song, and deleting
   * it is deleting the playing song. Returns whether it cancelled.
   */
  cancelIfHeadingFor(songId: number | string): boolean {
    const target = this.stage.transition?.toSongId ?? null;
    if (target === null || String(target) !== String(songId) || !this.isPending) return false;
    this.cancelCrossfade();
    return true;
  }

  resolveActiveTransitionTargetIndex(fallbackIndex: number): number {
    return this.stage.targetIndex(fallbackIndex);
  }

  /**
   * The active transition's target, but only while that handoff is under way.
   *
   * Native AutoMix prepares as a track starts, so a transition exists for nearly the whole song;
   * before the crossfade a backend track change is not this transition (a manual skip from the
   * notification, a planner advance) and must keep the index the backend reported. Once
   * "finishing" the handoff has committed, so a further change is a skip of its own. -1 when there
   * is no handoff to defer to.
   */
  resolveHandoffTargetIndex(fallbackIndex: number): number {
    return this.stage.phase === "crossfading" ? this.stage.targetIndex(fallbackIndex) : -1;
  }

  /** Runs per frame, so it stays synchronous. */
  monitorPlayback(sound: ISound): void {
    const { stage } = this;
    if (!stage.wanted) {
      if (stage.phase !== "idle") this.cancelCrossfade();
      return;
    }
    if (!sound?.playing()) {
      // A native pause keeps what is prepared; Rust owns the end and the cancellation.
      if (isNativeSound(sound)) return;
      if (stage.phase === "waiting" || stage.phase === "analyzing") this.cancelCrossfade();
      return;
    }
    const duration = sound.duration();
    if (!(duration > 0)) return;
    if (stage.phase === "idle") this.watch(sound.position, duration);
    else if (stage.phase === "waiting") this.wait(sound.position);
  }

  private watch(time: number, duration: number): void {
    if (this.stage.isResting) return;
    const sound = SoundManager.getCurrentSound();
    if (isNativeSound(sound)) {
      this.trackCurrent(sound);
      this.native.prepare(duration);
    } else if (this.planner.isDue(time, duration)) {
      this.trackCurrent(sound);
      this.planner.plan();
    }
  }

  private wait(time: number): void {
    if (this.native.isActive) {
      this.native.giveCue(time);
      return;
    }
    this.web.preBuffer.fill();
    if (this.planner.isAtCue(time)) this.startWebMix();
  }

  private startWebMix(): void {
    const { stage } = this;
    stage.enter("crossfading");
    this.web.start(this.planner.analysis).catch((error) => {
      console.error("[AutoMix] crossfade failed, playing on without it", error);
      stage.fail();
      const sound = SoundManager.getCurrentSound();
      const ended = sound && !sound.playing();
      this.cancelCrossfade();
      if (ended) stage.music.setPlaySongIndex("next", "ended");
    });
  }

  private trackCurrent(sound: ISound | null): void {
    const { song, index } = this.stage.songs;
    this.tracked = { sound, songId: songIdOf(song), index };
  }

  /** Every `play` of a sound comes here, a resume too. */
  onTrackStarted(sound: ISound, songId: number): void {
    const { stage } = this;
    if (this.isCrossfading()) return;
    const native = isNativeSound(sound);

    if (this.isResume(sound, songId)) {
      if (!stage.wanted) {
        if (stage.phase !== "idle") this.cancelCrossfade();
        return;
      }
      if (stage.phase !== "idle" || (native && stage.hasFailed)) return;
    } else {
      this.tracked = { sound, songId, index: stage.music.persistData.playSongIndex };
      if (native) {
        // A backend advance reuses its sound object. Only this side forgets; cancelling here would
        // tear down the track Rust has already adopted.
        this.native.forget();
        if (this.native.isActive) stage.clear();
      }
      this.web.activeGain = 1;
      this.web.preBuffer.drop();
      this.planner.cancel();
      stage.forgetFailure();
      stage.enter("idle");
      if (native && !stage.wanted) return;
    }

    if (native) {
      const duration = sound.duration();
      if (duration > 0) {
        this.trackCurrent(SoundManager.getCurrentSound());
        this.native.prepare(duration);
      }
      return;
    }
    // Single mode can end while this song plays; personal FM stays, and never mixes.
    if (stage.enabled && !stage.music.persistData.personalFmMode) {
      void this.planner.analyzeAhead(sound, songId);
    }
    if (stage.wanted) this.web.preBuffer.fill();
  }

  private isResume(sound: ISound, songId: number): boolean {
    const { tracked, stage } = this;
    const { index, next } = stage.songs;
    if (tracked?.sound !== sound || tracked.songId !== songId || tracked.index !== index) {
      return false;
    }
    const { transition } = stage;
    if (!transition) return true;
    // The same song, but it may lead somewhere else by now.
    return (
      transition.fromSongId === songId &&
      transition.fromIndex === index &&
      transition.toSongId === songIdOf(next)
    );
  }

  cancelCrossfade(): void {
    const { stage } = this;
    // The handoff outlasts the phase the page sees by a moment, and a song picked by hand has to
    // clear it too.
    if (stage.phase === "idle" && !this.isHandoffActive()) return;
    this.web.cancel();
    this.planner.cancel();
    this.native.cancel();
    stage.stopSettling();
    stage.clear();
    stage.paused = false;
    stage.enter("idle");
  }

  /**
   * Mirrors a pause or resume that came from outside the page (the OS media session, audio focus)
   * during a native mix, without echoing another transport command back to Rust.
   */
  syncNativePauseState(paused: boolean): void {
    if (this.stage.phase === "crossfading" && this.native.isActive) this.stage.paused = paused;
  }

  pauseCrossfade(): boolean {
    const { stage } = this;
    if (stage.phase !== "crossfading" || stage.paused) return false;
    if (this.native.isActive) {
      SoundManager.getCurrentSound()?.pause();
    } else if (!this.web.pause()) {
      // Still being set up, or without gain nodes to freeze.
      this.cancelCrossfade();
      return false;
    }
    stage.paused = true;
    return true;
  }

  resumeCrossfade(): void {
    const { stage } = this;
    if (stage.phase !== "crossfading" || !stage.paused) return;
    stage.paused = false;
    if (this.native.isActive) SoundManager.getCurrentSound()?.play();
    else this.web.resume();
  }
}

let engine: AutoMixEngine | undefined;

export const getAutoMixEngine = (): AutoMixEngine => (engine ??= new AutoMixEngine());
