import { isScrobbleUploadAccepted, songScrobble, submitSongPlayState } from "@/api/song";
import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import useSettingDataStore from "@/store/settingData";
import useUserDataStore from "@/store/userData";
import { createNeteasePlaybackSessionId } from "../../ncm/neteaseClient";
import { isNativeAudioBackendAvailable } from "../../tauri/audio/backendRuntime";
import { logNative } from "../../tauri/core/nativeLog";

const IS_DEV = import.meta.env?.DEV ?? false;
const DELAY_MS = 3000;
const DUPLICATE_GUARD_MS = 10000;

const RELAY_PLAY_MODES = {
  normal: "list_loop",
  random: "shuffle",
  single: "single_loop",
} as const;

let timer: ReturnType<typeof setTimeout> | null = null;
let pendingKey: string | null = null;
let reported = { key: "", at: 0 };
let session: { key: string; id: string } | null = null;

const sessionIdFor = (key: string): string => {
  if (session?.key !== key) session = { key, id: createNeteasePlaybackSessionId() };
  return session.id;
};

// Once per track: the only record of whether Netease accepted a listen (`console` never reaches
// GMPlayer.log, and a rejection is not an HTTP error).
const log = (level: "info" | "warn", message: string, detail?: unknown): void => {
  const suffix = detail === undefined ? "" : `: ${JSON.stringify(detail)?.slice(0, 600)}`;
  logNative(level, `[scrobble] ${message}${suffix}`);
  if (IS_DEV) console[level === "warn" ? "warn" : "log"](`[scrobble] ${message}`, detail ?? "");
};

// Both reports go as the PC client, like every request to the deployed API
// (`neteaseRemoteIdentity`, added in `ncm/request`).
const submitPlayState = async (music: MusicStore, songId: number, key: string): Promise<void> => {
  try {
    const res = await submitSongPlayState(songId, {
      sessionId: sessionIdFor(key),
      progress: Math.max(0, Math.round(music.getPlaySongPlaybackCurrentTime())),
      playMode: RELAY_PLAY_MODES[music.persistData.playSongMode],
      type: "song",
    });
    if (res?.code !== 200) log("warn", `play state for ${songId} rejected`, res);
  } catch (err) {
    log("warn", `play state for ${songId} failed`, String(err));
  }
};

const submitListen = async (
  music: MusicStore,
  songId: number,
  sourceId: number,
  key: string,
  reason: string,
): Promise<void> => {
  // scrobble_v1 requires a positive playback time.
  const seconds = Math.round(Number(music.getPlaySongTime?.duration) || 0);
  if (seconds <= 0) {
    log("warn", `${songId} skipped (${reason}): duration unknown`);
    return;
  }
  const song = music.getPlaySongData;
  try {
    const res = await songScrobble(songId, sourceId, seconds, {
      name: song?.name,
      artist: song?.artist
        ?.map((artist: { name?: string }) => artist.name)
        .filter(Boolean)
        .join("/"),
      level: useSettingDataStore().songLevel,
    });
    if (!isScrobbleUploadAccepted(res)) {
      log("warn", `${songId} rejected (${reason})`, res);
      return;
    }
    reported = { key, at: Date.now() };
    log("info", `${songId} NCBL PLV/PLD uploaded (${reason}, ${seconds}s)`);
  } catch (err) {
    log("warn", `${songId} failed (${reason})`, String(err));
  }
};

/** Tells Netease the current song is being listened to, once it has been for three seconds. */
export const scheduleListenReport = (reason: string): void => {
  // On Tauri the app reports every track the backend starts (`src-tauri/src/ncm/reports.rs`),
  // including the ones it advances to while this page is frozen; reporting here too would count
  // them twice. What is left is the web build, which is always the deployed API.
  if (isNativeAudioBackendAvailable()) return;
  const music = useMusicDataStore();
  const songId = Number(music.getPlaySongData?.id);
  const sourceId = Number(music.getPlaySongData?.sourceId || 0);

  // Deliberately positive-only, unlike the identity checks: this reports a play
  // to the *Netease account*, and a local file has no id there.
  if (!useUserDataStore().userLogin || !Number.isFinite(songId) || songId <= 0) return;

  const key = `${music.persistData.playSongIndex}:${songId}:${sourceId}`;
  if (pendingKey === key) return;
  if (reported.key === key && Date.now() - reported.at < DUPLICATE_GUARD_MS) return;

  if (timer) clearTimeout(timer);
  pendingKey = key;
  timer = setTimeout(() => {
    pendingKey = null;
    // 仅当当前曲目仍是计划打卡的曲目时才上报
    if (Number(music.getPlaySongData?.id) !== songId) return;
    void submitPlayState(music, songId, key);
    void submitListen(music, songId, sourceId, key, reason);
  }, DELAY_MS);
};
