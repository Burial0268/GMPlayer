import { nextTick, shallowRef } from "vue";
import { useRouter } from "vue-router";
import type { SongData } from "@/store/musicTypes";
import { musicStore } from "@/store";
import { stopActiveSound } from "@/utils/AudioContext";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";

export type QueueSource = SongData[] | (() => SongData[] | Promise<SongData[]>) | null;

/** The whole list to queue; the rows on screen if there is none or it cannot be had. */
const resolveQueue = async (source: QueueSource, visible: SongData[]) => {
  try {
    const queue = typeof source === "function" ? await source() : source;
    if (queue?.length) return queue;
  } catch (err) {
    console.warn("queue-data failed, queueing the visible rows", err);
  }
  return visible;
};

/** Plays a song of the list and queues the list behind it. */
export const useSongPlay = (visible: () => SongData[], source: () => QueueSource) => {
  const music = musicStore();
  const router = useRouter();
  /** The row that was tapped and is not playing yet: lit first, and only then is the song switched. */
  const pendingSong = shallowRef<SongData | null>(null);

  const playSong = async (song: SongData) => {
    if (pendingSong.value === song || music.queueIsReadOnly()) return;
    // The page may be left while this waits; the one that was tapped counts.
    const page = router.currentRoute.value.name;
    pendingSong.value = song;
    try {
      // The switch renders the list and the play bar anew, and nothing is painted until that is
      // done. `nextTick` first: on a slow machine the yield's timer can come before the paint.
      await nextTick();
      await yieldToBrowser();
      if (pendingSong.value !== song) return;
      // The queue before the play state, or the old queue starts to play.
      const queue = await resolveQueue(source(), visible());
      // Another row was tapped, or a group room took over meanwhile.
      if (pendingSong.value !== song || music.isMultiRoom) return;
      if (music.getPersonalFmMode) {
        stopActiveSound();
        music.setPersonalFmMode(false);
      }
      music.setPlayState(true);
      if (page !== "history") music.setPlaylists(queue);
      music.setPlayListMode(page === "user-cloud" ? "cloud" : "list");
      music.addSongToPlaylists(song);
    } finally {
      if (pendingSong.value === song) pendingSong.value = null;
    }
  };

  return { pendingSong, playSong };
};
