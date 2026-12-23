<template>
  <div
    :class="['lyric-player-wrapper', { 'outgoing-hidden': music.autoMixHidesLyrics }]"
    :style="lyricStyles"
    ref="playerEl"
    @wheel.self="passToPlayer"
    @touchstart.self="passToPlayer"
    @touchmove.self="passToPlayer"
    @touchend.self="passToPlayer"
    @pointerdown="pressLine"
    @wheel.capture.passive="noteInteraction"
    @touchstart.capture.passive="noteInteraction"
    @touchmove.capture.passive="noteInteraction"
    @touchend.capture.passive="noteInteraction"
    @touchcancel.capture.passive="noteInteraction"
    @pointerup="dropLine"
    @pointercancel="dropLine"
  >
    <!-- AMLL 拿 innerHTML 判断底栏有没有内容，连空插槽留下的注释也算，所以没内容就不挂 -->
    <Teleport v-if="bottomLineEl && $slots.bottomLine" :to="bottomLineEl">
      <slot name="bottomLine" />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { lyricFontStack } from "@/utils/ui/fontStack";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, toRaw, shallowRef } from "vue";
import { musicStore, settingStore, siteStore } from "../../store";
import {
  LyricPlayer as CoreLyricPlayer,
  LayoutReason,
  type DomLyricPlayer,
  type HasElement,
  type LyricLineMouseEvent,
} from "@applemusic-like-lyrics/core";
import { animateMini } from "motion-v";
import {
  getProcessedLyrics,
  hasRealLyrics,
  preprocessLyrics,
  type AMLLLine,
} from "@/utils/LyricsProcessor";
import { prepareLyricSegments, holdLyricSegmenter } from "@/utils/lyrics/segmenter";
import { registerLyricOriginMeasurer, type LyricShareOrigin } from "@/composables/useLyricShare";
import { useLayerNavigation } from "@/utils/navigation";
import { activeSound } from "@/utils/AudioContext/sound/SoundManager";
import { getLyricPresentationTimeSeconds, onAudioUiDelayChange } from "@/utils/tauri/audio/uiDelay";
import "@applemusic-like-lyrics/core/style.css";

const site = siteStore();
const music = musicStore();
const setting = settingStore();

const playerEl = ref<HTMLElement | null>(null);
const lyricPlayerRef = shallowRef<DomLyricPlayer>();
// 歌词末尾随歌词滚动的那一行，歌曲放完时 AMLL 会聚焦到它
const bottomLineEl = shallowRef<HTMLElement>();
const amllLyricLines = shallowRef<AMLLLine[]>([]);
// Bumped per lyric change, so a late segmenter answer cannot apply a song the user left.
let lyricGeneration = 0;

const playState = computed(() => music.playState);

const currentTime = computed(() => lyricPresentationTimeMs(music.getPlaySongPlaybackCurrentTime()));

const alignAnchor = computed(() => (setting.lyricsBlock === "center" ? "center" : "top"));

const alignPosition = computed(() => (setting.lyricsBlock === "center" ? 0.5 : 0.2));

const mainColor = computed(() => {
  if (!setting.immersivePlayer) return "rgb(239, 239, 239)";
  return `var(--main-cover-mix-color, rgb(${site.songPicColor}))`;
});

const lyricStyles = computed(() => ({
  "--amll-lp-color": mainColor.value,
  "--amll-lyric-view-color": mainColor.value,
  "font-weight": setting.lyricFontWeight,
  "font-family": lyricFontStack(setting.lyricFont),
  "letter-spacing": setting.lyricLetterSpacing,
  cursor: "pointer",
  "-webkit-tap-highlight-color": "transparent",
}));

const emit = defineEmits<{
  "line-click": [evt: LyricLineMouseEvent];
  lrcTextClick: [time: number];
  lineShare: [lines: AMLLLine[], lineIndex: number, origin: LyricShareOrigin];
}>();

defineSlots<{ bottomLine?: () => unknown }>();

function getDomPlayer(): DomLyricPlayer | undefined {
  return lyricPlayerRef.value;
}

function lineClickStartTime(evt: LyricLineMouseEvent): number | undefined {
  const fromGetLine = evt.line?.getLine?.()?.startTime;
  if (typeof fromGetLine === "number") return fromGetLine;
  const fromLyricLine = (evt.line as { lyricLine?: { startTime: number } })?.lyricLine?.startTime;
  if (typeof fromLyricLine === "number") return fromLyricLine;
  return undefined;
}

