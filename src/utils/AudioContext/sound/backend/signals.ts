import type { EventMeta, TrackDisplay, TrackIdentity } from "@gmplayer/audio-protocol";
import { getAudioBackendTransport } from "../../../tauri/audio/transport";
import { isTauri } from "../../../tauri/core/runtime";

const IS_DEV = import.meta.env?.DEV ?? false;

/**
 * Tells the backend which track is about to load, before its URL is resolved: the OS media session
 * changes at once rather than after that round trip and the download. There is no sound of the new
 * track yet, so this goes by the shared transport. Best effort: the load publishes it anyway.
 */
export function announceNativeTrack(
  identity: TrackIdentity,
  display: TrackDisplay | undefined,
): void {
  if (!isTauri() || !display) return;
  try {
    getAudioBackendTransport().send({ type: "announceTrack", identity, display });
  } catch (err) {
    if (IS_DEV) console.warn("[NativeRustSound] announce failed", err);
  }
}

let personalFmActive = false;

/** While Rust runs personal FM, the end of a song never falls back to the page's queue. */
export const setNativePersonalFmActive = (active: boolean): void => {
  personalFmActive = active;
};

export const isNativePersonalFmActive = (): boolean => isTauri() && personalFmActive;

type PlannerRevisionObserver = (backendRevision: number, meta: EventMeta) => void;
let revisionObserver: PlannerRevisionObserver | null = null;

/** For `NativeManifestPublisher`, which keeps its own revision ahead of the backend's. */
export const setPlannerRevisionObserver = (observer: PlannerRevisionObserver | null): void => {
  revisionObserver = observer;
};

export const reportPlannerRevision: PlannerRevisionObserver = (revision, meta) =>
  revisionObserver?.(revision, meta);
