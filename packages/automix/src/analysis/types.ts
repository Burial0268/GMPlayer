/** What the analysis of a track says, whichever backend made it. */

/** RMS per band (20–300 Hz, 300 Hz–4 kHz, above), one value per 250 ms window. */
export interface BandEnergy {
  low: number[];
  mid: number[];
  high: number[];
}

/** Tempo of the analysed window (`analysisOffset` seconds into the track). */
export interface BPMResult {
  bpm: number;
  /** 0-1 */
  confidence: number;
  /** Beats in seconds, relative to the window's start. */
  beatGrid: number[];
  analysisOffset: number;
}

export type OutroType =
  | "hard"
  | "fadeOut"
  | "reverbTail"
  | "silence"
  | "noiseEnd"
  | "slowDown"
  | "sustained"
  | "musicalOutro"
  | "loopFade";

export interface OutroAnalysis {
  outroType: OutroType;
  outroConfidence: number;
  /** Seconds from file end where music ends */
  musicalEndOffset: number;
  /** Seconds from start of track where crossfade should begin */
  suggestedCrossfadeStart: number;
  multibandEnergy: BandEnergy;
  spectralFlux: number[];
  shortTermLoudness: number[];
  /** Seconds from start where tempo deceleration begins (slowDown only) */
  decelerationStart?: number;
  /** Seconds from start where sustained note/chord begins (sustained only) */
  sustainOnset?: number;
  /** Seconds from start where a distinct outro section begins (musicalOutro only) */
  outroSectionStart?: number;
  /** Detected loop period in seconds (loopFade only) */
  loopPeriod?: number;
}

export interface VolumeAnalysis {
  peak: number;
  rms: number;
  estimatedLUFS: number;
  gainAdjustment: number;
}

export interface EnergyAnalysis {
  energyPerSecond: number[];
  outroStartOffset: number;
  introEndOffset: number;
  averageEnergy: number;
  /** Seconds of silence (< -50dB RMS) at the end of the track */
  trailingSilence: number;
  /** True if the song ends with a gradual fade-out (vs abrupt ending) */
  isFadeOut: boolean;
}

export interface SpectralFingerprint {
  bands: number[] | Float32Array;
}

export interface IntroAnalysis {
  /** Seconds from start until energy consistently exceeds 50% of track average */
  quietIntroDuration: number;
  /** Seconds from start until energy consistently exceeds 80% of track average */
  energyBuildDuration: number;
  /** Average energy of first 20s relative to track average (0-1+) */
  introEnergyRatio: number;
  /** Multiband energy at 250ms windows (null if track too short or main-thread fallback) */
  multibandEnergy: BandEnergy | null;
}

/** Sixteen beats, in seconds into the track. */
export interface Phrase {
  start: number;
  end: number;
  index: number;
}

export interface PhraseAnalysis {
  phrases: Phrase[];
  /** Suggested mix-out phrase (outro → intro transition point) */
  mixOutPhrase: Phrase | null;
  /** Suggested mix-in phrase for incoming track */
  mixInPhrase: Phrase | null;
}

export type SongSectionKind =
  | "intro"
  | "verse"
  | "chorus"
  | "bridge"
  | "breakdown"
  | "outro"
  | "silence";

export interface SongSection {
  sectionType: SongSectionKind;
  start: number;
  end: number;
  index: number;
  confidence: number;
  /** Relative to the song's own loud passages (95th percentile = 1). */
  energy: number;
  vocalRisk: number;
  mixSuitability: number;
}

export interface SectionAnalysis {
  sections: SongSection[];
  confidence: number;
  /** Rust `automix::sections`; the Web worker runs it through WASM when asked to. */
  method: string;
}

export interface VocalActivityAnalysis {
  windowDuration: number;
  risk: number[];
  confidence: number;
  method: string;
}

export interface MixPointCandidate {
  time: number;
  score: number;
  reason: string;
  sectionType?: SongSectionKind;
  vocalRisk: number;
  energy: number;
}

export interface MixPointAnalysis {
  candidates: MixPointCandidate[];
  selected?: MixPointCandidate | null;
}

export interface TrackAnalysis {
  volume: VolumeAnalysis;
  energy: EnergyAnalysis;
  bpm: BPMResult | null;
  fingerprint: SpectralFingerprint;
  outro: OutroAnalysis | null;
  intro: IntroAnalysis | null;
  phrases: PhraseAnalysis | null;
  sections?: SectionAnalysis | null;
  vocalActivity?: VocalActivityAnalysis | null;
  mixCandidates?: MixPointAnalysis | null;
  duration: number;
}

export interface AnalyzeOptions {
  analyzeBPM?: boolean;
  /** Song sections for emotional transitions. Loads the WASM backend in the worker. */
  analyzeSections?: boolean;
}
