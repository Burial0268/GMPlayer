import { tGlobal } from "@/locale";
import useMusicDataStore from "@/store/musicData";
import { getAutoMixEngine } from "../AutoMix/AutoMixService";
import { BufferedSound } from "../sound/BufferedSound";
import { SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { applyCover, followSound, preloadNext, recordPlay, unfollowSound } from "./current";
import { stopClock } from "./clock";
import { scheduleListenReport } from "./listenReport";
import { clearRetries, SoundLoad } from "./load";
import { updateMediaSession } from "./mediaSession";
import { checkpointPosition } from "./position";
import { fadePlayOrPause } from "./transport";

const IS_DEV = import.meta.env?.DEV ?? false;

const showPlayError = (): void => {
  window.$message.error(tGlobal("runtime.songPlayError"));
  console.error(tGlobal("runtime.songPlayError"));
};

/** During an AutoMix the outgoing sound pauses and resumes on its own: none of that is the user's. */
const isMixing = (event: string): boolean => {
  if (!getAutoMixEngine().isCrossfading()) return false;
  if (IS_DEV) console.log(`[web sound] ${event} ignored during AutoMix crossfade`);
  return true;
};

const onLoad = (load: SoundLoad): void => {
  load.stopTimeout();
  if (load.discardIfStale()) return;
  const { music, sound, songId } = load;
  music.loadingStage = "idle";
  if (IS_DEV) console.log(`首次缓冲完成：${songId}`);
  if (load.remembers) {
    const time = load.resumedTime();
    if (time.currentTime > 0) {
      sound.seekTo(time.currentTime);
      music.setPlaySongTime(time);
    }
  } else {
    music.resetPlaySongTime();
  }
  // 取消加载状态
  music.playingSongId = songId;
  music.isLoadingSong = false;
  clearRetries(songId);
  scheduleListenReport("load");
};

const onPlay = (load: SoundLoad): void => {
  if (isMixing("play")) return;
  const { music, sound, songId } = load;
  stopClock();
  const song = music.getPlaySongData;
  if (!Object.keys(song).length) {
    window.$message.error(tGlobal("runtime.songLoadError"));
    return;
  }
  clearRetries(songId);
  music.playingSongId = songId;
  music.setPlayState(true);
  updateMediaSession(music);
  preloadNext(music);
  if (song.id) getAutoMixEngine().onTrackStarted(sound, song.id);
  recordPlay(music, song);
  followSound(sound, music);
};

const onPause = ({ music, sound }: SoundLoad): void => {
  if (isMixing("pause")) return;
  checkpointPosition(sound, music);
  unfollowSound();
  music.setPlayState(false);
  // 更改页面标题
  window.$setSiteTitle("");
};

const onEnd = ({ music }: SoundLoad): void => {
  unfollowSound();
  // If AutoMix handled the transition, don't trigger next song again
  if (!getAutoMixEngine().isCrossfading()) music.setPlaySongIndex("next");
};

const onLoadError = (load: SoundLoad): void => {
  load.stopTimeout();
  if (load.discardIfStale()) return;
  const { music } = load;
  music.loadingStage = "error";
  if (load.retry()) return;
  showPlayError();
  music.setPlayState(false);
  window.$message.error(tGlobal("runtime.songLoadTest"), { closable: true, duration: 0 });
  music.isLoadingSong = false;
};

const onPlayError = (load: SoundLoad): void => {
  load.stopTimeout();
  if (load.discardIfStale()) return;
  const { music } = load;
  music.loadingStage = "error";
  showPlayError();
  music.setPlayState(false);
  music.isLoadingSong = false;
};

/** Plays `src` in the browser: the one already preloaded, or a new download. */
export const startWebSound = (
  src: string,
  autoPlay: boolean,
  preloaded: BufferedSound | undefined,
  songId: number | undefined,
  attempt: number,
): ISound => {
  const volume = useMusicDataStore().persistData.playVolume;
  const sound = preloaded ?? new BufferedSound({ src: [src], preload: true, volume });
  // A preloaded sound was made silent.
  if (preloaded) sound.setVolume(volume);
  const load = new SoundLoad(sound, songId, attempt);
  const { music } = load;
  SoundManager.setCurrentSound(sound, load.songId);
  if (preloaded) music.playingSongId = load.songId;
  // Mark the loading stage so the UI can show "Buffering…" instead of a generic spinner.
  music.loadingStage = "buffering";
  applyCover(music.getPlaySongData);

  if (load.savedPosition > 0) {
    sound.seekTo(load.savedPosition);
    music.setPlaySongTime({ currentTime: load.savedPosition, duration: load.savedDuration });
  } else if (!load.remembers) {
    music.resetPlaySongTime();
  }
  if (autoPlay) fadePlayOrPause(sound, "play", volume);
  load.startTimeout();

  // A sound that is no longer the player's (AutoMix moved on to another) must not touch the
  // state, the clock or the analysis of the one that is.
  const whileActive = (handle: (load: SoundLoad) => void) => () => {
    if (load.isRequested() && SoundManager.isCurrentSoundForSong(sound, load.songId)) handle(load);
  };
  sound.once("load", () => onLoad(load));
  sound.on("play", whileActive(onPlay));
  sound.on("pause", whileActive(onPause));
  sound.on("end", whileActive(onEnd));
  sound.on("loaderror", () => onLoadError(load));
  sound.on("playerror", () => onPlayError(load));
  // Stalled: network issue while buffering → surface it in the UI.
  sound.on(
    "stalled",
    whileActive(() => (music.loadingStage = "stalled")),
  );
  // Waiting: data ran out mid-playback (rebuffering) → reset to buffering stage.
  sound.on(
    "waiting",
    whileActive(() => {
      if (music.isLoadingSong) music.loadingStage = "buffering";
    }),
  );
  return sound;
};
