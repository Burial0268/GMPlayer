import { shallowRef } from "vue";
import type {
  AudioBackendTransport,
  AudioQuality,
  AudioThreadEvent,
  AudioThreadMessage,
  CommandTicket,
  DisplayAudioInfo,
  EventMeta,
  NativePlannerStatus,
  NativePlaybackManifest,
  NativeResolverConfig,
  NativeSessionSnapshot,
  SongData,
  TrackDisplay,
  TrackIdentity,
} from "@gmplayer/audio-protocol";
import { sameTrackIdentity, trackIdentityKey } from "@gmplayer/audio-protocol/identity";
import { isAudioBackendRuntimeAvailable } from "../../tauri/audio/backendRuntime";
import { getAudioBackendTransport } from "../../tauri/audio/transport";
import { setMeasuredOutputLatencyMs } from "../../tauri/audio/uiDelay";
import { logNative } from "../../tauri/core/nativeLog";
import { isTauri } from "../../tauri/core/runtime";
import { declaredMd5For } from "../native/DeclaredMd5";
import { BackendAdvance } from "./backend/BackendAdvance";
import { BackendClock, positionAge } from "./backend/BackendClock";
import { isNativePersonalFmActive, reportPlannerRevision } from "./backend/signals";
import { SpectrumFeed } from "./backend/SpectrumFeed";
import { newRequestId, PendingLoad, StatusWaits } from "./backend/waits";
import { SoundEvents } from "./SoundEvents";
import { activeSound } from "./SoundManager";
import type { BackendLoadOptions, BackendSound, SoundEventMap, SoundEventType } from "./types";

const IS_DEV = import.meta.env?.DEV ?? false;
const LOCAL_ID = "local:";

type EventOf<T extends AudioThreadEvent["type"]> = Extract<AudioThreadEvent, { type: T }>["data"];

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

const isSameQuality = (a: AudioQuality | null, b: AudioQuality | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.bitrate === b.bitrate &&
    a.sampleRate === b.sampleRate &&
    a.channels === b.channels &&
    a.codec === b.codec &&
    a.bitsPerSample === b.bitsPerSample);

/** A stall holds the position of a snapshot that still says it plays. */
const snapshotAge = ({ isPlaying, phase }: NativeSessionSnapshot, meta: EventMeta) =>
  positionAge(meta, isPlaying && phase !== "buffering");

/** A track the backend started, from its `trackChanged` or from a `hello` snapshot. */
interface BackendTrackStart {
  timelineEpoch: number;
  musicId: string;
  identity?: TrackIdentity | null;
  currentPlayIndex: number;
  /** A snapshot carries none; the length is then `duration` below. */
  musicInfo: DisplayAudioInfo | null;
  quality?: AudioQuality | null;
  position: number;
  duration: number;
  isPlaying: boolean;
}

/**
 * A sound the audio backend plays: Rust in the app, the same protocol over WASM on the web.
 *
 * Commands go out one way and the backend's events come back another, in one order. Play, pause and
 * seek are shown at once in the app and confirmed by the event that acknowledges them, and the
 * position runs on between the backend's anchors (`BackendClock`). A sound outlives its first
 * track: where the backend moves on by itself (`BackendAdvance`) it is taken to the new one.
 */
export class NativeRustSound extends SoundEvents implements BackendSound {
  readonly kind = "backend";

  private transport: AudioBackendTransport | null = null;
  private unsubscribe: (() => void) | null = null;

  private path: string;
  /** The backend's id of the track this sound stands for, as Rust's `SongData::get_id` makes it. */
  private musicId: string;
  /** What the backend last reported to hold; empty before it did. */
  private reportedMusicId = "";
  private identity: TrackIdentity | null = null;
  private readonly quality = shallowRef<AudioQuality | null>(null);
  private level = 1;

  private readonly clock = new BackendClock();
  private readonly spectrum = new SpectrumFeed();
  private readonly advance = new BackendAdvance(() => this.giveUpAdvance());
  private readonly pendingLoad = new PendingLoad();
  private readonly statusWaits = new StatusWaits();

  private isLoaded = false;
  private destroyed = false;
  /** The queue was cleared for good (`clearPlaybackQueue`). */
  private cleared = false;
  /** The backend holds this sound's track, so that its positions and states are about it. */
  private trackReady = false;
  /** The native player the last `hello` came from. */
  private bootId: number | null = null;

