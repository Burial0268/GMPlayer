import type { CachedAnalysis, MixSettings } from "@gmplayer/automix";
import { analyzeTrack } from "./TrackAnalyzer";

const KEPT = 6;

/** The analyses of the last few songs. A song is decoded and analysed once, however many ask. */
export class TrackAnalyses {
  private readonly known = new Map<number, CachedAnalysis>();
  private readonly running = new Map<number, Promise<CachedAnalysis>>();

  get(songId: number): CachedAnalysis | null {
    return this.known.get(songId) ?? null;
  }

  async analyze(songId: number, url: string, settings: MixSettings): Promise<CachedAnalysis> {
    const known = this.known.get(songId);
    if (known) return known;
    let running = this.running.get(songId);
    if (!running) {
      running = this.run(songId, url, settings).finally(() => this.running.delete(songId));
      this.running.set(songId, running);
    }
    return running;
  }

  private async run(songId: number, url: string, settings: MixSettings): Promise<CachedAnalysis> {
    const analysis = await analyzeTrack(url, {
      analyzeBPM: settings.bpmMatch,
      analyzeSections: settings.emotionalTransition,
    });
    const entry = { songId, analysis };
    this.known.set(songId, entry);
    if (this.known.size > KEPT) this.known.delete(this.known.keys().next().value!);
    return entry;
  }
}
