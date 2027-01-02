import type { CachedAnalysis, MixSettings } from "@gmplayer/automix";
import type { SongData } from "@/store/musicTypes";
import { resolveSongUrl } from "../resolveSongUrl";
import { BufferedSound } from "../sound/BufferedSound";
import type { TrackAnalyses } from "./TrackAnalyses";

const LOAD_TIMEOUT_MS = 30_000;

export interface IncomingSound {
  sound: BufferedSound;
  sourceUrl: string;
  analysis: CachedAnalysis | null;
}

export const unload = (sound: BufferedSound): void => {
  sound.stop();
  sound.unload();
};

const loaded = (sound: BufferedSound): Promise<void> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Load timeout")), LOAD_TIMEOUT_MS);
    sound.once("load", () => {
      clearTimeout(timeout);
      resolve();
    });
    sound.once("loaderror", () => {
      clearTimeout(timeout);
      reject(new Error("Load error"));
    });
  });

/** The song's analysis for the levels and the arc of the mix; null when neither needs it, or without one. */
const analyzeIncoming = async (
  sound: BufferedSound,
  songId: number,
  analyses: TrackAnalyses,
  settings: MixSettings,
): Promise<CachedAnalysis | null> => {
  if (!settings.volumeNorm && !settings.emotionalTransition) return null;
  const url = sound.getBlobUrl();
  if (!url) return analyses.get(songId);
  return analyses.analyze(songId, url, settings).catch((error) => {
    console.warn("[AutoMix] incoming song not analysed", error);
    return null;
  });
};

/**
 * Loads a song to be mixed in, silent and wired up; null once `isWanted` says it no longer is.
 * Nobody else holds the sound until then, so every way out has to unload it: it keeps the whole
 * download in memory.
 */
export const loadIncoming = async (
  song: SongData,
  analyses: TrackAnalyses,
  settings: MixSettings,
  isWanted: () => boolean,
): Promise<IncomingSound | null> => {
  const resolved = await resolveSongUrl(song);
  if (!resolved?.url) throw new Error("Failed to resolve music URL");
  if (!isWanted()) return null;

  const sound = new BufferedSound({ src: [resolved.url], preload: true, volume: 0 });
  try {
    await loaded(sound);
    const analysis = isWanted() ? await analyzeIncoming(sound, song.id, analyses, settings) : null;
    if (isWanted()) await sound.ensureAudioGraph();
    if (isWanted()) return { sound, sourceUrl: resolved.url, analysis };
  } catch (error) {
    unload(sound);
    throw error;
  }
  unload(sound);
  return null;
};