  /**
   * The newest play, pause or stop. A `playStatus` that does not acknowledge it describes the state
   * the user has just left: applied, it undid a quick pause and play, and listen together passed
   * that on as a pause of its own.
   */
  private transportTicket: CommandTicket | null = null;
  /** This sound's own load, which a track change emitted after it supersedes. */
  private loadTicket: CommandTicket | null = null;
  /** The backend moved on before `load()` was through, which then ends without a word. */
  private supersededLoad = false;
  /** The backend was paused before `load` (from the OS media session): not to be played after it. */
  private pausedDuringLoad = false;

  /** `load()` may take over the track the backend already plays... */
  private attaching = false;
  /** ...if it is this one. The source alone never matches: every session resolves another URL. */
  private attachIdentity: TrackIdentity | null = null;
  private attached = false;

  /** The next track the backend names is taken as this sound's own. */
  private adoptsNext = false;
  /** As `adoptsNext`, for the status asked for after another track was reported finished. */
  private adoptsStatus = false;

  /**
   * `display` goes out with the first command. Without it the backend has no name for the track but
   * its download's temp file, which the OS media session then showed.
   */
  constructor(
    src: string | string[],
    private readonly display?: TrackDisplay,
  ) {
    super();
    this.path = Array.isArray(src) ? src[0] : src;
    this.musicId = LOCAL_ID + this.path;
  }

  private get isOver(): boolean {
    return this.destroyed || this.cleared;
  }

  private get isActive(): boolean {
    return activeSound.value === this;
  }

  // ── Loading ───────────────────────────────────────────────────

  async load(initialPosition = 0, options: BackendLoadOptions = {}): Promise<void> {
    if (this.isLoaded || this.isOver) return;
    if (!isAudioBackendRuntimeAvailable()) {
      this._emit("loaderror", new Error("Audio backend runtime not available"));
      return;
    }
    try {
      await this.connect();
      if (this.isOver) return;
      const position = this.clock.clamp(initialPosition);
      this.trackReady = false;
      this.attached = false;
      this.supersededLoad = false;
      this.pausedDuringLoad = false;
      this.loadTicket = null;
      this.clock.reset(position);
      this.attachIdentity = options.attachIdentity ?? null;

      // Only the app has a backend that outlives the page. The web's is a singleton of the page:
      // its last state is of a sound that was dropped, and its <audio> with it.
      const mayAttach = isTauri() && (options.allowInitialBackendAttach || this.attachIdentity);
      if (mayAttach) this.attached = await this.attach(position);
      if (this.isOver) return;
      if (!this.attached) await this.open(position, options.autoplay);
    } catch (e) {
      if (!this.supersededLoad) this._emit("loaderror", toError(e));
      return;
    }
    if (this.isOver || this.supersededLoad) return;
    this.isLoaded = true;
    this.spectrum.warnIfSilent(() => this.clock.state === "playing");
    this._emit("load");
  }

  /** Listens before anything is sent, so that no answer is missed. */
  private async connect(): Promise<void> {
    const transport = getAudioBackendTransport();
    await transport.connect();
    this.transport = transport;
    this.unsubscribe = transport.subscribe((event, meta) => this.handle(event, meta));
  }

  /** Takes over the track the backend holds, if it is this one. */
  private async attach(position: number): Promise<boolean> {
    this.attaching = true;
    await this.requestStatusSync(400);
    if (!this.holdsTrack) await this.resync();
    this.attaching = false;
    if (this.isOver) return false;
    if (!this.holdsTrack) {
      this.attachIdentity = null;
      return false;
    }
    // By identity, the caller took `position` from the backend itself: what lies between is
    // playback, and seeking back to it would rewind a second on every resume.
    if (!this.attachIdentity && position > 0 && Math.abs(this.clock.last - position) > 1) {
      this.seekTo(position);
    }
    return true;
  }

  private get holdsTrack(): boolean {
    return !!this.reportedMusicId && this.clock.length > 0;
  }

  /**
   * A second chance for the attach. `syncStatus` waits in the player's loop, which a track change
   * holds for a whole download, and the late answer was taken for "another track": the reload then
   * restarted the song that was playing. The `hello` of a resubscribe never enters that loop.
   */
  private async resync(): Promise<void> {
    try {
      await this.transport?.resync?.();
    } catch (err) {
      logNative("warn", `[NativeRustSound] resync for attach failed: ${String(err)}`);
    }
  }

