/**
 * NativeQueueOrderSync — the frontend's half of the random-order contract.
 *
 * In random mode the Rust backend owns the permutation (see
 * `player/manifest.rs`, `set_owning_order`). It reports a difference from the
 * order we published as `nativeQueueOrderChanged`, and this module mirrors that
 * into the queue. Mirroring rather than shuffling a copy of our own is the point:
 * two writers is how the screen came to name a different song from the one the
 * planner was playing after the WebView had been away.
 *
 * Tauri-only. The web build has no backend to ask and shuffles in JS.
 */

import { isTauri } from "@/utils/tauri/core/runtime";
import { onBackendEvent } from "@/utils/tauri/audio/backendEvents";
import useMusicDataStore from "@/store/musicData";
import useListenTogetherStore from "@/store/listenTogether";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { playIntentAcknowledgedBy } from "@gmplayer/audio-protocol/playIntent";
import type { PlaybackPhaseState } from "@gmplayer/audio-protocol";
import { getManifestRevision } from "./NativeManifestRevision";

let unsubscribe: (() => void) | null = null;
let unsubscribePhase: (() => void) | null = null;
let unsubscribePhaseHello: (() => void) | null = null;
let unsubscribeBuffered: (() => void) | null = null;

const adoptPhase = (state: PlaybackPhaseState): void => {
  const room = useListenTogetherStore();
  const music = useMusicDataStore();
  const apply = () => music.adoptBackendPlaybackPhase(state);
  if (room.isInRoom && state.wantsPlaying !== undefined && state.wantsPlaying !== music.playState)
    room.mirrorRemoteChange(apply);
  else apply();
};

/**
 * The page's play and loading state follow the backend's phase, not the
 * lifecycle of whichever sound object happened to be bound: a backend-driven
 * advance reuses the sound, so per-sound `load`/`waiting`/`pause` handlers never
 * saw the next track, and an OS media button never reached them at all. Intent
 * is taken only from an event that acknowledges the page's newest play/pause.
 * A resync `hello` folds in any edge missed while the channel was closed, so the
 * spinner and the play button cannot stay stuck after a background skip or pause.
 */
export const installPlaybackPhaseSubscriber = (): void => {
  if (!isTauri() || unsubscribePhase) return;
  unsubscribePhase = onBackendEvent("playbackPhaseChanged", (event, meta) => {
    const { phase, error, wantsPlaying } = event.data;
    adoptPhase({
      phase,
      error,
      wantsPlaying: playIntentAcknowledgedBy(meta) ? wantsPlaying : undefined,
    });
  });
  let heardHello = false;
  unsubscribePhaseHello ??= onBackendEvent("hello", (event, meta) => {
    const { snapshot } = event.data;
    const music = useMusicDataStore();
    // The first is boot, where adoption decides whether to take the backend's track.
    const resync = heardHello;
    heardHello = true;
    if (snapshot.phase) {
      adoptPhase({
        phase: snapshot.phase,
        error: snapshot.phaseError,
        wantsPlaying: resync && playIntentAcknowledgedBy(meta) ? snapshot.wantsPlaying : undefined,
      });
    }
    music.bufferedTime = snapshot.hasTrack ? (snapshot.bufferedPosition ?? 0) : 0;
  });
  unsubscribeBuffered ??= onBackendEvent("loadProgress", (event) => {
    useMusicDataStore().bufferedTime = event.data.position;
  });
};

/** Idempotent. Safe to call from every place that talks to the backend. */
export const installQueueOrderSubscriber = (): void => {
  if (!isTauri() || unsubscribe) return;
  unsubscribe = onBackendEvent("nativeQueueOrderChanged", (event) => {
    // An order describes the list of the revision it was computed for. If we have
    // published a newer one since, this event was overtaken in transit: applying
    // it would lay an old permutation over the edited list, and the backend sends
    // no correction when its rebased order for the newer revision already equals
    // what we published. Whatever the newer revision needs, it reports itself.
    const published = getManifestRevision();
    if (event.data.manifestRevision < published) {
      logNative(
        "info",
        `[queueOrder] dropped order for superseded revision ${event.data.manifestRevision} (published ${published})`,
      );
      return;
    }
    useMusicDataStore().adoptBackendQueueOrder(event.data.order, event.data.manifestRevision, {
      shuffleId: event.data.shuffleId,
      orderGeneration: event.data.orderGeneration,
    });
  });
};
