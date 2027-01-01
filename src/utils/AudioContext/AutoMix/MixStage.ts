import { type AutoMixState, leadInStart, type MixOut, type MixSettings } from "@gmplayer/automix";
import useMusicDataStore from "@/store/musicData";
import type { SongData } from "@/store/musicTypes";
import useSettingDataStore from "@/store/settingData";
import { lyricFetcher } from "../../lyrics/fetcher";

/** How long the finishing phase is shown, for the player bar's hand-off animation. */
const FINISHING_MS = 800;
/** How long a committed transition still counts as a handoff under way. */
const HANDOFF_MS = 3000;

/** One song crossing into the next, from the plan on. */
export interface Transition {
  readonly id: number;
  readonly mode: "web" | "native";
  readonly fromIndex: number;
  readonly fromSongId: number | null;
  readonly toSongId: number | null;
}

/** Song ids are numbers, or strings of digits; anything else names no song. */
export const songIdOf = (song: { id?: unknown } | null | undefined): number | null => {
  const id = song?.id;
  if (typeof id !== "number" && (typeof id !== "string" || !id.trim())) return null;
  return Number.isFinite(Number(id)) ? Number(id) : null;
};

/**
 * The next song's place. Positional in every mode: random mode shuffles the queue itself
 * (`shuffleQueue`), so an index drawn here would cross into a song that neither the store nor the
 * Rust planner is about to play.
 */
export const nextIndexOf = (index: number, length: number): number =>
  length > 1 ? (index + 1) % length : index;

/**
 * What the web and the native mix have in common: the phase, the plan and the transition under
 * way, and what the page is shown of them (`autoMixState`).
 */
export class MixStage {
  phase: AutoMixState = "idle";
  paused = false;
  mixOut: MixOut = { start: 0, duration: 8, contentEnd: 0, outroType: null, atSection: false };
  /** Where the outgoing song's outro begins; null when no analysis says so. */
  outroStart: number | null = null;
  /** Whether the incoming song is loaded. The web mix loads it before it schedules anything. */
  incomingReady = true;
  /** The incoming song's position less the outgoing one's while both are heard, and its length. */
  incomingClock = { offset: 0, duration: 0 };
  transition: Transition | null = null;

  private transitions = 0;
  private failedAt = 0;
  private finishing: ReturnType<typeof setTimeout> | undefined;
  /**
   * The outgoing song's lyric, off the screen once the incoming song is heard so that it does not
   * scroll on through the mix. Hidden rather than emptied: an empty lyric would switch the player
   * to its no-lyrics layout. It stays hidden for as long as the store holds this very lyric, so
   * past the commit it gives way exactly when the next song's is set, however long that takes.
   */
  private hiddenLyric: object | null = null;
  /** Committed: the outgoing lyric does not come back, even if the transition is cleared. */
  private hiddenForGood = false;

  private musicStore: ReturnType<typeof useMusicDataStore> | undefined;
  private settingStore: ReturnType<typeof useSettingDataStore> | undefined;

  get music() {
    return (this.musicStore ??= useMusicDataStore());
  }

  private get setting() {
    return (this.settingStore ??= useSettingDataStore());
  }

  get enabled(): boolean {
    return this.setting.autoMixEnabled;
  }

  /** AutoMix is on, and there is a next song for it. */
  get wanted(): boolean {
    if (!this.enabled || this.music.isMultiRoom) return false;
    const { playSongMode, personalFmMode, playlists } = this.music.persistData;
    return playSongMode !== "single" && !personalFmMode && playlists.length >= 2;
  }

  get settings(): MixSettings {
    const { setting } = this;
    return {
      crossfadeDuration: setting.autoMixCrossfadeDuration,
      bpmMatch: setting.autoMixBpmMatch,
      beatAlign: setting.autoMixBeatAlign,
      volumeNorm: setting.autoMixVolumeNorm,
      transitionEffects: setting.autoMixTransitionEffects,
      vocalGuard: setting.autoMixVocalGuard,
      emotionalTransition: setting.autoMixEmotionalTransition,
    };
  }

  /** The current song, and the one it will cross into. */
  get songs(): { index: number; song: SongData; nextIndex: number; next: SongData | undefined } {
    const { playlists, playSongIndex: index } = this.music.persistData;
    const nextIndex = nextIndexOf(index, playlists.length);
    return { index, song: playlists[index], nextIndex, next: playlists[nextIndex] };
  }

  enter(phase: AutoMixState): void {
    this.phase = phase;
    this.publish();
  }

