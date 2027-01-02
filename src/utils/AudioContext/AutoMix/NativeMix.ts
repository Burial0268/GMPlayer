import { crossfadeLength } from "@gmplayer/automix";
import type { AudioThreadEvent, AutoMixNativeStatus } from "@gmplayer/audio-protocol";
import { identityForSong } from "@gmplayer/audio-protocol/identity";
import type { SongData } from "@/store/musicTypes";
import { isNativeAudioBackendAvailable } from "../../tauri/audio/backendRuntime";
import { getAudioBackendTransport } from "../../tauri/audio/transport";
import { declaredMd5For } from "../native/DeclaredMd5";
import { resolveSongUrl } from "../resolveSongUrl";
import { SoundManager } from "../sound/SoundManager";
import type { MixStage, Transition } from "./MixStage";
import { trackAdoption } from "./trackAdoption";

/** The cue is given this much early, in seconds: it takes a moment to arrive. */
const CUE_AHEAD = 0.15;
const HANDOFF_MS = 3000;

/** The mix the backend was asked to prepare; gone once it is over, failed or called off. */
interface Attempt {
  nextIndex: number;
  /** The backend has its plan and waits for the cue. */
  ready: boolean;
  /** The cue was given, or the mix has begun. */
  started: boolean;
}

const is = (id: number | null | undefined): id is number => id !== undefined && id !== null;

/**
 * The crossfade of the Rust backend, which analyses, plans and renders it. This side names the next
 * song, gives the cue and follows the events. An event of another transition is not for this one.
 */
export class NativeMix {
  private attempt: Attempt | null = null;
  private unsubscribe: (() => void) | null = null;
  private handingOverUntil = 0;

  constructor(private readonly stage: MixStage) {}

  get isActive(): boolean {
    return this.stage.transition?.mode === "native";
  }

  get isHandingOver(): boolean {
    return Date.now() < this.handingOverUntil;
  }

  /** Has the backend prepare the mix into the next song. It answers with events. */
  prepare(duration: number): void {
    if (this.attempt) return;
    const { stage } = this;
    const { song, index, next, nextIndex } = stage.songs;
    if (!next || nextIndex === index) return;

    const transition = stage.begin("native");
    this.attempt = { nextIndex, ready: false, started: false };
    // An estimate until the backend's own plan arrives.
    const length = crossfadeLength(duration, stage.settings.crossfadeDuration);
    stage.mixOut = { ...stage.mixOut, start: Math.max(0, duration - length), duration: length };
    stage.outroStart = null;
    stage.incomingReady = false;
    stage.enter("analyzing");

    this.send(transition, song, index, next, nextIndex).catch((error) => {
      if (stage.transition !== transition) return;
      console.warn("[AutoMix] native mix not prepared", error);
      this.fail();
    });
  }

  private async send(
    transition: Transition,
    song: SongData,
    currentIndex: number,
    next: SongData,
    nextIndex: number,
  ): Promise<void> {
    const { stage } = this;
    const currentIdentity = identityForSong(song);
    const nextIdentity = identityForSong(next);
    const resolved = await resolveSongUrl(next);
    if (stage.transition !== transition) return;
    if (!resolved?.url) throw new Error("Failed to resolve next song URL for native AutoMix");

    const transport = getAudioBackendTransport();
    await transport.connect();
    if (stage.transition !== transition) return;
    this.unsubscribe ??= transport.subscribe((event) => this.handle(event));
    // Sent in order on one queue, so the prepare always finds this config.
    transport.send({ type: "automixConfigure", config: { enabled: true, ...stage.settings } });
    transport.send({
      type: "automixPrepareNext",
      currentIndex,
      nextIndex,
      currentIdentity,
      nextIdentity,
      transitionId: transition.id,
      nextSong: {
        type: "local",
        filePath: resolved.url,
        origOrder: nextIndex,
        md5: declaredMd5For(resolved.url),
      },
    });
  }

  /** Starts the prepared mix once playback reaches it. Per frame. */
  giveCue(time: number): void {
    const { attempt } = this;
    if (!attempt?.ready || attempt.started) return;
    if (time + CUE_AHEAD < this.stage.mixOut.start) return;
    attempt.started = true;
    getAudioBackendTransport().send({ type: "automixForceStart" });
  }