function lyricPresentationTimeMs(playbackTime: number): number {
  return Math.round(
    getLyricPresentationTimeSeconds(playbackTime, setting.lyricTimeOffset ?? 0) * 1000,
  );
}

function readPlaybackPosition(): number {
  const position = activeSound.value?.position;
  return typeof position === "number" && Number.isFinite(position)
    ? position
    : music.getPlaySongPlaybackCurrentTime();
}

function readCurrentPlaybackTime(): { currentTime: number; duration: number } {
  const durationValue = activeSound.value?.duration();
  const currentTime = readPlaybackPosition();
  const duration =
    typeof durationValue === "number" && Number.isFinite(durationValue)
      ? durationValue
      : music.getPlaySongTime.duration;

  return { currentTime, duration };
}

function syncCurrentTimeFromPlayback() {
  const { currentTime, duration } = readCurrentPlaybackTime();

  if (Number.isFinite(currentTime)) {
    music.setPlaySongTime({ currentTime, duration });
  }

  const player = getDomPlayer();
  if (!player) return;

  // Reset first: a forced seek lays out at once, but keeps a touch scroll, and a reset
  // after it would not be laid out until the next line.
  clearIdleReturn();
  const lyricTime = lyricPresentationTimeMs(currentTime);
  player.resetScroll();
  player.setCurrentTime(lyricTime, true);
  lastSubmittedLyricTime = lyricTime;
}

let syncFrameId = 0;
let lyricFrameId = 0;
let lastLyricFrameTime = -1;
let lastSubmittedLyricTime = -1;
// Park the AMLL spring/DOM work while the big player is closed: it slides
// off-screen via translateY(100%), so per-frame updates are invisible. The
// grace period covers the close transition; reopening resyncs via
// scheduleCurrentTimeSync (same path as returning from a hidden tab).
let lyricParkedSince = -1;
const LYRIC_PARK_DELAY_MS = 1000;

function applyPlayerSettings(player: DomLyricPlayer) {
  player.setEnableBlur(setting.lyricsBlur);
  player.setHidePassedLines(setting.hidePassedLines);
  player.setEnableSpring(setting.showYrcAnimation);
  player.setEnableScale(setting.showYrcAnimation);
  player.setWordFadeWidth(0.5);
  player.setAlignAnchor(alignAnchor.value);
  player.setAlignPosition(alignPosition.value);
  player.setLinePosXSpringParams(setting.springParams.posX);
  player.setLinePosYSpringParams(setting.springParams.posY);
  player.setLineScaleSpringParams(setting.springParams.scale);
}

function applyLyricLines(lines: AMLLLine[]) {
  const player = getDomPlayer();
  if (!player) return;

  clearIdleReturn();
  const time = currentTime.value;
  player.setLyricLines(lines, time);
  player.setCurrentTime(time, true);
  lastSubmittedLyricTime = time;
}

function updateLyricPlayer(frameTime: number) {
  const player = getDomPlayer();
  if (!player) return;

  const delta = lastLyricFrameTime < 0 ? 0 : frameTime - lastLyricFrameTime;
  lastLyricFrameTime = frameTime;

  if (!music.showBigPlayer) {
    if (lyricParkedSince < 0) lyricParkedSince = frameTime;
    if (frameTime - lyricParkedSince > LYRIC_PARK_DELAY_MS) {
      lyricFrameId = requestAnimationFrame(updateLyricPlayer);
      return;
    }
  } else if (lyricParkedSince >= 0) {
    // The frame that starts the slide goes out first: this update builds the lines that came into
    // range meanwhile, all of them in a song not opened before.
    lyricParkedSince = -1;
    lyricFrameId = requestAnimationFrame(updateLyricPlayer);
    return;
  }

  if (playState.value) {
    const lyricTime = lyricPresentationTimeMs(readPlaybackPosition());
    if (lyricTime !== lastSubmittedLyricTime) {
      player.setCurrentTime(lyricTime);
      lastSubmittedLyricTime = lyricTime;
    }
  }

  player.update(delta);
  lyricFrameId = requestAnimationFrame(updateLyricPlayer);
}

function applyPlayback(playing: boolean) {
  const player = getDomPlayer();
  if (!player) return;
  if (playing) player.resume();
  else player.pause();
}

function scheduleCurrentTimeSync() {
  if (syncFrameId) return;

  syncFrameId = requestAnimationFrame(() => {
    syncFrameId = 0;
    syncCurrentTimeFromPlayback();
  });
}

function handleVisibilityChange() {
  if (document.visibilityState === "visible") {
    scheduleCurrentTimeSync();
  }
}

