/** The main window's side of the other windows: tells them what plays, and takes their commands. */

import { watch } from "vue";
import { musicStore, settingStore, siteStore } from "@/store";
import { isWindows } from "../../app/platform";
import { getTauri, isTauri } from "../core/runtime";
import { windowManager } from "../window/manager";
import { followContentWindows, openContentWindows, setContentWindowOpen } from "./openWindows";
import {
  lyricPayload,
  mixTargetIndex,
  settingsPayload,
  shownTrack,
  statePayload,
  timePayload,
} from "./payloads";
import {
  PLAYER_COMMUNICATION_EVENTS as EVENTS,
  PLAYER_STATE_WINDOW_LABELS,
  type PlayerFullStatePayload,
} from "./types";

const noop = () => {};

const emit = (labels: readonly string[], event: string, payload: unknown): void => {
  for (const label of labels) getTauri()?.event.emitTo(label, event, payload).catch(noop);
};

/** The tray popup's acrylic takes a little of the cover's colour. Only Windows' takes one at all. */
const tintTrayPopup = (): void => {
  if (!isWindows) return;
  const color = siteStore().songPicColor?.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const [r, g, b] = [1, 2, 3].map((i) =>
    color ? Math.round(240 * 0.85 + Number(color[i]) * 0.15) : 240,
  );
  windowManager.setWindowEffectColor("tray-popup", r, g, b, 200).catch(noop);
};

export const broadcastPlayerState = (): void => {
  if (!isTauri()) return;
  emit(PLAYER_STATE_WINDOW_LABELS, EVENTS.state, statePayload());
  tintTrayPopup();
};

// The windows run on from the last time they were told (`bridgeClock.ts`), so they are told again
// only when that has gone wrong, and now and then against drift.
const HEARTBEAT_MS = 2_000;
/** Beyond this the time was sought, also while paused. */
const DRIFT_S = 0.25;
const MIN_GAP_MS = 30;

type SentTime = ReturnType<typeof timePayload>;
let lastTime: SentTime | null = null;

const isTimeNews = (time: SentTime, last: SentTime): boolean => {
  const elapsed = time.sentAt - last.sentAt;
  if (elapsed < MIN_GAP_MS) return false;
  const expected = last.currentTime + (last.isPlaying ? elapsed / 1000 : 0);
  return (
    elapsed >= HEARTBEAT_MS ||
    time.isPlaying !== last.isPlaying ||
    time.songId !== last.songId ||
    time.duration !== last.duration ||
    time.lyricIndex !== last.lyricIndex ||
    Math.abs(time.currentTime - expected) > DRIFT_S
  );
};

export const broadcastPlayerTime = (force = false): void => {
  if (!isTauri() || !openContentWindows().length) return;
  const time = timePayload();
  if (!force && lastTime && !isTimeNews(time, lastTime)) return;
  lastTime = time;
  emit(openContentWindows(), EVENTS.time, time);
};

export const broadcastPlayerLyrics = (): void => {
  if (!isTauri() || !openContentWindows().length) return;
  const lyric = lyricPayload();
  if (lyric) emit(openContentWindows(), EVENTS.lyric, lyric);
};

export const broadcastPlayerSettings = (): void => {
  if (!isTauri() || !openContentWindows().length) return;
  emit(openContentWindows(), EVENTS.settings, settingsPayload());
};

/** Everything at once, for a window that has just opened. */
const sendFullState = (label: string): void => {
  const payload: PlayerFullStatePayload = {
    state: statePayload(),
    time: timePayload(),
    lyric: lyricPayload(),
    settings: settingsPayload(),
  };
  emit([label], EVENTS.fullState, payload);
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

type Command = (payload: Record<string, unknown> | null | undefined) => void;

/** What the tray and the other windows can ask for, by the event that asks. */
const playerCommands = (seek: (time: number) => void): Record<string, Command> => {
  const music = musicStore();
  const setting = settingStore();
  const playPause = () => music.setPlayState(!music.getPlayState);
  const previous = () => music.setPlaySongIndex("prev");
  const next = () => music.setPlaySongIndex("next");
  const cyclePlayMode = () => {
    music.setPlaySongMode();
    broadcastPlayerState();
  };
  const like = async () => {
    const { song } = shownTrack();
    if (!song) return;
    await music.changeLikeList(song.id, !music.getSongIsLike(song.id));
    broadcastPlayerState();
  };
  return {
    "tray-play-pause": playPause,
    "tray-prev-track": previous,
    "tray-next-track": next,
    "tray-popup-opened": broadcastPlayerState,
    "tray-cycle-play-mode": cyclePlayMode,
    "tray-like-song": like,
    [EVENTS.slavePlayPause]: playPause,
    [EVENTS.slavePrevTrack]: previous,
    [EVENTS.slaveNextTrack]: next,
    [EVENTS.slaveCyclePlayMode]: cyclePlayMode,
    [EVENTS.slaveLikeSong]: like,
    [EVENTS.slaveSeek]: (payload) => {
      const time = payload?.time;
      // Through a mix the windows run on B's clock, which A cannot be sought on: drop it.
      if (typeof time === "number" && mixTargetIndex() < 0) seek(time);
    },
    [EVENTS.slaveVolume]: (payload) => {
      const volume = payload?.volume;
      if (typeof volume === "number") music.persistData.playVolume = clamp(volume, 0, 1);
    },
    [EVENTS.slaveSetLyricsFontSize]: (payload) => {
      const size = payload?.size;
      if (typeof size !== "number") return;
      setting.lyricsFontSize = clamp(size, 2, 6);
      broadcastPlayerSettings();
    },
    [EVENTS.slaveSetDesktopLyricsFontSizeOffset]: (payload) => {
      const offset = payload?.offset;
      if (typeof offset !== "number" || !Number.isFinite(offset)) return;
      setting.desktopLyricsFontSizeOffset = clamp(offset, -20, 40);
    },
    [EVENTS.slaveReady]: (payload) => {
      const label = payload?.label;
      if (typeof label !== "string") return;
      setContentWindowOpen(label, true);
      sendFullState(label);
    },
  };
};

let hasStarted = false;

export const setupMainPlayerCommunication = async (options: {
  seek: (time: number) => void;
}): Promise<void> => {
  const tauri = getTauri();
  if (!tauri || hasStarted) return;
  hasStarted = true;

  // The other windows switch to an AutoMix's incoming song as soon as it is heard.
  watch(mixTargetIndex, () => {
    broadcastPlayerState();
    broadcastPlayerTime(true);
  });
  const commands = Object.entries(playerCommands(options.seek));
  await Promise.all(
    commands.map(([event, run]) =>
      tauri.event.listen<Parameters<Command>[0]>(event, ({ payload }) => run(payload)),
    ),
  );
  await followContentWindows(sendFullState);
};
