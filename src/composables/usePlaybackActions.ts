import { computed } from "vue";
import { PlayCycle, PlayOnce, ShuffleOne } from "@icon-park/vue-next";
import { musicStore } from "@/store";

const MODE_ICONS = { normal: PlayCycle, random: ShuffleOne, single: PlayOnce } as const;

/** What the big player's buttons do and show, the same in every layout. */
export function usePlaybackActions() {
  const music = musicStore();

  const liked = computed(
    () => !!music.getPlaySongData && music.getSongIsLike(music.getPlaySongData.id),
  );
  const toggleLike = () => {
    const song = music.getPlaySongData;
    if (song) music.changeLikeList(song.id, !liked.value);
  };

  const playModeIcon = computed(() => MODE_ICONS[music.getPlaySongMode]);

  // A loading track blocks the button; one that only rebuffers can still be paused.
  const playBlocked = computed(() => music.getTransportBlocked);
  const togglePlay = () => {
    if (!playBlocked.value) music.setPlayState(!music.getPlayState);
  };

  return { liked, toggleLike, playModeIcon, playBlocked, togglePlay };
}