  private async open(position: number, autoplay?: boolean): Promise<void> {
    // The page shows the saved position at once, not after the first event.
    if (position > 0) this.clock.set(position, true);

    // Before the command goes out, so that no answer can come too early.
    const loadRequestId = isTauri() ? newRequestId() : undefined;
    const loaded = this.pendingLoad.begin(loadRequestId);
    try {
      this.sendLoad(position, loadRequestId, autoplay);
    } catch (e) {
      this.pendingLoad.drop();
      throw e;
    }
    await loaded;
    if (isTauri() && !this.isOver && !this.supersededLoad) await this.requestStatusSync(500);
  }

  private sendLoad(position: number, loadRequestId?: number, autoplay?: boolean): void {
    const song: SongData = {
      type: "local",
      filePath: this.path,
      origOrder: 0,
      display: this.display,
      md5: declaredMd5For(this.path),
    };
    // `windowed`: a queue of one stops at its end rather than start over. What comes next arrives
    // with `applyNativeQueueWindow`.
    if (loadRequestId === undefined) {
      this.send({ type: "setPlaylist", songs: [song], windowed: true });
      this.send(
        position > 0
          ? { type: "jumpToSongAt", songIndex: 0, position }
          : { type: "jumpToSong", songIndex: 0 },
      );
      return;
    }
    // One command, so that nothing comes between the queue and the jump into it.
    this.loadTicket = this.send({
      type: "setPlaylist",
      songs: [song],
      windowed: true,
      playIndex: 0,
      initialPosition: position,
      loadRequestId,
      autoplay,
    });
  }

  private send(message: AudioThreadMessage): CommandTicket {
    this.transport ??= getAudioBackendTransport();
    return this.transport.send(message);
  }

  // ── Events ────────────────────────────────────────────────────

  private handle(event: AudioThreadEvent, meta: EventMeta): void {
    if (this.isOver || this.spectrum.handle(event)) return;
    switch (event.type) {
      case "hello":
        return this.onHello(event.data, meta);
      case "syncStatus":
        return this.onStatus(event.data, meta);
      case "trackChanged":
        return this.onTrackChanged(event.data, meta);
      case "loadingAudio":
        return this.onLoading(event.data);
      case "loadAudio":
        return this.onLoaded(event.data);
      case "loadError":
        return this.onLoadError(event.data);
      case "buffering":
        return this.onBuffering(event.data);
      case "playPosition":
        return this.onPosition(event.data, meta);
      case "playStatus":
        return this.onPlayStatus(event.data, meta);
      case "playError":
        return this.onPlayError(event.data, meta);
      case "audioPlayFinished":
        return this.onFinished(event.data, meta);
      case "seekCommitted":
        return this.clock.commitSeek(event.data.requestId, event.data.position);
      case "seekFailed":
        return this.onSeekFailed(event.data);
      case "nativePlannerStatusChanged":
        this.advance.onPlannerStatus(event.data.status);
        // Ahead of the backend's, or a reloaded page's manifests are all refused as stale.
        return reportPlannerRevision(event.data.status.manifestRevision, meta);
      case "nativePlannerExhausted":
        // Nothing it could play: the page's `end` is let through, and the player stops.
        this.advance.plannerActive = false;
        if (IS_DEV) console.warn("[NativeRustSound] planner exhausted", event.data);
        return;
      case "automixCrossfadeStarted":
        this.adoptsNext = true;
        return;
      case "automixError":
        this.adoptsNext = false;
        this.adoptsStatus = false;
        return;
      case "outputLatency":
        return setMeasuredOutputLatencyMs(event.data.latencyMs);
      case "audioOutputError":
        console.warn("[NativeRustSound] audio output error:", event.data.error);
    }
    // The rest is not for a sound: `trackChanged` has told it all of a planner's or an AutoMix's
    // advance, and Rust itself drives the OS media session.
  }

