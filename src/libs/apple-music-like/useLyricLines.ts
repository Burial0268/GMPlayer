import { onBeforeUnmount, shallowRef, toRaw, watch, type Ref } from "vue";
import { musicStore, settingStore } from "@/store";
import { getProcessedLyrics, hasRealLyrics, type AMLLLine } from "@gmplayer/lyrics";
import { holdLyricSegmenter, prepareLyricSegments } from "@/utils/lyrics/segmenter";

/** The song's lines as the lyric settings ask for them, cut into words before they are placed. */
export function useLyricLines(shown: Ref<boolean>, place: (lines: AMLLLine[]) => void) {
  const music = musicStore();
  const setting = settingStore();
  const lines = shallowRef<AMLLLine[]>([]);
  // Bumped per lyric change, so a late segmenter answer cannot apply a song the user left.
  let generation = 0;

  // On screen the segmenter stays up, so a track change is cut as fast as it ever was.
  let releaseSegmenter: (() => void) | undefined;
  watch(
    shown,
    (visible) => {
      releaseSegmenter?.();
      releaseSegmenter = visible ? holdLyricSegmenter() : undefined;
    },
    { immediate: true },
  );
  onBeforeUnmount(() => releaseSegmenter?.());

  watch(
    () => [
      music.songLyric,
      setting.showYrc,
      setting.showRoma,
      setting.showTransl,
      setting.showRuby,
    ],
    () => {
      const lyric = toRaw(music.songLyric);
      const mine = ++generation;
      if (!lyric || !hasRealLyrics(lyric)) {
        lines.value = [];
        place([]);
        return;
      }

      const { showYrc, showRoma, showTransl, showRuby } = setting;
      // No defensive copy: AMLL's setLyricLines() structuredClones the input into
      // its own currentLyricLines/processedLines before touching it, so the array
      // we hand over (and the processedLyrics cache it points into) is never
      // mutated from there.
      const next = getProcessedLyrics(lyric, { showYrc, showRoma, showTransl, showRuby });
      // AMLL segments each line's whole text while laying it out; have the worker cut them first.
      // Warm, that is a few ms; cold, it gives up after a bounded wait and lines lay out natively.
      const { ready, late } = prepareLyricSegments(
        next.flatMap((line) => [
          line.words.map((word) => word.word).join(""),
          line.translatedLyric,
          line.romanLyric,
        ]),
      );
      void ready.then(() => {
        if (mine !== generation) return;
        lines.value = next;
        place(next);
      });
      // AMLL keeps a laid-out line's breaks, so a late answer only shows if the lines are handed
      // over again. Done once, and only when the worker's cut differs from the native one.
      void late.then((changed) => {
        if (changed && mine === generation) place(next);
      });
    },
    { immediate: true },
  );

  return lines;
}
