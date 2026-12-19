import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import { musicStore } from "@/store";
import { getSongPlayingTime } from "@/utils/timeTools";

/** Where the player bar is in an AutoMix transition. */
export type AutoMixBarPhase = "none" | "active" | "committed";

export interface AutoMixBarPhaseInput {
  phase: "idle" | "analyzing" | "waiting" | "crossfading" | "finishing";
  incomingSongId: number | null;
  incomingReady: boolean;
  crossfadeStartTime: number;
  leadInStart: number;
  currentTime: number;
  isPlaying: boolean;
}

/**
 * Pure presentation mapping for the player bar's AutoMix state.
 *
 * `active` is shown only while playback is actually running (either in the scheduled lead-in window
 * or during the audible crossfade): pausing drops the controls back to `none` without playing the
 * hand-off animation, and resuming re-enters `active` once playback continues. `committed` stays on
 * through the finishing hold so the hand-off animation can fire at the commit edge.
 */
export function resolveAutoMixBarPhase(input: AutoMixBarPhaseInput): AutoMixBarPhase {
  if (input.phase === "finishing") return "committed";
  if (!input.isPlaying) return "none";
  if (input.phase === "crossfading") return "active";
  const leadIn =
    input.phase === "waiting" &&
    input.incomingReady &&
    input.incomingSongId !== null &&
    input.crossfadeStartTime > 0 &&
    input.currentTime >= input.leadInStart;
  return leadIn ? "active" : "none";
}

/**
 * The AutoMix transition state of the player bar: `active` highlights it (the bar keeps moving and
 * stays seekable) and swaps the quality tag for "过渡"; `committed` is the incoming song taking
 * over, which the bar answers with its hand-off animation. A transition that is paused or cancelled
 * (a seek, a failure) goes straight back to `none`, so nothing announces a song change that did not
 * happen.
 *
 * `active` starts once a transition is scheduled, its incoming audio is buffered, playback is
 * running and the outgoing song has reached `leadInStart` (its analysed outro, bounded by the
 * crossfade); `committed` lasts the finishing hold, which on both paths begins at the instant the
 * title and cover switch.
 */
export function useAutoMixBarPhase() {
  const music = musicStore();
  return computed<AutoMixBarPhase>(() => {
    const { phase, incomingSongId, incomingReady, crossfadeStartTime, leadInStart } =
      music.autoMixState;
    return resolveAutoMixBarPhase({
      phase,
      incomingSongId,
      incomingReady,
      crossfadeStartTime,
      leadInStart,
      currentTime: music.getPlaySongTime.currentTime || 0,
      isPlaying: music.getPlayState,
    });
  });
}

/** Whether the transition state is on: the bar is highlighted and the tag reads "过渡". */
export function useAutoMixTransition(phase: Ref<AutoMixBarPhase> = useAutoMixBarPhase()) {
  return computed(() => phase.value === "active");
}

const ELAPSED_TICK_MS = 250;

/**
 * The elapsed-time label, which keeps running through the transition.
 *
 * A mix can outlast the outgoing song's own length, and every layer clamps its time to that
 * length (the outgoing web sound simply ends there), so the label stopped while audio played on.
 * During the transition it adds play time for as long as the store's time stands still; any real
 * movement resets that, so ordinary playback reads exactly as before.
 */
export function useAutoMixElapsed(transitioning: Ref<boolean>) {
  const music = musicStore();
  const extra = ref(0);
  let lastSeen = -1;
  let lastTick = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const clearTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const reset = () => {
    clearTimer();
    extra.value = 0;
  };

  watch(
    [transitioning, () => music.autoMixState.phase],
    ([on, phase]) => {
      clearTimer();
      if (!on) {
        // Keep accumulated overtime frozen while paused mid-crossfade so resuming continues
        // smoothly instead of snapping back to the clamped track length.
        if (phase !== "crossfading") extra.value = 0;
        return;
      }
      lastSeen = music.getPlaySongTime.currentTime;
      lastTick = performance.now();
      timer = setInterval(() => {
        const now = performance.now();
        const time = music.getPlaySongTime.currentTime;
        if (time !== lastSeen) {
          lastSeen = time;
          extra.value = 0;
        } else if (music.getPlayState) {
          extra.value += (now - lastTick) / 1000;
        }
        lastTick = now;
      }, ELAPSED_TICK_MS);
    },
    { immediate: true },
  );
  onScopeDispose(reset);

  return computed(() =>
    extra.value > 0
      ? getSongPlayingTime(music.getPlaySongTime.currentTime + extra.value)
      : music.getPlaySongTime.songTimePlayed,
  );
}
