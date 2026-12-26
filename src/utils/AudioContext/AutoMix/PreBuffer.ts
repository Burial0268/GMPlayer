import { type IncomingSound, loadIncoming, unload } from "./incomingSound";
import type { MixStage } from "./MixStage";
import type { TrackAnalyses } from "./TrackAnalyses";

/** `fill` is called per frame while a mix waits for its cue. */
const RETRY_MS = 3000;

interface Buffered extends IncomingSound {
  index: number;
  songId: number;
}

/** The next song, loaded while the current one plays, so that the mix can start at its cue. */
export class PreBuffer {
  private buffered: Buffered | null = null;
  private loading = false;
  /** Outdates the load under way, which then unloads what it has rather than hand it over. */
  private epoch = 0;
  private retryAt = 0;

  constructor(
    private readonly stage: MixStage,
    private readonly analyses: TrackAnalyses,
  ) {}

  fill(): void {
    if (this.loading || this.buffered || Date.now() < this.retryAt) return;
    const { stage } = this;
    const { index, nextIndex, next } = stage.songs;
    if (!next) return;

    this.loading = true;
    const epoch = ++this.epoch;
    const isWanted = (): boolean =>
      epoch === this.epoch &&
      stage.phase !== "crossfading" &&
      stage.phase !== "finishing" &&
      stage.music.persistData.playSongIndex === index;

    loadIncoming(next, this.analyses, stage.settings, isWanted)
      .then((incoming) => {
        if (incoming) this.buffered = { ...incoming, index: nextIndex, songId: next.id };
      })
      .catch((error) => {
        if (epoch === this.epoch) this.retryAt = Date.now() + RETRY_MS;
        console.warn("[AutoMix] next song not pre-buffered", error);
      })
      .finally(() => {
        if (epoch === this.epoch) this.loading = false;
      });
  }

  /** Hands the sound over; null when it is not there, or of another song. */
  take(index: number, songId: number): IncomingSound | null {
    const { buffered } = this;
    if (buffered && (buffered.index !== index || String(buffered.songId) !== String(songId))) {
      this.drop();
      return null;
    }
    this.buffered = null;
    return buffered;
  }

  drop(): void {
    this.epoch++;
    this.loading = false;
    this.retryAt = 0;
    if (this.buffered) unload(this.buffered.sound);
    this.buffered = null;
  }
}