  private onHello({ bootId, snapshot }: EventOf<"hello">, meta: EventMeta): void {
    if (this.bootId !== null && bootId !== this.bootId) {
      const boots = `boot ${this.bootId} -> ${bootId}`;
      logNative(
        "warn",
        `[NativeRustSound] native player was replaced (${boots}); it holds no track`,
      );
    }
    this.bootId = bootId;
    if (this.attaching) {
      this.attachToSnapshot(snapshot, meta);
      return;
    }
    const isOther = this.clock.isOtherEpoch(meta.epoch) || this.isOtherTrack(snapshot.identity);
    if (!snapshot.hasTrack || !isOther) {
      this.catchUp(snapshot, meta);
      return;
    }
    // A closed channel never delivered the change (a skip from the notification while Android had
    // the page in the background): this snapshot is all that will ever say so.
    const { playlistIndex, ...track } = snapshot;
    this.takeTrack(
      {
        ...track,
        position: snapshot.position + (snapshotAge(snapshot, meta) ?? 0),
        timelineEpoch: meta.epoch,
        currentPlayIndex: playlistIndex,
        musicInfo: null,
      },
      meta,
    );
    if (snapshot.phase === "buffering") this.setBuffering(true);
  }

  private attachToSnapshot(snapshot: NativeSessionSnapshot, meta: EventMeta): void {
    // A status that came meanwhile says more.
    if (this.holdsTrack || !snapshot.hasTrack || !(snapshot.duration > 0)) return;
    if (!this.isAttachable(snapshot.musicId, snapshot.identity)) return;
    this.clock.holdEpoch(meta.epoch);
    this.reportedMusicId = snapshot.musicId;
    this.clock.length = snapshot.duration;
    this.identity = snapshot.identity ?? null;
    this.setQuality(snapshot.quality);
    this.trackReady = true;
    this.takeInitialState(snapshot.isPlaying);
    this.setBuffering(snapshot.phase === "buffering");
    const age = snapshotAge(snapshot, meta) ?? 0;
    this.clock.beginTrack(snapshot.position + age, snapshot.duration);
  }

  /**
   * The same track after a resync. A pause from the media session while the page was in the
   * background is told by nothing else, as a status never changes what plays.
   */
  private catchUp(snapshot: NativeSessionSnapshot, meta: EventMeta): void {
    if (!this.isActive || this.pendingLoad.isActive || this.clock.isRetired(meta)) return;
    const isAcknowledged = this.acknowledgesTransport(meta);
    if (!snapshot.hasTrack) {
      this.setBuffering(false);
      if (!isAcknowledged) return;
      this.transportTicket = null;
      this.clock.pendingPlay = false;
      if (this.clock.state !== "playing") return;
      this.clock.enter("paused");
      if (this.isLoaded) this._emit("pause");
      return;
    }
    if (snapshot.quality) this.setQuality(snapshot.quality);
    if (snapshot.duration > 0) this.clock.setLength(snapshot.duration);
    this.setBuffering(snapshot.phase === "buffering");
    if (this.trackReady) this.clock.accept(snapshot.position, snapshotAge(snapshot, meta));
    if (!isAcknowledged) return;
    this.transportTicket = null;
    this.takePlayState(snapshot.isPlaying);
  }

  /**
   * Never the play state (only as an attach begins): a status may be sent while the resume behind
   * it still waits, and would undo a play already shown and announce it twice.
   */
  private onStatus(status: EventOf<"syncStatus">, meta: EventMeta): void {
    const heldId = this.musicId;
    // Any other track would have the store's song shown over the last session's sound.
    if (this.attaching && !this.isAttachable(status.musicId, status.identity)) {
      this.statusWaits.settle(true);
      return;
    }
    if (!this.takeMusicId(status.musicId, this.adoptsNext || this.adoptsStatus)) return;

    const { clock } = this;
    const isOther = clock.isOtherEpoch(status.timelineEpoch);
    clock.holdEpoch(status.timelineEpoch);
    const isAdopted = !!status.musicId && status.musicId !== heldId;
    const age = positionAge(meta, status.isPlaying && !clock.buffering);
    if (isOther || isAdopted || this.isOtherTrack(status.identity)) {
      clock.beginTrack(status.position + (age ?? 0), status.duration);
    } else {
      clock.accept(status.position, age);
    }
    this.reportedMusicId = status.musicId;
    clock.taggedLength = status.musicInfo?.duration ?? 0;
    clock.setLength(status.duration);
    this.setQuality(status.quality);
    this.identity = status.identity ?? null;
    this.trackReady = true;
    if (this.attaching) this.takeInitialState(status.isPlaying);
    this.statusWaits.settle(true);
  }

  private takeInitialState(isPlaying: boolean): void {
    if (this.clock.state === "stopped") this.clock.enter(isPlaying ? "playing" : "paused");
  }

