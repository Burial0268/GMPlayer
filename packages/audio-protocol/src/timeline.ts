/**
 * Playback timeline reconciliation.
 *
 * Pure logic — no Tauri, no DOM. Shared by the native and web-backed
 * transports so both resolve the same race: a seek moves the UI clock
 * immediately, but position packets already in flight still describe the
 * pre-seek timeline and must not be allowed to rewind it.
 */

const DEFAULT_SEEK_POSITION_GUARD_MS = 2500;
const DEFAULT_ATOMIC_SEEK_GUARD_MS = 5000;
const DEFAULT_SEEK_POSITION_ACCEPT_EPSILON_SECONDS = 0.35;
const DEFAULT_SEEK_POSITION_FORWARD_TOLERANCE_SECONDS = 0.2;
const DEFAULT_SMOOTHING_BACKSTEP_TOLERANCE_SECONDS = 0.2;

export interface AudioTimelineSyncOptions {
  seekGuardMs?: number;
  atomicSeekGuardMs?: number;
  acceptEpsilonSeconds?: number;
  forwardToleranceSeconds?: number;
  smoothingBackstepToleranceSeconds?: number;
  nowMs?: () => number;
}

export interface AudioTimelineSetPositionOptions {
  guardSeek?: boolean;
  requestId?: number;
  atomicSeek?: boolean;
}

interface AudioTimelineSeekAnchor {
  position: number;
  previousPosition: number;
  requestedAt: number;
  guardUntil: number;
  requestId?: number;
  atomicSeek: boolean;
}

/**
 * Small, allocation-light timeline reconciler shared by native and web-backed
 * transports. It keeps the UI clock optimistic after seeks, rejects delayed
 * backend position packets that belong to the pre-seek timeline, and smooths
 * tiny heartbeat regressions without hiding real backwards seeks.
 */
export class AudioTimelineSync {
  private _position = 0;
  private _duration = 0;
  private _isPlaying = false;
  private _pendingPlayCommand = false;
  private _lastPositionEvent: { position: number; receivedAt: number } | null = null;
  private _smoothedPosition: number | null = null;
  private _pendingSeekAnchor: AudioTimelineSeekAnchor | null = null;
  // Whether the backend's clock has been seen advancing since this clock started running. Until
  // then the local clock is a guess (an optimistic play, a new track still prebuffering), so the
  // backend's packets are taken as they are, behind or not: refusing them as stale, as the backstep
  // guard does, kept the guess's lead for the whole track — lyrics ahead until the next seek.
  private _backendClockSeen = false;
  private _lastIncomingPosition: number | null = null;

  private readonly _seekGuardMs: number;
  private readonly _atomicSeekGuardMs: number;
  private readonly _acceptEpsilonSeconds: number;
  private readonly _forwardToleranceSeconds: number;
  private readonly _smoothingBackstepToleranceSeconds: number;
  private readonly _nowMs: () => number;

  constructor(options: AudioTimelineSyncOptions = {}) {
    this._seekGuardMs = options.seekGuardMs ?? DEFAULT_SEEK_POSITION_GUARD_MS;
    this._atomicSeekGuardMs = options.atomicSeekGuardMs ?? DEFAULT_ATOMIC_SEEK_GUARD_MS;
    this._acceptEpsilonSeconds =
      options.acceptEpsilonSeconds ?? DEFAULT_SEEK_POSITION_ACCEPT_EPSILON_SECONDS;
    this._forwardToleranceSeconds =
      options.forwardToleranceSeconds ?? DEFAULT_SEEK_POSITION_FORWARD_TOLERANCE_SECONDS;
    this._smoothingBackstepToleranceSeconds =
      options.smoothingBackstepToleranceSeconds ?? DEFAULT_SMOOTHING_BACKSTEP_TOLERANCE_SECONDS;
    this._nowMs = options.nowMs ?? (() => Date.now());
  }

  get position(): number {
    return this._position;
  }

  get duration(): number {
    return this._duration;
  }

  setDuration(duration: number): void {
    this._duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (this._duration > 0 && this._position > this._duration) {
      this.setLocalPosition(this._duration);
    }
  }

