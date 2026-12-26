import { onBeforeUnmount, ref } from "vue";
import { debounce } from "throttle-debounce";
import {
  amllPrimaryArtist,
  searchAmllLyrics,
  type AmllFailure,
  type AmllSongItem,
} from "@/utils/lyrics/amllTtmlApi";
import type { LocalTrack } from "@/utils/library/localLibrary";

/** How many rows one search asks for. */
const PAGE_SIZE = 30;

/**
 * One search, plus the title-only retry.
 *
 * `artistName` is an AND term, so a tag that spells the artist differently from
 * the library — a collaboration, a romanisation, a trailing "(CV. …)" — turns a
 * findable track into zero results. Dropping it is what a person does by hand at
 * this point, and `droppedArtist` lets the caller empty the box so the list on
 * screen matches the query behind it.
 */
const searchWithFallback = async (musicName: string, artistName: string) => {
  const first = await searchAmllLyrics({ musicName, artistName, pageSize: PAGE_SIZE });
  const worthRetrying =
    musicName && artistName && first.result === "ok" && !first.data.items.length;
  if (!worthRetrying) return { outcome: first, droppedArtist: false };

  const retry = await searchAmllLyrics({ musicName, pageSize: PAGE_SIZE });
  // Keep the artist-scoped answer when the wider one adds nothing: a failure
  // there says nothing about the library, and reporting it would be misleading.
  const wider = retry.result === "ok" && retry.data.items.length > 0;
  return { outcome: wider ? retry : first, droppedArtist: wider };
};

/** Searching the AMLL library by title and artist: a local file has no Netease id to look up. */
export function useAmllSearch() {
  const title = ref("");
  const artist = ref("");
  const searching = ref(false);
  const results = ref<AmllSongItem[]>([]);
  const total = ref(0);
  /** What the last finished search ran into, so the empty state can say which. */
  const failure = ref<AmllFailure | null>(null);
  /** Only the newest search may write `results`; a slow earlier one is dropped. */
  let generation = 0;

  const show = (items: AmllSongItem[] = [], count = 0, ranInto: AmllFailure | null = null) => {
    results.value = items;
    total.value = count;
    failure.value = ranInto;
  };

  /**
   * Run whatever the two inputs currently describe.
   *
   * Only the prefilled paths ask for the fallback: while the user is typing,
   * silently dropping a term they can see would be a lie.
   *
   * Answers whether it actually wrote `results`: a search abandoned mid-flight
   * leaves someone else's rows in place, and importing one of those would put
   * the wrong words on the track.
   */
  const run = async (fallbackToTitle = false): Promise<boolean> => {
    const mine = ++generation;
    const musicName = title.value.trim();
    const artistName = artist.value.trim();
    if (!musicName && !artistName) {
      show();
      return true;
    }

    searching.value = true;
    try {
      const { outcome, droppedArtist } = fallbackToTitle
        ? await searchWithFallback(musicName, artistName)
        : {
            outcome: await searchAmllLyrics({ musicName, artistName, pageSize: PAGE_SIZE }),
            droppedArtist: false,
          };
      // A newer keystroke already started its own search; this answer is stale.
      if (mine !== generation) return false;
      if (droppedArtist) artist.value = "";
      if (outcome.result !== "ok") {
        show([], 0, outcome.result);
        return true;
      }
      const { items, pagination } = outcome.data;
      show(items, pagination.total, items.length ? null : "missing");
      return true;
    } finally {
      if (mine === generation) searching.value = false;
    }
  };

  const runSoon = debounce(350, () => void run());
  const cancelSoon = () => runSoon.cancel({ upcomingOnly: true });
  onBeforeUnmount(cancelSoon);

  return {
    title,
    artist,
    searching,
    results,
    total,
    failure,
    /** While the user types. */
    runSoon,
    /** From the file's own tags, which is the answer most of the time. */
    runFor: (track: LocalTrack) => {
      cancelSoon();
      title.value = track.title || track.displayName;
      artist.value = amllPrimaryArtist(track.artist);
      return run(true);
    },
    clear: () => show(),
    /** The track is another one: nothing still on its way may land. */
    abandon: () => {
      cancelSoon();
      generation++;
      show();
    },
  };
}
