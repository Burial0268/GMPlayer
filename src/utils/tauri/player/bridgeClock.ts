import type { PlayerTimePayload } from "./types";

/** Max believable anchor delivery latency — beyond this, treat `sentAt` as
 * unusable (clock skew / resumed-from-freeze burst) and use arrival time. */
const MAX_ANCHOR_LATENCY_MS = 2_000;
// Optimistic seek hold: slave seeks travel over IPC to the main window, so ticks from the
// pre-seek anchor would snap MiniLyricPlayer / MiniProgress backwards before the reply lands.
const SEEK_HOLD_MS = 1200;
const SEEK_REACHED_SEC = 2.5;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Another window's playback clock. The master sends sparse anchors (discontinuities plus a slow
 * heartbeat); between two of them the time is the last anchor plus the wall clock, if that anchor
 * says the time runs. Nothing else moves or stops it: a play state told by itself says what is
 * wanted, and comes ahead of the anchor that goes with it.
 */
export function createBridgeClock(shown: () => { duration: number; songId: number | null }) {
  let anchor = { time: 0, at: 0, isRunning: false };
  let lastSeq = 0;
  let lastSongId: number | null = null;
  let pendingSeek: { target: number; sentAt: number } | null = null;

  const isStale = ({ seq = 0 }: PlayerTimePayload) => seq > 0 && lastSeq > 0 && seq <= lastSeq;

  const runs = ({ isRunning, isPlaying }: PlayerTimePayload) =>
    isRunning ?? isPlaying ?? anchor.isRunning;

  /** Where the anchor puts the song now: exact when the master stamped `sentAt`, plus its way here. */
  const arrivedAt = (payload: PlayerTimePayload) => {
    const { currentTime, duration, sentAt } = payload;
    let time = finite(currentTime) ? Math.max(0, currentTime) : 0;
    if (runs(payload) && typeof sentAt === "number") {
      const latency = Date.now() - sentAt;
      if (latency > 0 && latency <= MAX_ANCHOR_LATENCY_MS) time += latency / 1_000;
    }
    return finite(duration) && duration > 0 ? Math.min(time, duration) : time;
  };

  /** Whether an anchor taken before this window's own seek would throw the view back. */
  const heldBySeek = ({ songId, sentAt }: PlayerTimePayload, time: number) => {
    if (!pendingSeek) return false;
    const songChanged = typeof songId === "number" && lastSongId !== null && songId !== lastSongId;
    const reached =
      (typeof sentAt !== "number" || sentAt >= pendingSeek.sentAt) &&
      Math.abs(time - pendingSeek.target) <= SEEK_REACHED_SEC;
    const expired = Date.now() > pendingSeek.sentAt + SEEK_HOLD_MS;
    if (!songChanged && !reached && !expired) return true;
    pendingSeek = null;
    return false;
  };

  /** The extrapolated time, once there has been an anchor. */
  const now = (): number | null => {
    if (anchor.at <= 0) return null;
    const { duration } = shown();
    const time = anchor.time + (anchor.isRunning ? (Date.now() - anchor.at) / 1_000 : 0);
    return Math.max(0, duration > 0 ? Math.min(time, duration) : time);
  };

  return {
    isStale,
    /** The anchor's time, or null when it must not move the view. */
    accept: (payload: PlayerTimePayload): number | null => {
      if (isStale(payload)) return null;
      const time = arrivedAt(payload);
      if (heldBySeek(payload, time)) {
        // The sought time stands, but not that it runs: a pause is told once.
        anchor = { time: now() ?? 0, at: Date.now(), isRunning: runs(payload) };
        return null;
      }
      anchor = { time, at: Date.now(), isRunning: runs(payload) };
      if (payload.seq && payload.seq > 0) lastSeq = payload.seq;
      lastSongId = payload.songId ?? shown().songId ?? lastSongId;
      return time;
    },
    /** This window's own seek, shown before the main window answers. */
    seek: (time: number): number => {
      const { duration } = shown();
      const target = finite(time) ? Math.max(0, duration > 0 ? Math.min(time, duration) : time) : 0;
      const sentAt = Date.now();
      anchor = { ...anchor, time: target, at: sentAt };
      pendingSeek = { target, sentAt };
      return target;
    },
    isRunning: () => anchor.isRunning,
    now,
    /** The accepted time outranks the one a state payload for the same song carries. */
    outranks: (songId: number | null) =>
      lastSeq > 0 && (songId === null || lastSongId === null || songId === lastSongId),
  };
}
