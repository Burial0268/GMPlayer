import { onMounted, watch } from "vue";
import { musicStore, settingStore, siteStore } from "@/store";
import { activeSound, setSeek } from "@/utils/AudioContext";
import { isTauri } from "@/utils/tauri";
import {
  broadcastPlayerLyrics,
  broadcastPlayerSettings,
  broadcastPlayerState,
  broadcastPlayerTime,
  setupMainPlayerCommunication,
} from "@/utils/tauri/player/communication";

/** Keeps the mini player, the desktop and taskbar lyrics and the tray popup in step. */
export const useWindowBroadcasts = () => {
  // The browser has no other windows, and the clock below ticks 30 times a second.
  if (!isTauri()) return;
  const music = musicStore();
  const setting = settingStore();
  const site = siteStore();

  onMounted(() => {
    setupMainPlayerCommunication({
      seek(time) {
        if (activeSound.value) setSeek(activeSound.value, time);
      },
    }).catch((err) => {
      console.error("[Player] Failed to setup player communication:", err);
    });
  });

  // The cover's palette is ready some time after the song changed.
  watch(() => site.songPicColor, broadcastPlayerState);
  watch(
    () => music.getPlaySongTime.currentTime,
    () => broadcastPlayerTime(),
  );
  watch(
    () => music.isLoadingSong,
    () => {
      broadcastPlayerState();
      broadcastPlayerTime(true);
    },
  );
  // Also when an AutoMix hides the outgoing lyrics.
  watch([() => music.songLyric, () => music.autoMixHidesLyrics], () => {
    broadcastPlayerLyrics();
    broadcastPlayerTime(true);
  });

  // Without the lines: a slider steps through these at the pointer's pace.
  watch(
    () => [
      setting.lyricTimeOffset,
      setting.lyricsFontSize,
      setting.lyricFont,
      setting.lyricFontWeight,
      setting.lyricLetterSpacing,
      setting.lyricLineHeight,
      setting.lyricsBlur,
      setting.lyricsBlock,
      setting.lyricsPosition,
      setting.showYrc,
      setting.showYrcAnimation,
      setting.showTransl,
      setting.showRoma,
      setting.desktopLyricsFontSizeOffset,
      setting.hidePassedLines,
    ],
    () => broadcastPlayerSettings(),
  );
  // These change the processed lines, not only how they are drawn (`lyricPayload`).
  watch(
    () => [setting.showYrc, setting.showTransl, setting.showRoma, setting.showRuby],
    () => broadcastPlayerLyrics(),
  );
};