  publish(): void {
    const { start, duration } = this.mixOut;
    this.music.autoMixState = {
      phase: this.phase,
      crossfadeStartTime: start,
      crossfadeDuration: duration,
      incomingSongId: this.incomingSongId(),
      incomingReady: this.incomingReady,
      leadInStart: leadInStart(start, duration, this.outroStart),
      hiddenLyric: this.hiddenLyric,
      incomingTimeOffset: this.incomingClock.offset,
      incomingDuration: this.incomingClock.duration,
    };
  }

  private incomingSongId(): number | null {
    const { phase, transition } = this;
    if (phase === "idle" || phase === "analyzing") return null;
    if (transition && transition.toSongId !== null) return transition.toSongId;
    if (phase === "finishing" || this.music.persistData.playSongMode === "random") return null;
    return this.songs.next?.id ?? null;
  }

  begin(mode: Transition["mode"]): Transition {
    const { index, song, next } = this.songs;
    const transition: Transition = {
      id: ++this.transitions,
      mode,
      fromIndex: index,
      fromSongId: songIdOf(song),
      toSongId: songIdOf(next),
    };
    this.transition = transition;
    // Ready by the commit, so the lyric panel switches with the title instead of going empty
    // through Player's song debounce and the fetch. Local files read theirs from disk.
    if (next && !next.local?.uri) {
      lyricFetcher.prefetch(Number(next.id), {
        name: next.name,
        artists: (next.artist ?? []).map((artist) => artist?.name).filter(Boolean),
      });
    }
    return transition;
  }

  clear(): void {
    this.transition = null;
    // Called off before its commit: the outgoing song plays on, and its lyrics never left.
    if (this.hiddenLyric && !this.hiddenForGood) {
      this.hiddenLyric = null;
      this.publish();
    }
  }

  /** The incoming song is heard: the outgoing one's lyrics leave the screen until the commit. */
  hideOutgoingLyric(): void {
    if (this.hiddenLyric && !this.hiddenForGood) return;
    this.hiddenLyric = this.music.songLyric ?? null;
    this.hiddenForGood = false;
    this.publish();
  }

  /** The queue index a transition goes to, or `fallback` where it names no song; -1 without one. */
  targetIndex(fallback: number): number {
    const { playlists } = this.music.persistData;
    const songId = this.transition?.toSongId ?? null;
    if (songId !== null) return playlists.findIndex((song) => String(song?.id) === String(songId));
    return fallback >= 0 && fallback < playlists.length ? fallback : -1;
  }

  /** Makes the incoming song the store's current one; false when the queue no longer holds it. */
  commit(fallback: number): boolean {
    const index = this.targetIndex(fallback);
    if (index < 0) return false;
    // The backend's `TrackChanged` usually committed it already, with its position. Again would
    // carry no time, and zero the clock that the lyric windows follow.
    if (this.music.persistData.playSongIndex !== index) this.music.commitPlaySongIndex(index);
    return true;
  }

  /**
   * The committed song's prefetched lyrics if they landed. Otherwise (a slow fetch, a local file)
   * the outgoing lyric stays hidden in place until the player sets the committed song's.
   */
  showCommittedLyric(): void {
    const { song } = this.songs;
    const lyric = song && !song.local?.uri ? lyricFetcher.peek(Number(song.id)) : null;
    if (lyric) {
      this.music.setPlaySongLyric(lyric);
      this.hiddenLyric = null;
    } else if (this.hiddenLyric) {
      this.hiddenForGood = true;
    } else {
      this.music.resetSongLyricState();
    }
  }

  /** After the commit: the transition still marks the handoff, and the phase is shown, for a moment. */
  settle(): void {
    const { transition } = this;
    if (transition) {
      setTimeout(() => {
        if (this.transition === transition) this.transition = null;
      }, HANDOFF_MS + 50);
    }
    clearTimeout(this.finishing);
    this.finishing = setTimeout(() => {
      if (this.phase === "finishing") this.enter("idle");
    }, FINISHING_MS);
  }

  stopSettling(): void {
    clearTimeout(this.finishing);
  }

  /** A failure rests AutoMix for a minute, or until the next song: retries would run per frame. */
  fail(): void {
    this.failedAt = Date.now();
  }

  forgetFailure(): void {
    this.failedAt = 0;
  }

  get hasFailed(): boolean {
    return this.failedAt > 0;
  }

  get isResting(): boolean {
    return this.failedAt > 0 && Date.now() - this.failedAt < 60_000;
  }
}