  handle(event: AudioThreadEvent): void {
    switch (event.type) {
      case "automixStatus":
        if (this.isOurs(event.data.status.transitionId)) this.onStatus(event.data.status);
        break;
      case "automixAnalysisReady":
        if (this.isOurs(event.data.transitionId)) this.onReady();
        break;
      case "automixIncomingReady":
        if (!this.isOurs(event.data.transitionId)) break;
        this.stage.incomingReady = true;
        this.stage.publish();
        break;
      case "automixCrossfadeStarted":
        if (this.isOurs(event.data.transitionId)) this.onStarted(event.data);
        break;
      case "automixCrossfadeComplete":
        if (this.isOurs(event.data.transitionId)) this.complete(event.data.currentIndex);
        break;
      case "automixError":
        console.warn("[AutoMix] native mix failed", event.data.error);
        this.fail();
        break;
    }
  }

  private isOurs(id: number | null | undefined): boolean {
    return !is(id) || (this.isActive && this.stage.transition?.id === id);
  }

  private onStatus(status: AutoMixNativeStatus): void {
    const { stage, attempt } = this;
    if (!attempt) return;
    attempt.nextIndex = status.nextIndex ?? attempt.nextIndex;
    stage.mixOut = {
      ...stage.mixOut,
      start: status.crossfadeStart ?? stage.mixOut.start,
      duration: status.crossfadeDuration ?? stage.mixOut.duration,
    };
    if (status.outroStart !== undefined) stage.outroStart = status.outroStart;

    if (status.state === "waiting") this.onReady();
    else if (status.state === "failed") this.fail();
    else if (status.state === "idle") this.onIdle(status, attempt);
  }

  private onReady(): void {
    if (!this.attempt || this.stage.phase !== "analyzing") return;
    this.attempt.ready = true;
    this.stage.enter("waiting");
  }

  private onIdle({ transitionId, currentIndex }: AutoMixNativeStatus, attempt: Attempt): void {
    const { phase } = this.stage;
    const arrived = currentIndex === attempt.nextIndex;
    if (phase === "crossfading" && arrived) {
      if (attempt.started) this.complete(currentIndex);
      return;
    }
    // A seek or an output rebuild called this mix off, or a seek this side did not start (the OS
    // media controls) ended it before its handoff: the outgoing song plays on. A status without an
    // id only answers a configure.
    if (is(transitionId) && phase !== "idle" && phase !== "finishing") this.drop();
  }

  private onStarted(
    data: Extract<AudioThreadEvent, { type: "automixCrossfadeStarted" }>["data"],
  ): void {
    const { stage, attempt } = this;
    if (!attempt) return;
    attempt.ready = false;
    attempt.started = true;
    stage.mixOut = { ...stage.mixOut, duration: data.duration || stage.mixOut.duration };
    // Sent once B is heard: B's entry against A's position now gives B's clock until the commit.
    stage.incomingClock = {
      offset: data.incomingStart - (SoundManager.getCurrentSound()?.position ?? 0),
      duration: data.incomingDuration,
    };
    stage.phase = "crossfading";
    stage.hideOutgoingLyric();
    stage.publish();
  }

  private complete(currentIndex: number): void {
    const { stage } = this;
    const index = currentIndex >= 0 ? currentIndex : (this.attempt?.nextIndex ?? -1);
    if (stage.commit(index)) stage.showCommittedLyric();
    stage.paused = false;
    stage.enter("finishing");
    const sound = SoundManager.getCurrentSound();
    if (sound) void trackAdoption.syncBackendTrack(sound);
    this.handingOverUntil = Date.now() + HANDOFF_MS;
    this.forget();
    stage.settle();
  }

  private fail(): void {
    if (!this.attempt) return;
    this.stage.fail();
    this.drop();
  }

  private drop(): void {
    this.forget();
    this.stage.clear();
    if (this.stage.phase !== "idle" && this.stage.phase !== "finishing") this.stage.enter("idle");
  }

  /** Retires this side's bookkeeping only: the backend may already play the song it mixed into. */
  forget(): void {
    this.attempt = null;
    this.stage.outroStart = null;
    this.stage.incomingReady = true;
  }

  cancel(): void {
    this.forget();
    this.handingOverUntil = 0;
    if (!isNativeAudioBackendAvailable()) return;
    try {
      getAudioBackendTransport().send({ type: "automixCancel" });
    } catch {
      /* the transport may not be connected yet */
    }
  }
}
