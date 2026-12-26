import type { EventMeta } from "@gmplayer/audio-protocol";
import { AudioTimelineSync } from "@gmplayer/audio-protocol/timeline";
import { isTauri } from "../../../tauri/core/runtime";

/**
 * How long ago a reported position was true, in seconds: 0 if it does not run, undefined if the
 * backend does not say when it was. A hidden or busy page hears of it late.
 */
export const positionAge = ({ at }: EventMeta, isRunning: boolean): number | undefined => {
  if (!at) return undefined;
  return isRunning ? Math.max(0, Date.now() - at) / 1_000 : 0;
};

/**
 * What a backend sound is doing and where it is. The backend only reports its position now and
 * then: between its anchors the position runs on here, for as long as the state says it plays.
 */
export class BackendClock {
  state: "stopped" | "playing" | "paused" | "ended" = "stopped";
  /** Play was asked for, and the backend has not answered yet. */
  pendingPlay = false;
  /** Held for a download that fell behind. Not a pause: the user still wants to play. */
  buffering = false;
  /** The track's length as a load or a status told it. */
  length = 0;
  /** The same from the track's metadata, which comes first. */
  taggedLength = 0;
  /** Where the clock was last set or read. */
  last = 0;
  /**
   * The backend timeline this clock is anchored to. The backend bumps it only where playback
   * restarts from a new source, which tells a stale packet of the same track from a new track's
   * start: judged by its size, a new track's `0` was refused as a rewind, and the clock ran on
   * with the old track's time. Null until the first event that carries one.
   */
  private epoch: number | null = null;
  private readonly timeline = new AudioTimelineSync();

  /**
   * Zero is no answer, so it never wins: metadata comes empty whenever the backend republishes
   * between tracks, and the page then showed 0:00 in all under a position that kept running.
   */
  get duration(): number {
    return this.taggedLength > 0 ? this.taggedLength : this.length;
  }

  get isPlaying(): boolean {
    return this.state === "playing" || this.pendingPlay;
  }

  enter(state: BackendClock["state"]): void {
    this.state = state;
    this.sync();
  }

  sync(): void {
    this.timeline.setDuration(this.duration);
    this.timeline.setPlaybackState(this.state === "playing" && !this.buffering, this.pendingPlay);
  }

  clamp(position: number): number {
    if (!Number.isFinite(position) || position <= 0) return 0;
    const { duration } = this;
    return duration > 0 ? Math.min(position, duration) : position;
  }

  private apply(position: number): number {
    return (this.last = this.clamp(position));
  }

  read(): number {
    this.sync();
    return (this.last = this.timeline.readPosition());
  }

  /** `guardSeek`: packets on their way still describe the time before the seek. */
  set(position: number, guardSeek = false, requestId?: number): void {
    this.sync();
    const atomicSeek = requestId !== undefined && isTauri();
    this.apply(this.timeline.setLocalPosition(position, { guardSeek, requestId, atomicSeek }));
  }

  /** A position the backend reports on this timeline, true `age` seconds ago (`positionAge`). */
  accept(position: number, age?: number): void {
    this.sync();
    this.apply(this.timeline.acceptIncomingPosition(this.clamp(position), age));
  }

  /**
   * Anchors the clock on a track the backend has just loaded, at its word: what guards a position
   * within a track means nothing across two.
   */
  beginTrack(position: number, duration: number): void {
    const known = duration > 0 ? duration : this.duration;
    if (known > 0) this.length = known;
    this.sync();
    this.apply(
      known > 0 ? this.timeline.beginTrack(position, known) : this.timeline.beginTrack(position),
    );
  }

  setLength(length: number): void {
    this.length = length;
    this.timeline.setDuration(length);
  }

  commitSeek(requestId: number | null | undefined, position: number): void {
    this.sync();
    const committed = this.timeline.commitSeek(requestId, position);
    if (committed !== null) this.apply(committed);
  }

  /** Whether the seek that failed is the one waited for. */
  rejectSeek(requestId: number | null | undefined): boolean {
    this.sync();
    return this.timeline.rejectSeek(requestId);
  }

  reset(position: number, duration?: number): void {
    this.timeline.reset(position, duration);
  }

  get heldEpoch(): number | null {
    return this.epoch;
  }

  /**
   * Whether `epoch` is of another timeline than the one held. Holding it is a step of its own
   * (`holdEpoch`): the event may still be refused, and its track's positions with it. The first
   * one seen is not a change, as nothing was held.
   */
  isOtherEpoch(epoch: number | undefined): boolean {
    return Number.isFinite(epoch) && this.epoch !== null && this.epoch !== epoch;
  }

  holdEpoch(epoch: number | undefined): void {
    if (Number.isFinite(epoch)) this.epoch = epoch!;
  }

  /** Whether an event is about a track already moved past. */
  isRetired(meta: EventMeta): boolean {
    return this.epoch !== null && meta.epoch < this.epoch;
  }

  forgetEpoch(): void {
    this.epoch = null;
  }
}