  reset(position = 0, duration = this._duration): void {
    this._duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    this._pendingSeekAnchor = null;
    this._pendingPlayCommand = false;
    this._isPlaying = false;
    this._forgetBackendClock();
    this.reanchor(position);
  }

  /**
   * Adopt the backend's anchor for a track it has just loaded.
   *
   * Every other guard on this type is an *intra-track* heuristic: the seek
   * anchor rejects packets that describe the pre-seek timeline, and
   * `_applyAcceptedPosition`'s backstep tolerance refuses a rewind nothing
   * asked for. Neither means anything across a track boundary — a fresh track
   * legitimately starts behind the one it replaced, which as a position packet
   * is indistinguishable from a stale one, so it was rejected and the clock
   * kept extrapolating the *previous* track's elapsed time into the new one.
   *
   * Unlike `reset` this keeps the playback state: the track changed, the
   * transport did not.
   */
  beginTrack(position: number, duration = this._duration): number {
    this._duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    this._pendingSeekAnchor = null;
    this._forgetBackendClock();
    this.reanchor(position);
    return this._position;
  }

  setPlaybackState(isPlaying: boolean, pendingPlayCommand = false): void {
    const changed =
      this._isPlaying !== isPlaying || this._pendingPlayCommand !== pendingPlayCommand;
    // Up to now by the old state: a hidden page last read it a second or more ago.
    if (changed) this.readPosition();
    if (isPlaying && !this._isPlaying) this._forgetBackendClock();
    this._isPlaying = isPlaying;
    this._pendingPlayCommand = pendingPlayCommand;
    if (changed) this.reanchor();
  }

  setPendingPlayCommand(pendingPlayCommand: boolean): void {
    this.setPlaybackState(this._isPlaying, pendingPlayCommand);
  }

  reanchor(position = this._position): void {
    const nextPosition = this._normalizePosition(position);
    const now = this._nowMs();
    this._position = nextPosition;
    this._lastPositionEvent = { position: nextPosition, receivedAt: now };
    this._smoothedPosition = nextPosition;
  }

  setLocalPosition(position: number, options: AudioTimelineSetPositionOptions = {}): number {
    const now = this._nowMs();
    const nextPosition = this._normalizePosition(position);
    const previousPosition = this._position;

    this._position = nextPosition;
    this._lastPositionEvent = { position: nextPosition, receivedAt: now };
    this._smoothedPosition = nextPosition;

    if (options.guardSeek) {
      const atomicSeek = options.atomicSeek === true;
      // Forget the pre-seek incoming packet so a forward seek target cannot falsely flip
      // `_backendClockSeen` by comparing `target > preSeekPosition`.
      this._lastIncomingPosition = null;
      this._pendingSeekAnchor = {
        position: nextPosition,
        previousPosition,
        requestedAt: now,
        guardUntil: now + (atomicSeek ? this._atomicSeekGuardMs : this._seekGuardMs),
        requestId: options.requestId,
        atomicSeek,
      };
    } else {
      this._pendingSeekAnchor = null;
    }

    return nextPosition;
  }

  /**
   * `ageSeconds` is how long ago the backend was there, 0 if it stands there. With it the position
   * is the backend's word for now, and wins. Without it a packet may be old, and is guarded.
   */
  acceptIncomingPosition(position: number, ageSeconds?: number): number {
    const now = this._nowMs();
    const nextPosition = this._normalizePosition(position + (ageSeconds ?? 0));
    const anchor = this._pendingSeekAnchor;

    if (anchor) {
      if (now >= anchor.guardUntil) {
        this._pendingSeekAnchor = null;
      } else {
        const expected = this._expectedAnchorPosition(anchor, now);
        if (this._isStaleAgainstSeek(anchor, nextPosition, expected)) {
          return this._position;
        }

        // Accepting a packet at the seek target proves the backend has moved to this timeline
        // position; re-enable backstep protection immediately so a delayed pre-seek packet
        // cannot rewind the clock during the 1-2 s before the next advancing heartbeat.
        this._backendClockSeen = true;
        this._applyAcceptedPosition(nextPosition, now, true);
        if (!anchor.atomicSeek || Math.abs(nextPosition - expected) <= this._acceptEpsilonSeconds) {
          this._pendingSeekAnchor = null;
        }
        return this._position;
      }
    }

    if (ageSeconds === undefined) this._applyAcceptedPosition(nextPosition, now);
    else this._adoptPosition(nextPosition, now);
    return this._position;
  }

