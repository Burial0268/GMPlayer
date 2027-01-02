/**
 * Native manifest / planner protocol.
 *
 * The manifest is how the frontend hands the Rust planner an authoritative
 * view of the playlist; the planner then owns advancement and resolution.
 * See `src-tauri/crates/audio-backend/src/player/{manifest,planner}.rs`.
 */
import type { AudioQuality } from "./events";

export interface QueueShuffleState {
  /** Stable across manifest retries and WebView reloads. */
  id: string;
  /** True once this permutation has been applied to the persisted queue. */
  applied: boolean;
}

/**
 * Stable track identity — deliberately independent of any resolved CDN URL,
 * which expires and gets re-resolved. All frontend/backend reconciliation
 * happens on this, never on `local:<url>`.
 */
export type TrackIdentity =
  | { provider: "netease"; id: string }
  | { provider: "local"; path: string };

export interface NativeManifestEntry {
  identity: TrackIdentity;
  /** UI-facing index. May be sparse; never used for advancement ordering. */
  playlistIndex: number;
  title?: string | null;
  artist?: string | null;
  /**
   * Album name and cover URL. Display-only for the frontend, but the backend
   * needs both: it drives the OS media session for tracks it advanced to on its
   * own, when no JS runtime is alive to describe them.
   */
  album?: string | null;
  artworkUrl?: string | null;
  durationMs?: number | null;
  /** Netease `fee`, so Rust can apply the same VIP pre-check as the frontend. */
  fee?: number | null;
  /** Cloud-uploaded (`pc`) tracks bypass the VIP pre-check. */
  hasPc?: boolean;
  /** Playlist/album the row was queued from: the backend's listen report carries it. */
  sourceId?: string | null;
}

export interface NativePlaybackManifest {
  schemaVersion: 1;
  /** Monotonic. The backend rejects anything not strictly newer. */
  revision: number;
  entries: NativeManifestEntry[];
  /**
   * Explicit traversal order as indices into `entries`. Empty means natural
   * order, which is what the frontend ships for every mode.
   *
   * In random mode the backend owns the permutation and this is ignored:
   * `entries` is a set, plus a hint for where new tracks go. The backend reports
   * its order back (`nativeQueueOrderChanged`) and the queue mirrors it.
   */
  order: number[];
  cursorIdentity: TrackIdentity | null;
  cursorIndex: number;
  mode: "normal" | "single" | "random";
  repeatList: boolean;
  /**
   * Seed for the backend's shuffles (a fresh permutation, or a play-mode press
   * on the OS notification with no WebView alive).
   */
  randomSeed?: number | null;
  /** Request/completion token saved atomically with the frontend queue. */
  shuffle?: QueueShuffleState | null;
  /** Original order by identity, independent of the mirrored entries. */
  naturalOrder?: TrackIdentity[];
  /** Legacy request flag; shuffle.id makes retries idempotent. */
  reshuffle?: boolean;
  /** Track to keep at the head of that fresh permutation. */
  shufflePin?: TrackIdentity | null;
  /**
   * The backend order generation our queue was mirrored from. While it is current, a random-mode
   * list is taken as the permutation (so "play next" moves stick); otherwise it is rebased.
   */
  orderBase?: number | null;
  /** Moves since the last publish, replayed by the backend on whatever order it decides. */
  orderEdits?: OrderEdit[];
  /**
   * The list is told relative to the backend's stored manifest, which must be this revision; it
   * refuses the publish otherwise and the publisher resends the whole list. With `entryRows` empty
   * the entries are the stored ones; otherwise see `entryRows`. An empty `naturalOrder` in random
   * mode is the stored one.
   */
  entriesFrom?: number | null;
  /**
   * `[source, playlistIndex]` pairs, one per entry: a source `>= 0` is a stored entry's position,
   * `-1 - k` is `entries[k]`, which then carries only the additions.
   */
  entryRows?: number[];
}

/** Put `identity` right after `after`, or at the head when `after` is null. */
export interface OrderEdit {
  identity: TrackIdentity;
  after: TrackIdentity | null;
}

/**
 * Endpoints/credentials the Rust resolver needs to call the same deployed
 * NeteaseCloudMusicApi the frontend uses. Never persisted, never logged.
 */
export interface NativeResolverConfig {
  ncmBaseUrl?: string | null;
  unmBaseUrl?: string | null;
  unmEnabled: boolean;
  cookie?: string | null;
  /**
   * Netease user id of the signed-in account.
   *
   * `/likelist` is keyed by `uid`, and the backend fetches it itself so the
   * notification's heart is correct with no page alive — see
   * `player/session_controls.rs`. `null` means signed out.
   */
  userId?: string | null;
  level?: string | null;
  /**
   * Use the in-process protocol layer rather than the deployed API. Playback,
   * metadata, reports and downloads share the UI's `ncmTransport` choice.
   */
  useLocalNcm?: boolean;
  /**
   * The client backend requests claim when the deployed transport is selected.
   * Carries the cookie. See `neteaseRemoteIdentity`.
   */
  ncmRemoteIdentity?: {
    cookie: string;
    ua: string;
    crypto: string;
    /** scrobble_v1's PC context takes appver and versioncode separately. */
    ncblCookie?: string | null;
  } | null;
}