  private onTrackChanged(change: EventOf<"trackChanged">, meta: EventMeta): void {
    // A load asked for here is answered by its own `loadAudio`.
    // shortcut: the WASM backend never starts a track by itself; drop `isTauri()` if it ever does.
    if ((change.loadRequestId ?? null) !== null || !isTauri()) return;
    const { duration } = change.musicInfo;
    const position = change.musicInfo.position + (positionAge(meta, change.isPlaying) ?? 0);
    this.takeTrack({ ...change, position, duration }, meta);
  }

  /** The backend plays another track: this sound is that one from now on. */
  private takeTrack(change: BackendTrackStart, meta: EventMeta): void {
    // A refusal leaves the store on the old track while the backend plays the new one, which
    // nothing else would show.
    const refuse = (why: string): void =>
      logNative(
        "info",
        `[NativeRustSound] trackChanged not adopted (${why}): epoch ${change.timelineEpoch}, ` +
          `identity ${trackIdentityKey(change.identity) ?? "none"}, ` +
          `index ${change.currentPlayIndex}, held epoch ${this.clock.heldEpoch}`,
      );
    if (!this.isActive) return refuse("not the active controller");
    if (this.pendingLoad.isActive) {
      // Emitted after the backend took this load up (a skip from the OS cancelled the download),
      // it supersedes it; before that, it is about what the load replaces.
      if (!this.loadTicket?.acknowledgedBy(meta)) return refuse("own load pending");
      this.supersededLoad = true;
      this.pendingLoad.resolve();
    } else if (!this.isLoaded && !this.attaching) {
      // `load()` waits for its last status. Its `load` would now be for the old track.
      this.supersededLoad = true;
    }
    // Once per timeline, whatever repeats it.
    if (this.clock.heldEpoch === change.timelineEpoch) return refuse("epoch already adopted");
    this.adoptTrack(change, meta);
  }

  /** All of it from the one event: nothing is armed ahead, and nothing later tells it again. */
  private adoptTrack(change: BackendTrackStart, meta: EventMeta): void {
    const { clock } = this;
    this.advance.settle();
    this.adoptsStatus = false;
    this.setBuffering(false);
    this.adoptMusicId(change.musicId);
    // Repeat-one keeps the id, which is nothing to adopt.
    this.adoptsNext = false;
    clock.holdEpoch(change.timelineEpoch);
    clock.taggedLength = change.musicInfo?.duration ?? 0;
    this.setQuality(change.quality);
    this.identity = change.identity ?? null;
    this.reportedMusicId = this.musicId;
    this.trackReady = true;
    // Or every later play and pause of the OS would be taken for one before the load.
    this.isLoaded = true;
    if (this.acknowledgesTransport(meta)) {
      this.transportTicket = null;
      clock.pendingPlay = false;
      clock.state = change.isPlaying ? "playing" : "paused";
    }
    clock.beginTrack(change.position, change.duration);
    this._emit("trackchange", {
      timelineEpoch: change.timelineEpoch,
      identity: this.identity,
      musicId: this.musicId,
      playlistIndex: change.currentPlayIndex,
      position: clock.last,
      duration: clock.duration,
      isPlaying: clock.isPlaying,
    });
  }

  private onLoading({ loadRequestId }: EventOf<"loadingAudio">): void {
    if (!this.pendingLoad.matches(loadRequestId)) return;
    // The new load has a decoder of its own, and the old one's stall went with it.
    this.clock.buffering = false;
    this.advance.loading();
  }

  private onLoaded(load: EventOf<"loadAudio">): void {
    if (!this.pendingLoad.matches(load.loadRequestId)) return;
    if (!this.takeMusicId(load.musicId, this.adoptsNext)) return;
    this.clock.holdEpoch(load.timelineEpoch);
    this.clock.taggedLength = load.musicInfo.duration;
    this.clock.setLength(load.musicInfo.duration);
    this.setQuality(load.quality);
    this.identity = load.identity ?? null;
    this.trackReady = true;
    this.pendingLoad.resolve();
  }

  private onLoadError({ error, loadRequestId }: EventOf<"loadError">): void {
    if (!this.pendingLoad.matches(loadRequestId)) return;
    this.clock.pendingPlay = false;
    if (this.advance.pending) this.giveUpAdvance();
    else if (this.pendingLoad.isActive) this.pendingLoad.reject(new Error(error));
    else this._emit("loaderror", new Error(error));
  }