  commitSeek(requestId: number | null | undefined, position: number): number | null {
    const anchor = this._pendingSeekAnchor;
    if (!this._matchesSeekRequest(requestId)) return null;
    return this.setLocalPosition(position, {
      guardSeek: true,
      requestId: anchor?.requestId,
      atomicSeek: anchor?.atomicSeek,
    });
  }

  rejectSeek(requestId: number | null | undefined): boolean {
    if (!this._matchesSeekRequest(requestId)) return false;
    this._pendingSeekAnchor = null;
    return true;
  }

  readPosition(): number {
    if (this._isPlaying && this._lastPositionEvent) {
      const elapsed = (this._nowMs() - this._lastPositionEvent.receivedAt) / 1000;
      const extrapolated = this._lastPositionEvent.position + Math.max(0, elapsed);
      const clamped = this._duration > 0 ? Math.min(extrapolated, this._duration) : extrapolated;
      const position = this._smoothExtrapolatedPosition(clamped);
      this._position = position;
      return position;
    }

    this._smoothedPosition = this._position;
    return this._position;
  }

  private _applyAcceptedPosition(position: number, now: number, allowBackstep = false): void {
    let nextPosition = position;
    const previousIncoming = this._lastIncomingPosition;
    this._lastIncomingPosition = position;
    if (!this._backendClockSeen) {
      this._backendClockSeen = previousIncoming !== null && position > previousIncoming;
      allowBackstep = true;
    }

    if (!allowBackstep && this._isPlaying && this._position > 0 && position < this._position) {
      const backstep = this._position - position;
      // Stale: the clock runs on from the anchor it has.
      if (backstep > this._smoothingBackstepToleranceSeconds) return;
      nextPosition = this._position;
    }

    this._position = nextPosition;
    this._lastPositionEvent = { position: nextPosition, receivedAt: now };
    this._smoothedPosition = nextPosition;
  }

  /** A step back within the tolerance is waited out (`readPosition`), a larger one is taken. */
  private _adoptPosition(position: number, now: number): void {
    this.readPosition();
    this._lastPositionEvent = { position, receivedAt: now };
    if (!this._isPlaying) this._position = position;
    this.readPosition();
  }

  private _forgetBackendClock(): void {
    this._backendClockSeen = false;
    this._lastIncomingPosition = null;
  }

  private _isStaleAgainstSeek(
    anchor: AudioTimelineSeekAnchor,
    position: number,
    expected: number,
  ): boolean {
    const forwardSeek = anchor.position >= anchor.previousPosition;
    if (forwardSeek) {
      if (position < anchor.position - this._forwardToleranceSeconds) return true;
      return position > expected + this._acceptEpsilonSeconds;
    }

    if (position > anchor.position + this._acceptEpsilonSeconds) return true;
    return position < expected - this._acceptEpsilonSeconds;
  }

  private _expectedAnchorPosition(anchor: AudioTimelineSeekAnchor, now: number): number {
    if (!this._isPlaying && !this._pendingPlayCommand) return anchor.position;
    const elapsed = Math.max(0, (now - anchor.requestedAt) / 1000);
    const expected = anchor.position + elapsed;
    return this._duration > 0 ? Math.min(expected, this._duration) : expected;
  }

  private _matchesSeekRequest(requestId: number | null | undefined): boolean {
    const anchor = this._pendingSeekAnchor;
    if (anchor?.requestId !== undefined) return requestId === anchor.requestId;
    return requestId === undefined || requestId === null;
  }

  private _normalizePosition(position: number): number {
    if (!Number.isFinite(position) || position <= 0) return 0;
    return this._duration > 0 ? Math.min(position, this._duration) : position;
  }

  private _smoothExtrapolatedPosition(extrapolated: number): number {
    const last = this._smoothedPosition;
    if (
      last !== null &&
      extrapolated < last &&
      extrapolated >= last - this._smoothingBackstepToleranceSeconds
    ) {
      return last;
    }
    this._smoothedPosition = extrapolated;
    return extrapolated;
  }
}
