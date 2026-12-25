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
 * heartbeat); between two of them the time is the last anchor plus the wall clock.
 */
export function createBridgeClock(
  playing: () => { isPlaying: boolean; duration: number; songId: number | null },
) {
  let anchor = { time: 0, at: 0 };
  let lastSeq = 0;
  let lastSongId: number | null = null;
  let pendingSeek: { target: number; sentAt: number } | null = null;

  const isStale = ({ seq = 0 }: PlayerTimePayload) => seq > 0 && lastSeq > 0 && seq <= lastSeq;

  /** Where the anchor puts the song now: exact when the master stamped `sentAt`, plus its way here. */
  const arrivedAt = ({ currentTime, duration, isPlaying, sentAt }: PlayerTimePayload) => {
    let time = finite(currentTime) ? Math.max(0, currentTime) : 0;
    if (isPlaying && typeof sentAt === "number") {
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

  return {
    isStale,
    /** The anchor's time, or null when it must not move the view. */
    accept: (payload: PlayerTimePayload): number | null => {
      if (isStale(payload)) return null;
      const time = arrivedAt(payload);
      if (heldBySeek(payload, time)) return null;
      anchor = { time, at: Date.now() };
      if (payload.seq && payload.seq > 0) lastSeq = payload.seq;
      lastSongId = payload.songId ?? playing().songId ?? lastSongId;
      return time;
    },
    /** This window's own seek, shown before the main window answers. */
    seek: (time: number): number => {
      const { duration } = playing();
      const target = finite(time) ? Math.max(0, duration > 0 ? Math.min(time, duration) : time) : 0;
      const now = Date.now();
      anchor = { time: target, at: now };
      pendingSeek = { target, sentAt: now };
      return target;
    },
    /** The extrapolated time, once there has been an anchor. */
    now: (): number | null => {
      if (anchor.at <= 0) return null;
      const { isPlaying, duration } = playing();
      const time = anchor.time + (isPlaying ? (Date.now() - anchor.at) / 1_000 : 0);
      return Math.max(0, duration > 0 ? Math.min(time, duration) : time);
    },
    /** The accepted time outranks the one a state payload for the same song carries. */
    outranks: (songId: number | null) =>
      lastSeq > 0 && (songId === null || lastSongId === null || songId === lastSongId),
  };
}
