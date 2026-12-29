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
import { musicStore, settingStore } from "@/store";
import { activeSound } from "@/utils/AudioContext/sound/SoundManager";
import { getLyricPresentationTimeSeconds, onAudioUiDelayChange } from "@/utils/tauri/audio/uiDelay";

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
  let frame = 0;
  let lastFrameTime = -1;
  let submitted = -1;
  let parkedSince = -1;
  let settling = 0;

  const lyricPresentationTimeMs = (playbackTime: number) =>
    Math.round(getLyricPresentationTimeSeconds(playbackTime, setting.lyricTimeOffset ?? 0) * 1000);
  const storeTime = computed(() => lyricPresentationTimeMs(music.getPlaySongPlaybackCurrentTime()));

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
    if (player.value) jump(lyricPresentationTimeMs(currentTime));
  };
  const syncSoon = () => {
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

  const update = (now: number) => {
    if (!player.value) return;
    const delta = lastFrameTime < 0 ? 0 : now - lastFrameTime;
    lastFrameTime = now;
    if (parked(now)) {
      // No empty loop meanwhile: asking for a frame makes the page render one.
      lastFrameTime = -1;
      return;
    }
    frame = requestAnimationFrame(update);
    if (shown.value && parkedSince >= 0) {
      // The frame that starts the slide goes out first: the update builds the lines that came into
      // range meanwhile, all of them in a song not opened before.
      parkedSince = -1;
      return;
    }
    if (music.playState) {
      const lyricTime = lyricPresentationTimeMs(readPlaybackPosition());
      if (lyricTime !== submitted) {
        player.value.setCurrentTime(lyricTime);
        submitted = lyricTime;
      }
    }
    // The one reason that sets the lines instead of springing them.
    if (settling) player.value.calcLayout(LayoutReason.ContinuousScroll);
    player.value.update(delta);
    if (settling && !--settling) settled?.();
  };

  const start = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  };

  // Back in sight after a parked stretch: jump the lyric view to the
  // live position instead of letting the spring animate across the gap.
  watch(shown, (visible) => {
    if (!visible) return;
    start();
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
    cancelAnimationFrame(frame);
  });

  return {
    jump,
    start,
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
