import { type MixPlan, planCrossfade, type TrackAnalysis } from "@gmplayer/automix";
import { AudioContextManager } from "../AudioContextManager";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { CrossfadeScheduler } from "./CrossfadeScheduler";
import { startEffects } from "./effects";
import type { Effect } from "./effects/nodes";
import { type IncomingSound, loadIncoming, unload } from "./incomingSound";
import type { MixStage, Transition } from "./MixStage";
import { PreBuffer } from "./PreBuffer";
import type { TrackAnalyses } from "./TrackAnalyses";
import { trackAdoption } from "./trackAdoption";

const PLAY_RETRY_MS = 2000;
/** The outgoing sound's stream ends a moment after it was let go of. */
const OUTGOING_STOP_MS = 50;

/**
 * The crossfade in Web Audio. The incoming song plays from the start of the mix, but the store
 * follows only when the mix is over, as on the native path: title, cover and lyrics switch then.
 */
export class WebMix {
  readonly preBuffer: PreBuffer;
  /** The gain that matches the playing song's loudness to the one it was mixed into. */
  activeGain = 1;

  private readonly scheduler = new CrossfadeScheduler();
  private effects: Effect[] = [];
  private incoming: (IncomingSound & { index: number }) | null = null;
  /** Ends a mix of sounds without gain nodes, which fade by themselves. */
  private softwareFade: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly stage: MixStage,
    private readonly analyses: TrackAnalyses,
  ) {
    this.preBuffer = new PreBuffer(stage, analyses);
  }

  /** Crosses into the next song. `analysis` is of the one that plays. */
  async start(analysis: TrackAnalysis | null): Promise<void> {
    const { stage } = this;
    const { nextIndex, next } = stage.songs;
    if (!next) throw new Error("No next song");
    const transition = stage.begin("web");
    const isWanted = (): boolean =>
      stage.transition === transition && stage.phase === "crossfading";

    let incoming = this.preBuffer.take(nextIndex, next.id);
    if (!incoming) {
      this.preBuffer.drop();
      incoming = await loadIncoming(next, this.analyses, stage.settings, isWanted);
      if (!incoming) return;
    }
    this.incoming = { ...incoming, index: nextIndex };

    const outgoing = SoundManager.getCurrentSound();
    if (!outgoing) throw new Error("No outgoing sound");
    outgoing.once("end", () => {
      if (isWanted()) this.scheduler.forceComplete();
    });
    SoundManager.beginTransition(incoming.sound, next.id);
    incoming.sound.play();
    this.playAgainIfSilent(incoming.sound);
    stage.hideOutgoingLyric();

    const plan = planCrossfade(
      {
        current: analysis,
        next: incoming.analysis?.analysis ?? null,
        mixOut: stage.mixOut,
        position: outgoing.position,
        songDuration: outgoing.duration(),
        volume: stage.music.persistData.playVolume,
        activeGain: this.activeGain,
      },
      stage.settings,
    );
    this.fade(outgoing, incoming.sound, plan, analysis?.bpm?.bpm, () => this.complete(transition));
  }

  private fade(
    outgoing: ISound,
    incoming: ISound,
    plan: MixPlan,
    bpm: number | undefined,
    done: () => void,
  ): void {
    const { params } = plan;
    const from = outgoing.getGainNode();
    const to = incoming.getGainNode();
    if (from && to) {
      this.scheduler.scheduleFullCrossfade(from, to, params, done);
      const ctx = AudioContextManager.getContext();
      if (ctx && this.stage.settings.transitionEffects) {
        this.effects = startEffects(ctx, from, to, plan, bpm);
      }
      return;
    }
    const { incomingGain: volume, incomingGainAdjustment = 1, outroType } = params;
    const milliseconds = params.duration * 1000;
    if (outroType !== "fadeOut" && outroType !== "loopFade") outgoing.fade(volume, 0, milliseconds);
    incoming.fade(0, volume * incomingGainAdjustment, milliseconds);
    this.softwareFade = setTimeout(done, milliseconds);
  }

  /** A first `play()` can go unanswered, as in a tab in the background. */
  private playAgainIfSilent(sound: ISound): void {
    if (sound.playing()) return;
    const retry = setTimeout(() => {
      // A short mix is over by now, and its song needs this all the same.
      const isCurrent = SoundManager.getCurrentSound() === sound;
      if (isCurrent && !this.stage.paused && !sound.playing()) sound.play();
    }, PLAY_RETRY_MS);
    sound.once("play", () => clearTimeout(retry));
  }

  private complete(transition: Transition): void {
    const { stage, incoming } = this;
    if (stage.transition !== transition || !incoming) return;
    clearTimeout(this.softwareFade);
    stage.paused = false;
    stage.enter("finishing");
    this.removeEffects(false);

    const outgoing = SoundManager.getOutgoingSound();
    SoundManager.unloadOutgoing();
    if (outgoing) {
      setTimeout(() => {
        outgoing.stop();
        outgoing.unload();
      }, OUTGOING_STOP_MS);
    }

    const { sound, sourceUrl, index } = incoming;
    const volume = stage.music.persistData.playVolume;
    sound.setVolume(volume);
    this.activeGain = this.scheduler.getIncomingGainAdjustment();
    const gain = this.activeGain !== 1 && sound.getGainNode();
    if (gain) gain.gain.value = volume * this.activeGain;

    stage.commit(index);
    stage.showCommittedLyric();
    trackAdoption.adoptIncomingSound(sound);
    void trackAdoption.handOffToBackend(sound, sourceUrl);
    this.incoming = null;
    stage.settle();
  }

  private removeEffects(keepsOutgoing: boolean): void {
    const ctx = AudioContextManager.getContext();
    for (const effect of this.effects) effect.remove(ctx, keepsOutgoing);
    this.effects = [];
  }

  /** Freezes the mix; false when there is nothing yet, or nothing that can be frozen. */
  pause(): boolean {
    if (!this.scheduler.isActive()) return false;
    this.scheduler.pauseCrossfade();
    const ctx = AudioContextManager.getContext();
    if (ctx) for (const effect of this.effects) effect.pause(ctx.currentTime);
    SoundManager.getCurrentSound()?.pause();
    SoundManager.getOutgoingSound()?.pause();
    return true;
  }

  resume(): void {
    SoundManager.getOutgoingSound()?.play();
    SoundManager.getCurrentSound()?.play();
    this.scheduler.resumeCrossfade();
    const ctx = AudioContextManager.getContext();
    if (ctx) for (const effect of this.effects) effect.resume(ctx.currentTime);
  }

  /** Calls the mix off, and gives the player its outgoing sound back. */
  cancel(): void {
    this.scheduler.cancel();
    this.removeEffects(true);
    clearTimeout(this.softwareFade);
    this.preBuffer.drop();
    this.activeGain = 1;

    const { incoming } = this;
    if (!incoming) return;
    this.incoming = null;
    if (SoundManager.getCurrentSound() !== incoming.sound) {
      unload(incoming.sound);
      return;
    }
    const outgoing = SoundManager.getOutgoingSound();
    if (!outgoing) return;
    SoundManager.revertTransition();
    outgoing.setVolume(this.stage.music.persistData.playVolume);
  }
}