const jumpSeek = (evt: LyricLineMouseEvent) => {
  const time = lineClickStartTime(evt);
  if (typeof time !== "number") return;
  clearIdleReturn();
  const player = getDomPlayer();
  player?.resetScroll();
  player?.setCurrentTime(time, true);
  lastSubmittedLyricTime = time;
  emit("lrcTextClick", time / 1000);
  emit("line-click", evt);
};

// The DOM player's lines are LyricLineEl, which AMLL does not export.
const lineElement = (line: unknown) => (line as HasElement).getElement();

// How AMLL is drawing the line right now. Its focus scaling shows in the rect
// but not in the styles, so the type is scaled by the same factor.
// AMLL stacks lines by their group wrapper (the parent), whose vertical padding
// is the gap between lines; the line's own is cancelled by an equal negative
// margin. So the box handed over is the line's horizontally and the wrapper's
// vertically, or the share list's lines sit closer than AMLL's.
function measureLine(el: HTMLElement): LyricShareOrigin {
  const line = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const group = getComputedStyle(el.parentElement ?? el);
  const scale = line.width / el.offsetWidth || 1;
  const px = (from: CSSStyleDeclaration, side: string) =>
    Number.parseFloat(from[`padding${side}` as "paddingTop"]) * scale;
  const top = px(group, "Top");
  const bottom = px(group, "Bottom");
  const textTop = line.top + px(style, "Top");
  const textHeight = line.height - px(style, "Top") - px(style, "Bottom");
  return {
    rect: new DOMRect(line.left, textTop - top, line.width, textHeight + top + bottom),
    fontSize: Number.parseFloat(style.fontSize) * scale,
    padding: `${top}px ${px(style, "Right")}px ${bottom}px ${px(style, "Left")}px`,
  };
}

function measureLiveLine(rawLineIndex: number): LyricShareOrigin | null {
  const player = getDomPlayer();
  const groups = player?.currentLyricGroups;
  if (!player || !groups?.length) return null;

  // Map raw AMLLLine index (which includes isBG rows) to AMLL's main-line group index.
  const usableIndex = amllLyricLines.value.reduce(
    (count, line, i) => (i <= rawLineIndex && !line.isBG ? count + 1 : count),
    -1,
  );
  const clamped = Math.max(0, Math.min(usableIndex, groups.length - 1));
  const preferredEl = lineElement(groups[clamped].mainLine);

  const isOnScreen = (el: HTMLElement) => {
    if (!el.isConnected || el.offsetWidth <= 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  };

  if (isOnScreen(preferredEl)) return measureLine(preferredEl);

  // If the original line scrolled out of AMLL's rendered viewport, read horizontal bounds,
  // fontSize, and padding from the on-screen line nearest viewport centre.
  const midY = window.innerHeight / 2;
  let fallback: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const group of groups) {
    const el = lineElement(group.mainLine);
    if (!isOnScreen(el)) continue;
    const rect = el.getBoundingClientRect();
    const dist = Math.abs((rect.top + rect.bottom) / 2 - midY);
    if (dist < bestDist) {
      bestDist = dist;
      fallback = el;
    }
  }
  if (fallback) return measureLine(fallback);
  return preferredEl.isConnected && preferredEl.offsetWidth > 0 ? measureLine(preferredEl) : null;
}

// A long press lifts the line before the share layer takes it over, as in
// Apple Music. Measured before the lift, so the layer gets the resting box.
const navigation = useLayerNavigation();
const LIFT_EASE = [0.32, 0.72, 0, 1] as const;
let pressed: { el: HTMLElement; origin: LyricShareOrigin; id: number } | undefined;
let lifted: HTMLElement | undefined;
let liftTimer = 0;
let sharing = false;

function pressLine(event: PointerEvent) {
  // A mouse opens on right click with nothing to hold.
  if (event.pointerType !== "touch") return;
  // A second finger leaves the press with the first.
  if (pressed && !event.isPrimary) return;
  const map = getDomPlayer()?.lyricGroupElementMap;
  let node = event.target instanceof Element ? event.target : null;
  while (node && map && !map.has(node)) node = node.parentElement;
  const group = node && map?.get(node);
  if (!group) return;
  const el = lineElement(group.mainLine);
  pressed = { el, origin: measureLine(el), id: event.pointerId };
  // A tap seeks; only a press that outlasts one starts to lift.
  liftTimer = window.setTimeout(() => {
    lifted = el;
    animateMini(el, { scale: 1.04 }, { duration: 0.4, ease: LIFT_EASE });
  }, 150);
}