export type NativePlannerPlaybackState = "stopped" | "loading" | "playing" | "paused" | "ended";

export interface NativePlannerStatus {
  manifestRevision: number;
  cursorIdentity: TrackIdentity | null;
  cursorIndex: number | null;
  playbackState: NativePlannerPlaybackState;
  preparedIdentity: TrackIdentity | null;
  failureCount: number;
  exhausted: boolean;
  /**
   * Whether the planner may choose the next track at all.
   *
   * Distinct from "a manifest is loaded": server-driven modes (personal FM,
   * listen-together) still publish a manifest so the backend can resolve a
   * track it is *told* to play, but must not advance on their own. Optional so
   * an older backend (which always advanced) still reads as enabled.
   */
  enabled?: boolean;
}

/**
 * Authoritative snapshot of the live backend playback session, carried by the
 * `hello` that opens every event subscription.
 *
 * Exists because the Rust process outlives the WebView: on Android the page is
 * destroyed and reloaded while playback continues. The reloaded frontend
 * rehydrates from persisted storage — which describes the track that was
 * playing when the app was backgrounded — so it must ask here *before*
 * resolving a URL, or it will replace live playback with a stale track.
 */
export interface NativeFmTrack {
  identity: TrackIdentity;
  /** Whitelisted personal_fm API fields, not frontend SongData or a resolved source. */
  song: Record<string, any>;
}

export interface NativeFmSnapshot {
  sessionId: number;
  revision: number;
  tracks: NativeFmTrack[];
  currentIdentity: TrackIdentity | null;
  desiredPlaying: boolean;
  refilling: boolean;
  waiting: boolean;
  error: string | null;
}

export interface NativeRoomPlaylist {
  roomId: string;
  /** Null awaits song details. An empty array stops playback. */
  tracks: Record<string, unknown>[] | null;
}

/** Control metadata changes independently of the ordered song list. */
export interface NativeMultiRoomStatus {
  roomId: string;
  songId: number | null;
  bizId: string | null;
  canAdd: boolean;
  canSkip: boolean;
  addAfter: number;
  error: boolean;
  closed?: boolean;
}

export interface NativeSessionSnapshot {
  roomPlaylist?: NativeRoomPlaylist | null;
  multiRoom?: NativeMultiRoomStatus | null;
  /** Present even while the native radio is waiting for recommendations. */
  personalFm?: NativeFmSnapshot | null;
  /** `false` when nothing is loaded; an active FM session still owns startup. */
  hasTrack: boolean;
  /** Transport id (`local:<url>`). Only for re-seeding a controller, never for reconciliation. */
  musicId: string;
  identity: TrackIdentity | null;
  playlistIndex: number;
  position: number;
  duration: number;
  isPlaying: boolean;
  volume: number;
  /** Manifest revision the backend holds, so the frontend can stay ahead of it. */
  manifestRevision: number;
  plannerActive: boolean;
  /**
   * Play mode the backend holds. Only meaningful when `manifestRevision` is
   * non-zero: a process that has seen no frontend holds a default, not a choice.
   */
  playMode?: "normal" | "random" | "single";
  /** The backend's random permutation by identity; empty outside random mode. */
  order?: TrackIdentity[];
  /** Proof that the backend completed this queue's shuffle transaction. */
  shuffleId?: string | null;
  /** The backend order generation `order` belongs to; a page that mirrors it publishes on it. */
  orderGeneration?: number;
  /** Last phase the backend published, with the intent and error beside it. */
  phase?: PlaybackPhase;
  wantsPlaying?: boolean;
  phaseError?: string | null;
  /** Seconds of the track playable without waiting on the network. */
  bufferedPosition?: number;
  /** The output as last opened. */
  output?: AudioOutputInfo | null;
  /** Decoded stream quality of the current track. */
  quality?: AudioQuality | null;
}

/** The output stream as opened: what the device is actually fed. */
export interface AudioOutputInfo {
  deviceName: string;
  isDefault: boolean;
  channels: number;
  sampleRate: number;
  /** cpal's name (`F32`, `I16`…); `browser` on the WASM transport. */
  sampleFormat: string;
}

/**
 * What the backend is doing, derived in one place there (`player/status.rs`
 * `derive_phase`). `resolving` has no source yet, `loading` no audio yet,
 * `buffering` ran out of download mid-track: none is a pause. Whether the user
 * wants sound travels beside it (`wantsPlaying`), so `seeking`, `ended` and
 * `error` have no playing/paused twins.
 */
export type PlaybackPhase =
  | "idle"
  | "resolving"
  | "loading"
  | "buffering"
  | "seeking"
  | "playing"
  | "paused"
  | "ended"
  | "error";

/** One published value of the backend's play-state machine. */
export interface PlaybackPhaseState {
  phase: PlaybackPhase;
  /** The user's intent, independent of the phase: what play/pause shows. */
  wantsPlaying?: boolean;
  /** Why the phase is `error`. */
  error?: string | null;
}
