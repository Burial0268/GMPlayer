import { debounce } from "throttle-debounce";
import { onMounted, onUnmounted, watch, type Ref } from "vue";
import { useI18n } from "vue-i18n";
import { listenTogetherStore, musicStore, settingStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import {
  activeSound,
  adoptNativeBackendSession,
  createSound,
  getAutoMixEngine,
  isNativeAdvanceHoldActiveFor,
  SoundManager,
} from "@/utils/AudioContext";
import { toTrackDisplay } from "@/utils/AudioContext/native/manifestEntries";
import { setupNativePersonalFm } from "@/utils/AudioContext/native/NativePersonalFmSession";
import { setupNativeRoomPlayback } from "@/utils/AudioContext/native/NativeRoomPlayback";
import { multiPosition } from "@/utils/listenTogether/multi";
import { resolveSongUrl } from "@/utils/AudioContext/resolveSongUrl";
import { announceNativeTrack } from "@/utils/AudioContext/sound/backend/signals";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { isTauri } from "@/utils/tauri";
import { broadcastPlayerState } from "@/utils/tauri/player/communication";
import { windowManager } from "@/utils/tauri/window/manager";
import { loadLyrics } from "./useSongLyrics";

type FmPlaybackEvent = Parameters<Parameters<typeof setupNativePersonalFm>[0]>[0];

const sameId = (a: unknown, b: unknown) => Number(a) === Number(b);

/** Songs that had no address, so that a queue of nothing but those stops instead of going round. */
const createFailedSongs = () => {
  const music = musicStore();
  const failed = new Set<number>();
  let queue = "";
  const clear = () => {
    failed.clear();
    queue = "";
  };
  /** Whether the whole queue has failed by now. */
  const add = (id: number) => {
    const ids = music.getPlaylists.map((song) => Number(song.id));
    const key = ids.join(",");
    if (key !== queue) {
      failed.clear();
      queue = key;
    }
    failed.add(Number(id));
    return ids.every((songId) => failed.has(songId));
  };
  return { add, clear };
};

const trayTooltip = (song: SongData | null | undefined) => {
  const artists = song?.artist?.map((artist) => artist.name).join(", ");
  return !song?.name ? "GMPlayer" : artists ? `${song.name} - ${artists}` : song.name;
};

/**
 * Gives the store's playing song a sound and its lyrics, on every change of song and at start-up.
 *
 * `bootAdopting` stays true until the backend has been asked what it is playing already.
 */
export const useSongLoading = (bootAdopting: Ref<boolean>) => {
  const { t } = useI18n();
  const music = musicStore();
  const setting = settingStore();
  const room = listenTogetherStore();
  const failedSongs = createFailedSongs();

  // Every request takes the next number, and an answer whose number is no longer the last is dropped.
  let generation = 0;
  /**
   * What the backend was already playing, for the one load that matches it. Only during boot, and only
   * when the Rust side outlived the page.
   */
  let backendSession: Awaited<ReturnType<typeof adoptNativeBackendSession>> = null;

  const fail = (stage: "idle" | "error") => {
    // A page-owned stage (`resolving`) is not ended by any backend phase.
    music.isLoadingSong = false;
    music.loadingStage = stage;
  };

  /** The song has a sound, or something that is about to give it one: only its lyrics are missing. */
  const isTakenCareOf = (song: SongData): boolean => {
    const { id } = song;
    // The Rust backend survived a page reload and is already playing this exact track. A fresh URL
    // would restart playback from the stale persisted position.
    if (backendSession && sameId(backendSession.songId, id)) {
      const { sourceUrl, isPlaying, identity } = backendSession;
      backendSession = null;
      console.log(`[Player] Attaching to live backend playback for ID: ${id}`);
      createSound(sourceUrl, isPlaying, { songId: id, attachIdentity: identity });
      return true;
    }

    // The backend moved on by itself and the active sound is already playing this song.
    if (isNativeAdvanceHoldActiveFor(id)) {
      console.log("[Player] Native advance adopted, only fetching lyrics");
      music.settleLoading();
      // It used up part of the FM buffer while the page was frozen: show what is really playing on the
      // home card, and top the buffer up so that the planner keeps having somewhere to go.
      if (music.persistData.personalFmMode) {
        music.persistData.personalFmData = song;
        void music.refillFmBuffer();
      }
      return true;
    }

    if (isTauri() && music.persistData.personalFmMode) return true;

    // AutoMix owns only its actual incoming/current song. Manual selection of a different song during
    // finishing/handoff must cancel the transition and continue through normal URL resolution.
    const autoMix = getAutoMixEngine();
    if (!autoMix.isHandoffActive()) return false;
    const owned = [SoundManager.getSongId(activeSound.value), music.autoMixState.incomingSongId];
    if (owned.some((ownedId) => sameId(ownedId, id))) {
      console.log("[Player] AutoMix handoff owns requested song, only fetching lyrics");
      music.settleLoading();
      return true;
    }
    autoMix.cancelCrossfade();
    return false;
  };

  /** A local file is its own source, and its id is a hash that means nothing to Netease. */
  const playLocalFile = (song: SongData) => {
    const uri = String(song.local!.uri);
    announceNativeTrack({ provider: "local", path: uri }, toTrackDisplay(song));
    console.log(`[Player] Creating sound instance for local file: ${uri}`);
    createSound(uri, true, { songId: song.id });
  };

  const playRemote = async (song: SongData, isWanted: () => boolean): Promise<void> => {
    const { id, fee, pc, name, local } = song;
    // Swap the OS media session to the new track *before* resolving its URL. Resolution is a network
    // round trip and the download that follows is another; without this SMTC / MediaSession keeps
    // showing the previous track for that whole window, so pressing next looks like nothing happened.
    // The backend shows it as not-yet-playing until the load lands.
    announceNativeTrack({ provider: "netease", id: String(id) }, toTrackDisplay(song));

    const result = await resolveSongUrl({ id, fee, pc, name, local }, setting.songLevel);
    // Given up, or the backend moved on to it by itself.
    if (!isWanted() || isNativeAdvanceHoldActiveFor(id)) return;
    if (result) {
      failedSongs.clear();
      console.log(`[Player] Creating sound instance with ${result.source} URL: ${result.url}`);
      const command = room.pendingWebPlayback;
      if (!isTauri() && command?.songId === id) {
        const clock = room.multi?.clock;
        const play = clock ? !room.multi?.paused : (command.autoPlay ?? music.getPlayState);
        music.isLoadingSong = true;
        const sound = createSound(result.url, play, {
          songId: id,
          initialPosition: clock
            ? multiPosition(clock, performance.now()) / 1000
            : command.position,
        });
        if (!sound) {
          fail("error");
          return;
        }
        room.mirrorRemoteChange(() => music.setPlayState(play));
        sound.once("load", () => room.applyPendingWebPlayback());
      } else {
        createSound(result.url, true, { songId: id });
      }
      return;
    }
    console.warn(`[Player] No URL resolved for ${id}`);
    $message.warning(t("general.message.playError"));
    if (room.isMultiRoom) {
      fail("error");
      return;
    }
    if (failedSongs.add(id)) {
      fail("error");
      music.setPlayState(false);
    } else {
      music.setPlaySongIndex("next");
    }
  };

  const load = async (song: SongData | null | undefined, own: number): Promise<void> => {
    if (own !== generation) return;
    if (!song?.id) {
      console.error("[Player] asked to load a song without an id:", song);
      if (!music.getPlaySongData) {
        fail("idle");
        music.setPlayState(false);
      }
      return;
    }
    const isWanted = () => own === generation && sameId(music.getPlaySongData?.id, song.id);
    try {
      console.log(`[Player] Loading ID: ${song.id}, Fee: ${song.fee}, Level: ${setting.songLevel}`);
      if (!isTakenCareOf(song)) {
        if (song.local?.uri) playLocalFile(song);
        else await playRemote(song, isWanted);
      }
    } catch (err) {
      if (!isWanted()) return;
      console.error("[Player] Failed to load the song:", err);
      if (!room.isMultiRoom && music.getPlaylists[0] && music.getPlayState) {
        $message.warning(t("general.message.playError"));
        music.setPlaySongIndex("next");
      } else {
        fail("error");
      }
    } finally {
      // A song that cannot be played has its lyrics all the same.
      if (isWanted()) void loadLyrics(song);
    }
  };

  /** Skipping through a queue loads only the song it stops at. */
  const loadSoon = debounce(500, (song: SongData, own: number) => void load(song, own));
  /** Drops whatever is being loaded or waiting to be. */
  const abandon = () => {
    loadSoon.cancel({ upcomingOnly: true });
    return ++generation;
  };
  const loadNow = (song: SongData | null | undefined) => load(song, abandon());

  /** The backend started an FM song that no sound follows yet. */
  const attachFmPlayback = ({ data }: FmPlaybackEvent) => {
    const { nativeFmSession, persistData } = music;
    if (bootAdopting.value || !nativeFmSession || !persistData.personalFmMode) return;
    const { identity, musicId } = data;
    if (identity?.provider !== "netease" || !musicId?.startsWith("local:")) return;
    const song = music.getPlaySongData;
    if (!song || String(song.id) !== identity.id) return;
    const sound = activeSound.value;
    if (isBackendSound(sound) && !sound.isDestroyed()) return;
    const sourceUrl = musicId.slice("local:".length);
    if (!sourceUrl) return;
    createSound(sourceUrl, nativeFmSession.desiredPlaying, {
      songId: song.id,
      attachIdentity: identity,
    });
    void loadLyrics(song);
  };

  const restorePlayback = () => {
    if (music.getPlaylists[0] && music.getPlaySongData) void loadNow(music.getPlaySongData);
  };

  let unsubscribeFm: (() => void) | undefined;
  let nativeRoom: ReturnType<typeof setupNativeRoomPlayback> | undefined;
  /**
   * The Rust process — and playback — outlives the WebView on Android: the page is destroyed and
   * reloaded while audio keeps going. Ask the backend what it is playing BEFORE touching the restored
   * (stale) snapshot, otherwise we resolve a URL for the track that was playing when the app was
   * backgrounded and cut off live audio.
   */
  const adoptBackend = async () => {
    try {
      nativeRoom = setupNativeRoomPlayback(({ sourceUrl, identity, isPlaying }) => {
        const song = music.getPlaySongData;
        if (!song) return;
        abandon();
        createSound(sourceUrl, isPlaying, { songId: song.id, attachIdentity: identity });
        void loadLyrics(song);
      });
      unsubscribeFm = await setupNativePersonalFm(attachFmPlayback);
      backendSession = await adoptNativeBackendSession();
    } catch (err) {
      console.warn("[Player] Backend session adoption failed:", err);
    }
    // Adoption moves playSongIndex, which fires the song watcher below. The load is driven from here
    // so that `backendSession` is used exactly once.
    loadSoon.cancel({ upcomingOnly: true });
    if (!room.isInRoom) music.ensureShuffledInRandomMode();
    bootAdopting.value = false;
    const roomOwnsPlayback = nativeRoom?.finishBoot(!!backendSession);
    if (backendSession) restorePlayback();
    else if (!roomOwnsPlayback && !music.nativeFmSession && !room.isMultiRoom) {
      if (music.persistData.personalFmMode) music.setPersonalFmMode(true);
      else restorePlayback();
    }
    // The load takes it synchronously when the ids match. What is left describes a track we are not
    // loading, and must not be applied to some later selection of the same song.
    backendSession = null;
  };

  onMounted(() => {
    window.$getPlaySongData = loadNow;
    if (isTauri()) {
      void adoptBackend();
      return;
    }
    // 随机模式的顺序装在队列里，所以在读索引的人（恢复播放）之前先把队列摆正。老版本升级上来时
    // 才真的会动，之后都是空转。Tauri 下排列归后端：要先采纳它手里已有的那份，采纳不到才请求重洗。
    if (!room.isMultiRoom) {
      music.ensureShuffledInRandomMode();
      restorePlayback();
    }
  });
  onUnmounted(() => {
    nativeRoom?.dispose();
    unsubscribeFm?.();
  });

  // Switching ownership invalidates a URL request even before the first FM row arrives.
  watch(
    () => music.persistData.personalFmMode,
    () => {
      if (isTauri()) abandon();
    },
    { flush: "sync" },
  );

  watch(
    () => music.getPlaySongData,
    (song, last) => {
      // 以歌曲 ID 判定是否切歌：队列被整体替换时对象引用必然变化，但同一首歌不应重新加载；
      // 不同的歌（即使处于相同索引）必须加载。
      if (song?.id === last?.id) return;
      const own = abandon();
      if (room.mirroringNativePlaylist) {
        if (song?.id && !bootAdopting.value && isBackendSound(activeSound.value)) {
          // A later TrackChanged can point at this same row without firing the song watcher again.
          music.resetSongLyricState();
          void loadLyrics(song);
        } else if (!song?.id) {
          failedSongs.clear();
          document.title = sessionStorage.getItem("siteTitle") ?? import.meta.env.VITE_SITE_TITLE;
        }
        broadcastPlayerState();
        return;
      }
      if (bootAdopting.value || (isTauri() && music.persistData.personalFmMode)) {
        if (!bootAdopting.value && song?.id) void loadLyrics(song);
        broadcastPlayerState();
        return;
      }
      if (!song?.id) {
        failedSongs.clear();
        document.title = sessionStorage.getItem("siteTitle") ?? import.meta.env.VITE_SITE_TITLE;
      }
      // During AutoMix crossfade, don't reset time — adoptIncomingSound handles it. Resetting here
      // causes duration=0 because the incoming sound's play() is async and checkAudioTime only updates
      // when playing() returns true.
      if (!getAutoMixEngine().isHandoffActive() && !isNativeAdvanceHoldActiveFor(song?.id)) {
        music.setPlaySongTime({ currentTime: 0, duration: 0 });
      }
      if (song?.id) loadSoon(song, own);
      broadcastPlayerState();

      // 一起听歌：发送切歌命令（房主和房客均可）
      if (room.isInRoom && !room.isMultiRoom && song?.id && !room.isProcessingRemoteCommand)
        room.sendPlayCommand("GOTO");
    },
    { flush: "sync" },
  );

  // Apart from the loading above, which leaves personal FM and an adopted session to the backend.
  if (isTauri()) {
    watch(
      () => trayTooltip(music.getPlaySongData),
      (tooltip) => void windowManager.setTrayTooltip(tooltip).catch(() => {}),
    );
  }

  return { loadNow };
};