function dropLine(event?: PointerEvent) {
  if (event && event.pointerId !== pressed?.id) return;
  clearTimeout(liftTimer);
  pressed = undefined;
  if (sharing || !lifted) return;
  animateMini(lifted, { scale: 1 }, { duration: 0.3, ease: LIFT_EASE });
  lifted = undefined;
}

// The line stays lifted under the layer and settles back as the layer leaves.
watch(navigation.playerShareVisible, (visible) => {
  if (visible) return;
  sharing = false;
  dropLine();
  if (scrolledAway && !touching && playState.value) armIdleReturn();
});

// Right click on desktop; Android WebView fires `contextmenu` for a long press.
// `lineIndex` rather than the start time: AMLL's optimiser advances every
// line's start by up to 600 ms, so a time lookup lands on the line above. The
// optimiser never adds or drops lines, so the index addresses our array too.
const openShare = (evt: LyricLineMouseEvent) => {
  if (evt.lineIndex < 0) return;
  evt.preventDefault();
  const el = lineElement(evt.line);
  sharing = true;
  emit(
    "lineShare",
    amllLyricLines.value,
    evt.lineIndex,
    pressed?.el === el ? pressed.origin : measureLine(el),
  );
};

// AMLL follows the playing line again only when the next line starts already on screen
// (upstream #617), so lyrics scrolled far away, or backwards, stayed there until a seek. Once
// they are left alone for a while during playback, reset the scroll and lay out again.
// As a scroll, not a playback tick: a tick staggers the lines 50 ms apart from the top, which
// reads as flow going forward, but going back the top lines start down first and pile into the
// ones below, so the view looked reloaded. Without the stagger every line rides the same spring.
const IDLE_RETURN_MS = 5000;
let idleReturnTimer = 0;
let touching = false;
let scrolledAway = false;

function clearIdleReturn() {
  clearTimeout(idleReturnTimer);
  idleReturnTimer = 0;
  scrolledAway = false;
}

function armIdleReturn() {
  clearTimeout(idleReturnTimer);
  idleReturnTimer = window.setTimeout(returnToPlayingLine, IDLE_RETURN_MS);
}

function noteInteraction(event: WheelEvent | TouchEvent) {
  clearTimeout(idleReturnTimer);
  scrolledAway = true;
  touching = "touches" in event && event.touches.length > 0;
  if (!touching && playState.value) armIdleReturn();
}

function returnToPlayingLine() {
  idleReturnTimer = 0;
  const player = getDomPlayer();
  // Paused, the reader keeps their place; resuming re-arms the return (see the playState watch).
  if (!player || !music.showBigPlayer || sharing || touching || !playState.value) return;
  scrolledAway = false;
  player.resetScroll();
  player.calcLayout(LayoutReason.DiscreteScroll);
}

function passToPlayer(event: Event) {
  const playerEl = getDomPlayer()?.getElement();
  if (!playerEl) return;
  playerEl.dispatchEvent(new (event.constructor as typeof Event)(event.type, event));
}

let stopDelayWatch: (() => void) | null = null;
let unregisterOriginMeasurer: (() => void) | null = null;

onMounted(() => {
  unregisterOriginMeasurer = registerLyricOriginMeasurer(measureLiveLine);
  const host = playerEl.value;
  if (host) {
    const lyricPlayer = new CoreLyricPlayer();
    lyricPlayer.addEventListener("line-click", jumpSeek);
    lyricPlayer.addEventListener("line-contextmenu", openShare);
    const playerElement = lyricPlayer.getElement();
    playerElement.style.width = "100%";
    playerElement.style.height = "100%";
    host.appendChild(playerElement);
    lyricPlayerRef.value = lyricPlayer;
    bottomLineEl.value = lyricPlayer.getBottomLineElement();
    applyPlayerSettings(lyricPlayer);
    applyPlayback(playState.value);
    applyLyricLines(amllLyricLines.value);
    // As the official bindings do when their frame loop starts.
    lyricPlayer.calcLayout(LayoutReason.ConfigChange);
    lyricFrameId = requestAnimationFrame(updateLyricPlayer);
  }

  window.addEventListener("focus", scheduleCurrentTimeSync);
  window.addEventListener("pageshow", scheduleCurrentTimeSync);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  stopDelayWatch = onAudioUiDelayChange(scheduleCurrentTimeSync);

  nextTick(scheduleCurrentTimeSync);
});

