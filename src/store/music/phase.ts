import type { PlaybackPhase, PlaybackPhaseState } from "@gmplayer/audio-protocol";
import { isTauri } from "@/utils/tauri/core/runtime";
import type { MusicStore } from "../musicData";

/** The loading display each backend phase that is not plain playback shows. */
const LOADING_STAGES: Partial<Record<PlaybackPhase, MusicStore["loadingStage"]>> = {
  resolving: "resolving",
  loading: "buffering",
  buffering: "rebuffering",
  error: "error",
};

const clearLoading = (music: MusicStore): void => {
  music.isLoadingSong = false;
  music.loadingStage = "idle";
};

/** Loading the page knows about and a phase without a loading stage of its own says nothing of. */
const isPageOwned = (
  stage: MusicStore["loadingStage"],
  phase: PlaybackPhase,
  previous: PlaybackPhase | null,
): boolean =>
  // A `resolving` the backend reported is its to end (a planner advance
  // that gave up while the old track plays on); only the page's survives.
  (stage === "resolving" && previous !== "resolving") ||
  stage === "stalled" ||
  // A failed load ends in `idle`/`paused`; only audio clears the error.
  (stage === "error" && phase !== "playing");

/**
 * Follow the backend's play-state machine — on Tauri the one writer of what
 * it decides. `wantsPlaying` is the play/pause state, and the caller passes
 * it only from an event that acknowledges the page's newest play-intent
 * command (`playIntentAcknowledgedBy`), so an edge produced before the
 * user's latest press cannot bounce it back. The phase owns loading once a
 * request has reached the backend (resolving, loading, rebuffering, playing,
 * failing); the page owns only what happens before that or without it — its
 * own `resolving`, `stalled`, a load error it is retrying — so those survive
 * a phase that says nothing about them.
 */
export const adoptBackendPhase = (
  music: MusicStore,
  { phase, error, wantsPlaying }: PlaybackPhaseState,
): void => {
  if (wantsPlaying !== undefined && wantsPlaying !== music.playState) {
    music.setPlayState(wantsPlaying);
  }
  const previous = music.backendPhase;
  music.backendPhase = phase;
  music.backendPhaseError = phase === "error" ? (error ?? null) : null;
  // Says nothing about loading: a seek into a stall must not blink the spinner.
  if (phase === "seeking") return;
  const shown = music.loadingStage;
  // The page knows more about a source it failed to get than the backend
  // still waiting for it: radio failing to refill (`stalled`), or a URL that
  // would not resolve after the page announced its track (`error`). A load
  // that actually starts (`loading`) ends either.
  if (phase === "resolving" && (shown === "stalled" || shown === "error")) return;
  const stage = LOADING_STAGES[phase];
  if (stage) {
    music.isLoadingSong = phase !== "error";
    music.loadingStage = stage;
  } else if (!isPageOwned(shown, phase, previous)) {
    clearLoading(music);
  }
};

/**
 * The page believes loading is over (a sound loaded, an advance was
 * adopted). The backend's phase outranks that belief: while it still says
 * resolving, loading or buffering, its own edge ends the spinner, not this call.
 */
export const settleLoading = (music: MusicStore): void => {
  const phase = music.backendPhase;
  if (phase && phase !== "error" && LOADING_STAGES[phase]) {
    music.adoptBackendPlaybackPhase({ phase });
  } else {
    clearLoading(music);
  }
};

/**
 * Until the new song's load reaches the backend the spinner is the page's (`resolving`), so
 * the old track's `paused` phase cannot end it. Skipped when the song watcher starts no load
 * (no song, same id, native FM): nothing would end the stage.
 */
export const beginSongSwitch = (music: MusicStore, fromId: number | undefined): void => {
  music.isLoadingSong = true;
  const toId = music.getPlaySongData?.id;
  if (!toId || Number(toId) === Number(fromId)) return;
  if (isTauri() && music.persistData.personalFmMode) return;
  music.loadingStage = "resolving";
};
