import useListenTogetherStore from "@/store/listenTogether";
import useMusicDataStore from "@/store/musicData";
import { armLyricSeekPresentationHold } from "../../tauri/audio/uiDelay";
import { getAutoMixEngine } from "../AutoMix/AutoMixEngine";
import { activeSound, SoundManager } from "../sound/SoundManager";
import { isBackendSound, type ISound } from "../sound/types";
import { clampPosition, usableDuration } from "./position";

const IS_DEV = import.meta.env?.DEV ?? false;

/** 设置音量（0-1）。 */
export const setVolume = (sound: ISound | undefined, volume: number): void => {
  sound?.setVolume(volume);

  // When AutoMix normalization is active, apply the persistent gain adjustment
  // to the GainNode so that manual volume changes maintain LUFS normalization.
  const adjustment = getAutoMixEngine().getActiveGainAdjustment();
  if (adjustment === 1) return;
  const gainNode = sound?.getGainNode();
  if (gainNode) gainNode.gain.value = volume * adjustment;
};

const isUsable = (sound: ISound | null | undefined): sound is ISound =>
  !!sound && !(isBackendSound(sound) && sound.isDestroyed());

/** 设置进度（秒）。 */
const seekTo = (sound: ISound | undefined, seek: number): number | undefined => {
  const music = useMusicDataStore();
  // First, so the target is resolved after an uncommitted web mix has reverted to the outgoing
  // sound — the one the bar was showing.
  getAutoMixEngine().interruptForSeek();
  const target = [SoundManager.getCurrentSound(), sound].find(isUsable);
  if (!target) {
    if (IS_DEV) {
      console.warn("[setSeek] ignored seek because no active sound is available", { seek });
    }
    return;
  }
  const duration = usableDuration(
    target.duration(),
    usableDuration(music.getPlaySongTime.duration),
  );
  const currentTime = clampPosition(seek, duration, music.getPlaySongPlaybackCurrentTime());
  target.seekTo(currentTime);
  // The lyric clock runs behind the playback clock on mobile; pin it at the
  // target before the store update below recomputes the lyric index from it.
  armLyricSeekPresentationHold(currentTime);
  // 直接调用 setPlaySongTime 确保 UI 状态立即更新
  music.setPlaySongTime({ currentTime, duration, displayCurrentTime: currentTime });
  music.checkpointPlaySongTime(true);
  return currentTime;
};

/** All user seek controls share the position that was actually applied. */
export const setSeek = (sound: ISound | undefined, seek: number): void => {
  const room = useListenTogetherStore();
  if (room.isMultiRoom) return;
  const position = seekTo(sound, seek);
  if (position === undefined) return;
  if (room.isInRoom) void room.sendPlayCommand("seek", Math.floor(position * 1000));
};

/** 渐入渐出是否开启，直接读持久化的设置。 */
const fadesVolume = (): boolean =>
  JSON.parse(localStorage.getItem("settingData") || "{}").songVolumeFade ?? true;

/** 播放或暂停，按设置渐入渐出 `duration` 毫秒；后端自己做渐变。 */
export const fadePlayOrPause = (
  sound: ISound | undefined,
  type: "play" | "pause",
  volume: number,
  duration = 300,
): void => {
  if (IS_DEV) {
    console.log("[fadePlayOrPause] type:", type, "sound:", !!sound, "playing:", sound?.playing());
  }
  if (!sound) return;
  if (isBackendSound(sound) || !fadesVolume()) {
    sound[type]();
  } else if (type === "pause") {
    sound.fade(volume, 0, duration);
    sound.once("fade", () => sound.pause());
  } else if (!sound.playing()) {
    sound.play();
    sound.once("play", () => sound.fade(0, volume, duration));
  }
};

/** 停止并回到开头。 */
export const soundStop = (sound: ISound | undefined): void => {
  sound?.stop();
  seekTo(sound, 0);
};

/** Seek whatever is playing. A no-op when nothing is loaded. */
export const seekActiveSound = (seek: number): void => {
  if (activeSound.value) setSeek(activeSound.value, seek);
};

/** Stop whatever is playing and rewind it. A no-op when nothing is loaded. */
export const stopActiveSound = (): void => {
  if (activeSound.value) soundStop(activeSound.value);
};
