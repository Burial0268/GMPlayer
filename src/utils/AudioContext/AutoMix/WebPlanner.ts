import {
  type CachedAnalysis,
  crossfadeLength,
  estimateSectionCue,
  outroStartOf,
  planMixOut,
  shouldDeferStart,
  type TrackAnalysis,
} from "@gmplayer/automix";
import type { SongData } from "@/store/musicTypes";
import { BufferedSound } from "../sound/BufferedSound";
import { SoundManager } from "../sound/SoundManager";
import { isBackendSound, type ISound } from "../sound/types";
import type { MixStage } from "./MixStage";
import type { TrackAnalyses } from "./TrackAnalyses";

/** How long before a mix its song is analysed, in seconds. */
const PREPARE_AHEAD = 13;
const LOAD_TIMEOUT_MS = 30_000;

/** Where the analysis reads a sound from; a buffered one has no address before it has loaded. */
export const analysisUrl = (sound: ISound | null): string | null => {
  if (sound instanceof BufferedSound) return sound.getBlobUrl();
  return isBackendSound(sound) ? sound.getSourceUrl() || null : null;
};

const loadedOrLate = (sound: BufferedSound): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      // Whichever side lost the race: a live timer or a listener would hold on to the sound.
      clearTimeout(timer);
      sound.off("load", done);
      resolve();
    };
    const timer = setTimeout(done, LOAD_TIMEOUT_MS);
    sound.once("load", done);
  });

/** When the web mix starts: analyses the playing song in time, plans the way out of it and waits for it. */
export class WebPlanner {
  /** Of the playing song, as the plan was made with it. */
  analysis: TrackAnalysis | null = null;
  private running = false;
  /** Outdates the analysis under way. */
  private generation = 0;
  private cue: { of: TrackAnalysis; at: number | null } | null = null;

  constructor(
    private readonly stage: MixStage,
    private readonly analyses: TrackAnalyses,
  ) {}

  /** Whether it is time to plan. Per frame, for as long as nothing is planned. */
  isDue(time: number, duration: number): boolean {
    const { crossfadeDuration, emotionalTransition } = this.stage.settings;
    let start = duration - crossfadeLength(duration, crossfadeDuration);
    // A section cue can hand over well before the usual window.
    const cue = emotionalTransition ? this.sectionCue(duration, crossfadeDuration) : null;
    if (cue !== null) start = Math.min(start, cue);
    return time >= start - PREPARE_AHEAD && time < duration - 1;
  }

  private sectionCue(duration: number, wanted: number): number | null {
    const { song } = this.stage.songs;
    const analysis = song && this.analyses.get(song.id)?.analysis;
    if (!analysis) return null;
    if (this.cue?.of !== analysis) {
      this.cue = { of: analysis, at: estimateSectionCue(analysis, duration, wanted) };
    }
    return this.cue.at;
  }

  plan(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    const { stage } = this;
    stage.enter("analyzing");
    void this.analyze(stage.songs.song).then((entry) => {
      if (generation !== this.generation) return;
      this.running = false;
      this.analysis = entry?.analysis ?? null;
      const sound = SoundManager.getCurrentSound();
      if (sound) {
        stage.mixOut = planMixOut(this.analysis, sound.duration(), stage.settings);
        stage.outroStart = outroStartOf(this.analysis);
      }
      if (stage.phase === "analyzing") stage.enter("waiting");
    });
  }

  /** Null where the song cannot be analysed: the mix is then planned by time alone. */
  private async analyze(song: SongData): Promise<CachedAnalysis | null> {
    const url = analysisUrl(SoundManager.getCurrentSound());
    if (!url) return this.analyses.get(song.id);
    return this.analyses.analyze(song.id, url, this.stage.settings).catch((error) => {
      console.warn("[AutoMix] playing song not analysed", error);
      return null;
    });
  }

  /** As the song starts, so that the plan and an early section cue find the analysis there. */
  async analyzeAhead(sound: ISound, songId: number): Promise<void> {
    if (this.analyses.get(songId)) return;
    if (sound instanceof BufferedSound && !analysisUrl(sound)) await loadedOrLate(sound);
    const url = analysisUrl(sound);
    if (!url) return;
    await this.analyses.analyze(songId, url, this.stage.settings).catch(() => {});
  }

  /** Whether the planned mix starts at this moment. Per frame. */
  isAtCue(time: number): boolean {
    const { stage } = this;
    const { mixOut } = stage;
    if (time < mixOut.start) return false;
    if (shouldDeferStart(time, mixOut, this.analysis, stage.settings)) return false;
    const remaining = mixOut.contentEnd - time;
    if (remaining >= 1 && remaining < mixOut.duration) {
      stage.mixOut = { ...mixOut, duration: remaining };
    }
    return true;
  }

  cancel(): void {
    this.generation++;
    this.running = false;
  }
}
