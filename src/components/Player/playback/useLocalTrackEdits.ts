import { onMounted, onUnmounted } from "vue";
import { localLibraryStore, musicStore } from "@/store";
import { publishNativeManifest } from "@/utils/AudioContext/native/NativeManifestPublisher";
import {
  onLocalTracksChanged,
  type LocalTracksChanged,
} from "@/utils/library/localLibraryMutations";
import { broadcastPlayerState } from "@/utils/tauri/player/communication";
import { loadLyrics } from "./useSongLyrics";

/**
 * A local track's data changed under us — a tag correction, a picked cover, an imported lyric — and
 * the playing state has to follow. Nothing else re-reads it: a queued row is a whole `SongData`
 * snapshot taken when it was queued, and the bar, the queue panel and the other windows draw that.
 *
 * Here and not in the store: `store/musicData` already imports the local library's store.
 */
export const useLocalTrackEdits = () => {
  const music = musicStore();

  const apply = async ({ kind, keys: changed }: LocalTracksChanged) => {
    // A track that did not exist a moment ago is neither queued nor playing.
    if (kind === "added") return;
    const keys = new Set(changed);
    const isChanged = (song: { local?: { uri?: unknown } } | null | undefined) =>
      typeof song?.local?.uri === "string" && keys.has(song.local.uri);

    if (kind === "lyric") {
      // Only the playing track's lyric is ever loaded. The other windows get it from the watcher on
      // `songLyric`.
      const playing = music.getPlaySongData;
      if (playing && isChanged(playing)) await loadLyrics(playing);
      return;
    }

    // Tags and covers live on the row. Most edits are to tracks that are not queued.
    const { persistData } = music;
    if (!persistData.playlists.some(isChanged)) return;
    const refreshed = await localLibraryStore().refreshRows(persistData.playlists);
    // Replaced, not mutated: queue entries are `markRaw`'d (see `utils/rawEntry`).
    if (refreshed !== persistData.playlists) persistData.playlists = refreshed;
    // The song's id comes from its path, which an edit cannot change, so no watcher fires for these.
    broadcastPlayerState();
    // The OS media session resolves its metadata from the manifest, and re-announcing the playing
    // track is a no-op by design (`set_announcement` refuses a current identity).
    publishNativeManifest({ force: true });
  };

  let unsubscribe: (() => void) | undefined;
  onMounted(() => {
    unsubscribe = onLocalTracksChanged((change) => void apply(change));
  });
  onUnmounted(() => unsubscribe?.());
};
