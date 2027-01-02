import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  watch,
  type Ref,
  type ShallowRef,
} from "vue";
import { LayoutReason, type DomLyricPlayer } from "@applemusic-like-lyrics/core";
import { seekPreview } from "@/composables/useSeekPreview";
import { musicStore, settingStore } from "@/store";
import { activeSound } from "@/utils/AudioContext/sound/SoundManager";
import { getLyricPresentationTimeSeconds, onAudioUiDelayChange } from "@/utils/tauri/audio/uiDelay";
import { useLyricFrames } from "./useLyricFrames";

// Park the AMLL spring/DOM work while the view is out of sight: the closed big player
// has slid off the screen, and the open one covers the shell's preview. The
// grace period covers the close transition; reopening resyncs (same path as
// returning from a hidden tab).
const PARK_DELAY_MS = 1000;
/** By then AMLL has measured new lines, which it springs in from the top and again once it has. */
const SETTLE_FRAMES = 4;

/** Keeps the lyric view at the playing position: a frame loop, and a jump wherever one is due. */
export function useLyricClock(
  player: ShallowRef<DomLyricPlayer | undefined>,
  shown: Ref<boolean>,
  /** The view is about to be at the playing line. */
  arriving: () => void,
  /** For a view whose new lines are not to be seen moving in: they are where they belong. */
  settled?: () => void,
) {
  const music = musicStore();
  const setting = settingStore();
  let syncFrame = 0;
  let submitted = -1;
  let parkedSince = -1;
  let settling = 0;

  const lyricPresentationTimeMs = (playbackTime: number) =>
    Math.round(getLyricPresentationTimeSeconds(playbackTime, setting.lyricTimeOffset ?? 0) * 1000);
  /** Where the lines are while the progress bar is held: where letting it go would put them. */
  const heldTime = computed(() => {
    const time = seekPreview.value;
    if (time === null || !shown.value) return null;
    return Math.max(Math.round(time * 1000), lyricPresentationTimeMs(time));
  });
  const held = computed(() => heldTime.value !== null);
  const storeTime = computed(
    () => heldTime.value ?? lyricPresentationTimeMs(music.getPlaySongPlaybackCurrentTime()),
  );

  const readPlaybackPosition = () => {
    const position = activeSound.value?.position;
    return typeof position === "number" && Number.isFinite(position)
      ? position
      : music.getPlaySongPlaybackCurrentTime();
  };
  const readDuration = () => {
    const duration = activeSound.value?.duration();
    return typeof duration === "number" && Number.isFinite(duration)
      ? duration
      : music.getPlaySongTime.duration;
  };

  /**
   * To a line at once. Reset first: a forced seek lays out at once, but keeps a touch scroll, and a
   * reset after it would not be laid out until the next line.
   */
  const jump = (lyricTime: number) => {
    arriving();
    player.value?.resetScroll();
    player.value?.setCurrentTime(lyricTime, true);
    submitted = lyricTime;
  };

  const syncFromPlayback = () => {
    const [currentTime, duration] = [readPlaybackPosition(), readDuration()];
    if (Number.isFinite(currentTime)) music.setPlaySongTime({ currentTime, duration });
    if (player.value) jump(heldTime.value ?? lyricPresentationTimeMs(currentTime));
  };
  const syncSoon = () => {
    // Its frame goes first, as in a loop that never rests: after the jump it starts the springs early.
    frames.wake();
    syncFrame ||= requestAnimationFrame(() => {
      syncFrame = 0;
      syncFromPlayback();
    });
  };
  const syncOnceVisible = () => {
    if (document.visibilityState === "visible") syncSoon();
  };

  /** Out of sight for a while: nothing to draw until it is back. */
  const parked = (now: number) => {
    if (shown.value) return false;
    if (parkedSince < 0) parkedSince = now;
    return now - parkedSince > PARK_DELAY_MS;
  };

  const giveTime = () => {
    if (!music.playState || held.value) return false;
    const lyricTime = lyricPresentationTimeMs(readPlaybackPosition());
    if (lyricTime !== submitted) {
      player.value?.setCurrentTime(lyricTime);
      submitted = lyricTime;
    }
    return true;
  };

  const frames = useLyricFrames(player, {
    shown: () => shown.value,
    sync: giveTime,
    told: () => storeTime.value,
    draw: (delta, now) => {
      if (!player.value || parked(now)) return false;
      if (shown.value && parkedSince >= 0) {
        // The frame that starts the slide goes out first: the update builds the lines that came into
        // range meanwhile, all of them in a song not opened before.
        parkedSince = -1;
        return true;
      }
      giveTime();
      // The one reason that sets the lines instead of springing them.
      if (settling) player.value.calcLayout(LayoutReason.ContinuousScroll);
      player.value.update(delta);
      if (settling && !--settling) settled?.();
      return true;
    },
  });

  // Every move of the bar is a jump: paused, AMLL fills the words of a line only on one. Let go, the
  // store has the new position already.
  watch(heldTime, () => jump(storeTime.value));

  // Back in sight after a parked stretch: jump the lyric view to the
  // live position instead of letting the spring animate across the gap.
  watch(shown, (visible) => {
    // Leaving, the frames go on until the view is parked.
    if (!visible) return frames.wake();
    frames.start();
    syncSoon();
  });

  let stopDelayWatch: (() => void) | undefined;
  onMounted(() => {
    window.addEventListener("focus", syncSoon);
    window.addEventListener("pageshow", syncSoon);
    document.addEventListener("visibilitychange", syncOnceVisible);
    stopDelayWatch = onAudioUiDelayChange(syncSoon);
    void nextTick(syncSoon);
  });
  onBeforeUnmount(() => {
    stopDelayWatch?.();
    window.removeEventListener("focus", syncSoon);
    window.removeEventListener("pageshow", syncSoon);
    document.removeEventListener("visibilitychange", syncOnceVisible);
    cancelAnimationFrame(syncFrame);
  });

  return {
    jump,
    held,
    start: frames.start,
    /** New lines, laid out at the playing one. */
    place: (lines: Parameters<DomLyricPlayer["setLyricLines"]>[0]) => {
      if (!player.value) return;
      arriving();
      const time = storeTime.value;
      player.value.setLyricLines(lines, time);
      player.value.setCurrentTime(time, true);
      submitted = time;
      settling = settled && lines.length ? SETTLE_FRAMES : 0;
    },
  };
}