  private onBuffering({ musicId, isBuffering }: EventOf<"buffering">): void {
    if (!musicId || musicId === this.musicId) this.setBuffering(isBuffering);
  }

  private onPosition(
    { position, timelineEpoch, running }: EventOf<"playPosition">,
    meta: EventMeta,
  ): void {
    // Of another timeline, it belongs to a track whose load is right behind it.
    if (!this.trackReady || this.clock.isOtherEpoch(timelineEpoch)) return;
    this.clock.accept(position, positionAge(meta, !!running));
  }

  private onPlayStatus({ isPlaying }: EventOf<"playStatus">, meta: EventMeta): void {
    if (!this.trackReady || !this.acknowledgesTransport(meta) || this.clock.isRetired(meta)) return;
    this.takePlayState(isPlaying);
  }

  /** Whether the backend plays, by its own word. Announced only where the page does not know. */
  private takePlayState(isPlaying: boolean): void {
    const { clock } = this;
    const isNews = isPlaying !== (clock.state === "playing");
    clock.pendingPlay = false;
    if (!this.isLoaded) {
      // `load` finds it playing and starts the track once, or paused and leaves it.
      this.pausedDuringLoad = !isPlaying;
    } else if (!isNews) {
      clock.sync();
      return;
    }
    clock.enter(isPlaying ? "playing" : "paused");
    if (this.isLoaded) this._emit(isPlaying ? "play" : "pause");
  }

  private onPlayError({ error }: EventOf<"playError">, meta: EventMeta): void {
    if (this.clock.isRetired(meta)) return;
    const wasPlaying = this.clock.state === "playing";
    this.clock.pendingPlay = false;
    this.clock.enter("paused");
    if (wasPlaying) this._emit("pause");
    this._emit("playerror", new Error(error));
  }

  private onFinished({ musicId }: EventOf<"audioPlayFinished">, meta: EventMeta): void {
    // Its stamp is of the gap after the track, so one past it: only an older one is not ours.
    if (this.clock.isRetired(meta)) return;
    if (this.isActive && isNativePersonalFmActive()) {
      this.advance.beginRadio();
      this.adoptsNext = true;
      return;
    }
    this.clock.pendingPlay = false;
    if (musicId === this.musicId) {
      if (!this.isActive || !this.advance.isBackendOwned) return this.end();
      this.advance.begin();
      this.adoptsNext = true;
    } else if (this.isActive && (this.advance.pending || this.adoptsNext || this.adoptsStatus)) {
      this.adoptsNext = true;
      this.adoptsStatus = true;
      void this.requestStatusSync().then(() => {
        if (!this.destroyed) this.end();
      });
    }
  }

  private end(): void {
    this.clock.state = "ended";
    this.clock.set(this.clock.length);
    this._emit("end");
  }

  /** No advance came: the page moves on itself. */
  private giveUpAdvance(): void {
    this.advance.settle();
    this.adoptsNext = false;
    this.end();
  }

  private onSeekFailed({ requestId, position, error }: EventOf<"seekFailed">): void {
    if (!this.clock.rejectSeek(requestId)) return;
    if (IS_DEV)
      console.warn("[NativeRustSound] native seek failed", { requestId, position, error });
    void this.requestStatusSync(500);
  }

  private acknowledgesTransport(meta: EventMeta): boolean {
    return !this.transportTicket || this.transportTicket.acknowledgedBy(meta);
  }

  private setBuffering(value: boolean): void {
    if (this.clock.buffering === value) return;
    this.clock.buffering = value;
    this.clock.sync();
    this._emit(value ? "waiting" : "resumed");
  }

  private setQuality(quality: AudioQuality | null | undefined): void {
    const next = quality && (quality.sampleRate > 0 || quality.bitrate > 0) ? { ...quality } : null;
    if (!isSameQuality(this.quality.value, next)) this.quality.value = next;
  }

  // ── Which track ───────────────────────────────────────────────

  /**
   * Whether `identity` names another track than the backend was last known to hold. Needs nothing
   * armed ahead, as the backend reports a new track before anything here could be. Without an
   * identity on both sides it says nothing, and the ids decide.
   */
  private isOtherTrack(identity: TrackIdentity | null | undefined): boolean {
    return !!identity && !!this.identity && !sameTrackIdentity(identity, this.identity);
  }

  private isAttachable(musicId: string, identity?: TrackIdentity | null): boolean {
    if (!this.attachIdentity) return musicId === this.musicId;
    if (!sameTrackIdentity(identity, this.attachIdentity)) return false;
    this.adoptMusicId(musicId);
    return true;
  }