onBeforeUnmount(() => {
  unregisterOriginMeasurer?.();
  unregisterOriginMeasurer = null;
  clearTimeout(idleReturnTimer);
  releaseSegmenter?.();
  stopDelayWatch?.();
  stopDelayWatch = null;
  window.removeEventListener("focus", scheduleCurrentTimeSync);
  window.removeEventListener("pageshow", scheduleCurrentTimeSync);
  document.removeEventListener("visibilitychange", handleVisibilityChange);

  if (syncFrameId) {
    cancelAnimationFrame(syncFrameId);
    syncFrameId = 0;
  }

  if (lyricFrameId) {
    cancelAnimationFrame(lyricFrameId);
    lyricFrameId = 0;
  }

  lyricPlayerRef.value?.removeEventListener("line-click", jumpSeek);
  lyricPlayerRef.value?.removeEventListener("line-contextmenu", openShare);
  lyricPlayerRef.value?.dispose();
  lastLyricFrameTime = -1;
  lastSubmittedLyricTime = -1;
});

watch(
  () => playState.value,
  (playing) => {
    applyPlayback(playing);
    if (playing && scrolledAway && !touching) armIdleReturn();
  },
);

// Reopening the big player after a parked stretch: jump the lyric view to the
// live position instead of letting the spring animate across the gap.
watch(
  () => music.showBigPlayer,
  (visible) => {
    if (visible) scheduleCurrentTimeSync();
  },
);

// On screen the segmenter stays up, so a track change is cut as fast as it ever was.
let releaseSegmenter: (() => void) | undefined;
watch(
  () => music.showBigPlayer,
  (visible) => {
    releaseSegmenter?.();
    releaseSegmenter = visible ? holdLyricSegmenter() : undefined;
  },
  { immediate: true },
);

watch(
  () => [
    setting.lyricsBlur,
    setting.hidePassedLines,
    setting.showYrcAnimation,
    setting.lyricsBlock,
    setting.springParams.posX,
    setting.springParams.posY,
    setting.springParams.scale,
  ],
  () => {
    const player = getDomPlayer();
    if (player) applyPlayerSettings(player);
  },
  { deep: true },
);

watch(
  () => [music.songLyric, setting.showYrc, setting.showRoma, setting.showTransl, setting.showRuby],
  () => {
    const rawSongLyric = toRaw(music.songLyric);

    const generation = ++lyricGeneration;
    if (!rawSongLyric || !hasRealLyrics(rawSongLyric)) {
      amllLyricLines.value = [];
      applyLyricLines([]);
      return;
    }

    try {
      preprocessLyrics(rawSongLyric, {
        showYrc: setting.showYrc,
        showRoma: setting.showRoma,
        showTransl: setting.showTransl,
        showRuby: setting.showRuby,
      });
    } catch (error) {
      console.error("[LyricPlayer] 预处理歌词失败", error);
    }

    // No defensive copy: AMLL's setLyricLines() structuredClones the input into
    // its own currentLyricLines/processedLines before touching it, so the array
    // we hand over (and the processedLyrics cache it points into) is never
    // mutated from there.
    const lines = getProcessedLyrics(rawSongLyric, {
      showYrc: setting.showYrc,
      showRoma: setting.showRoma,
      showTransl: setting.showTransl,
      showRuby: setting.showRuby,
    });
    // AMLL segments each line's whole text while laying it out; have the worker cut them first.
    // Warm, that is a few ms; cold, it gives up after a bounded wait and lines lay out natively.
    const { ready, late } = prepareLyricSegments(
      lines.flatMap((line) => [
        line.words.map((word) => word.word).join(""),
        line.translatedLyric,
        line.romanLyric,
      ]),
    );
    void ready.then(() => {
      if (generation !== lyricGeneration) return;
      amllLyricLines.value = lines;
      applyLyricLines(lines);
    });
    // AMLL keeps a laid-out line's breaks, so a late answer only shows if the lines are handed
    // over again. Done once, and only when the worker's cut differs from the native one.
    void late.then((changed) => {
      if (changed && generation === lyricGeneration) applyLyricLines(lines);
    });
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.lyric-player-wrapper {
  width: 100%;
  height: 100%;
  transition: opacity var(--duration-400) ease;

  /* An AutoMix mix: the outgoing song's lines leave, the layout stays. */
  &.outgoing-hidden {
    opacity: 0;
  }

  touch-action: pan-y;
  container-type: size;
  overflow: hidden;
  position: relative;

  // The official Core playground inherits Tailwind's border-box preflight.
  // Keep the AMLL root's own box model, but match it for measured descendants
  // such as interlude dots whose percentage padding affects clientHeight.
  :deep(.amll-lyric-player *) {
    box-sizing: border-box;
  }
}
</style>