  /** Whether an event about `musicId` is this sound's, which it becomes where `adopts` says so. */
  private takeMusicId(musicId: string, adopts: boolean): boolean {
    if (!musicId || musicId === this.musicId) return true;
    if (adopts) this.adoptMusicId(musicId);
    return adopts;
  }

  private adoptMusicId(musicId: string): void {
    if (!musicId) return;
    this.musicId = musicId;
    this.adoptsNext = false;
    if (musicId.startsWith(LOCAL_ID)) this.path = musicId.slice(LOCAL_ID.length);
  }

  // ── The player's side ─────────────────────────────────────────

  playing(): boolean {
    return this.clock.isPlaying;
  }

  play(): this {
    if (this.isOver || this.clock.isPlaying) return this;
    this.clock.pendingPlay = true;
    this.transportTicket = this.send({ type: "resumeAudio" });
    this.showAhead("playing", "play");
    return this;
  }

  pause(): this {
    if (this.isOver) return this;
    this.clock.pendingPlay = false;
    this.transportTicket = this.send({ type: "pauseAudio" });
    this.showAhead("paused", "pause");
    return this;
  }

  stop(): this {
    if (this.isOver) return this;
    this.clock.pendingPlay = false;
    this.transportTicket = this.send({ type: "pauseAudio" });
    this.seekNow(0);
    this.showAhead("stopped", "pause");
    return this;
  }

  /** The app's backend is sure to follow; the web's may be refused by the browser. */
  private showAhead(state: BackendClock["state"], event: "play" | "pause"): void {
    if (!isTauri() || this.clock.state === state) return;
    this.clock.enter(state);
    this.emitSoon(event);
  }

  /** After the caller's `once`, which it registers right behind `play()`, `pause()` or `fade()`. */
  private emitSoon<E extends SoundEventType>(event: E, ...args: SoundEventMap[E]): void {
    queueMicrotask(() => {
      if (!this.destroyed) this._emit(event, ...args);
    });
  }

  seekTo(position: number): this {
    if (this.isOver) return this;
    this.seekNow(this.clock.clamp(position));
    // Queued behind the seek, so it reports the state the seek produced.
    if (isTauri()) setTimeout(() => void this.requestStatusSync(300), 0);
    return this;
  }

  private seekNow(position: number): void {
    const requestId = isTauri() ? newRequestId() : undefined;
    this.send({
      type: "seekAudio",
      position,
      expectedMusicId: this.musicId,
      ...(requestId !== undefined && { requestId }),
    });
    this.clock.set(position, true, requestId);
  }

  get position(): number {
    return this.clock.read();
  }

  duration(): number {
    return this.clock.duration;
  }

  get volume(): number {
    return this.level;
  }

  setVolume(volume: number): this {
    this.level = Math.max(0, Math.min(1, volume));
    if (!this.destroyed) this.send({ type: "setVolume", volume: this.level });
    return this;
  }

  /** At once: the backend has no ramp to offer. */
  fade(_from: number, to: number, _duration: number): this {
    this.setVolume(to);
    this.emitSoon("fade");
    return this;
  }

  isBuffering(): boolean {
    return this.clock.buffering;
  }

  isCurrentTrack(identity: TrackIdentity): boolean {
    return !this.pendingLoad.isActive && sameTrackIdentity(this.identity, identity);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  getAudioQuality(): AudioQuality | null {
    const quality = this.quality.value;
    return quality ? { ...quality } : null;
  }

  getSourceUrl(): string {
    return this.path;
  }

  attachedToExistingBackend(): boolean {
    return this.attached;
  }

  wasPausedByBackendDuringLoad(): boolean {
    return this.pausedDuringLoad;
  }

  requestStatusSync(timeoutMs = 500): Promise<boolean> {
    if (this.isOver) return Promise.resolve(false);
    const answer = this.statusWaits.wait(timeoutMs);
    this.send({ type: "syncStatus" });
    return answer;
  }

  getGainNode(): GainNode | null {
    return null;
  }

  async ensureAudioGraph(): Promise<boolean> {
    return false;
  }

  getEffectManager(): null {
    return null;
  }

  // ── Spectrum ──────────────────────────────────────────────────

  setAnalysisEnabled(enabled: boolean): void {
    if (this.destroyed || this.spectrum.analysisWanted === enabled) return;
    this.spectrum.analysisWanted = enabled;
    if (!enabled) {
      this.spectrum.clearFFT();
      this.spectrum.clearLow();
    }
    this.send({ type: "setAnalysis", enabled });
  }

  setFFTEnabled(enabled: boolean): void {
    if (this.destroyed || this.spectrum.fftWanted === enabled) return;
    this.spectrum.fftWanted = enabled;
    if (!enabled) this.spectrum.clearFFT();
    else if (this.isLoaded && this.clock.state === "playing") {
      this.spectrum.warnIfSilent(() => this.clock.state === "playing");
    }
    this.send({ type: "setFFT", enabled });
  }

  getFrequencyData(): Uint8Array<ArrayBuffer> {
    return this.spectrum.toBytes();
  }

  getFFTData(): Float32Array {
    return this.spectrum.fft;
  }

  getLowFrequencyVolume(): number {
    return this.spectrum.readLowVolume();
  }

  // ── What the backend plays next ───────────────────────────────

  isNativePlannerActive(): boolean {
    return this.advance.plannerActive;
  }

  getNativePlannerStatus(): NativePlannerStatus | null {
    return this.advance.planner;
  }

  /**
   * The whole playlist by identity: the backend can go to any track of it, and resolve its links
   * again, with no page running.
   */
  setNativeManifest(manifest: NativePlaybackManifest): CommandTicket | null {
    return this.isOver ? null : this.send({ type: "setNativeManifest", manifest });
  }

  clearNativeManifest(revision: number): void {
    if (!this.isOver) this.send({ type: "clearNativeManifest", revision });
  }

  setNativeResolverConfig(config: NativeResolverConfig): void {
    if (!this.isOver) this.send({ type: "setNativeResolverConfig", config });
  }

  /** Off for listen together, where only the server knows the next track; the manifest stays. */
  setNativePlannerEnabled(enabled: boolean): void {
    if (!this.isOver) this.send({ type: "setNativePlannerEnabled", enabled });
  }

  /**
   * Gives the backend the current track and the resolved ones after it, with their places in the
   * playlist as `origOrder`. Returns whether it has a next step in them: another song, or the same
   * again when not `windowed` (repeat-one, a list of one).
   */
  applyNativeQueueWindow(songs: SongData[], { windowed }: { windowed: boolean }): boolean {
    if (this.isOver || songs.length === 0) return false;
    this.send({ type: "setPlaylist", songs, windowed });
    this.advance.hasWindow = true;
    return songs.length > 1 || !windowed;
  }

  // ── The end ───────────────────────────────────────────────────

  /**
   * Stops for good and empties the backend's queue, so that a backend that outlives the page cannot
   * go on with songs the user has removed. The sound takes no other load after this.
   */
  clearPlaybackQueue(): void {
    if (this.isOver) return;
    this.cleared = true;
    this.advance.settle();
    this.advance.hasWindow = false;
    this.adoptsNext = false;
    this.adoptsStatus = false;
    this.trackReady = false;
    this.isLoaded = false;
    // A `load()` under way ends without a word.
    this.pendingLoad.resolve();
    this.statusWaits.settle(false);

    this.send({ type: "pauseAudio" });
    this.send({ type: "setPlaylist", songs: [], windowed: true });

    const { clock } = this;
    clock.pendingPlay = false;
    clock.state = "stopped";
    clock.length = 0;
    clock.taggedLength = 0;
    clock.reset(0, 0);
    this.reportedMusicId = "";
    this.setQuality(null);
    this.spectrum.clearFFT();
    this.spectrum.clearLow();
  }

  unload(): void {
    if (this.destroyed) return;
    const wasActive = this.isActive;
    this.destroyed = true;
    this.pendingLoad.drop();
    this.statusWaits.settle(false);
    this.advance.settle();
    this.advance.hasWindow = false;
    this.advance.plannerActive = false;
    this.identity = null;
    this.clock.forgetEpoch();
    this.clock.pendingPlay = false;
    this.clock.taggedLength = 0;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this._clearListeners();
    this.setQuality(null);
    this.spectrum.clearFFT();
    this.spectrum.clearLow();
    if (!wasActive) return;
    this.send({ type: "setFFT", enabled: false });
    this.send({ type: "setAnalysis", enabled: false });
    this.send(isTauri() ? { type: "pauseAudio" } : { type: "close" });
  }
}
