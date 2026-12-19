import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { musicStore, siteStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { useLayerNavigation } from "@/utils/navigation";
import { useLyricShare } from "@/composables/useLyricShare";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";

/** The most lines a card holds. */
export const MAX_LINES = 5;

/** A lyric line as the share layer lists and copies it. */
export interface LyricShareLine {
  text: string;
  /** Translation / romanisation, already filtered by the display settings. */
  subs: string[];
}

/** A row of the share list: one lyric line, background vocals riding inside it. */
export interface ShareRow {
  key: number;
  line: LyricShareLine;
  words: AMLLLine["words"];
}

type Moment = "open" | "hide" | "leave";

/**
 * One opening of the share layer: the lyric it was asked for, the lines picked from it, the song,
 * and the three moments of its life. It opens (before its first render), hides (its leave
 * transition starts: work in flight stops, what is shown stays) and has left (the transition is
 * over: everything goes). Each part of the layer takes this first and registers what those
 * moments mean for it, so nothing is reset from outside.
 */
export function useShareContext() {
  const { t } = useI18n();
  const music = musicStore();
  const site = siteStore();
  const navigation = useLayerNavigation();
  const { request, clear } = useLyricShare();
  const { isMobile } = useResponsiveLayout();

  const visible = computed(() => navigation.playerShareVisible.value && Boolean(request.value));

  // Every line AMLL shows as a row is selectable, `♪` and `……` included: the
  // list mirrors the view. Background vocals ride inside their main line's row.
  const usable = computed(() =>
    (request.value?.lines ?? []).flatMap((line, raw) => (line.isBG ? [] : [{ line, raw }])),
  );
  const rows = computed<ShareRow[]>(() =>
    usable.value.map(({ line }, key) => ({
      key,
      line: {
        text: line.words.map((w) => w.word).join(""),
        subs: [line.translatedLyric, line.romanLyric].filter((s): s is string =>
          Boolean(s?.trim()),
        ),
      },
      words: line.words,
    })),
  );
  // A background line has no row of its own: take the main line before it.
  const originIndex = computed(() => {
    const pressed = request.value?.lineIndex ?? 0;
    return usable.value.reduce((found, { raw }, i) => (raw <= pressed ? i : found), 0);
  });
  const originRow = computed<ShareRow | undefined>(() => rows.value[originIndex.value]);

  // Up to five lines, in lyric order, not necessarily consecutive.
  const picked = ref<number[]>([]);
  const pickedRows = computed(() => picked.value.flatMap((i) => rows.value[i] ?? []));
  const isPicked = (index: number) => picked.value.includes(index);
  // Tapping a picked line drops it.
  function toggle(index: number) {
    const current = picked.value;
    if (current.includes(index)) {
      picked.value = current.filter((i) => i !== index);
      return;
    }
    if (current.length >= MAX_LINES) {
      window.$message.warning(t("player.share.limit", { max: MAX_LINES }));
      return;
    }
    picked.value = [...current, index].sort((a, b) => a - b);
  }

  // Snapshot the track and its palette on open so playback advancing to the next song while the
  // share layer is open does not mix the old lyrics/cached cover with the next track's metadata.
  const songSnapshot = shallowRef<SongData | undefined>(music.getPlaySongData);
  const themeRgbSnapshot = ref(site.songPicColor);
  const song = computed(() => songSnapshot.value);
  const themeRgb = computed(() => themeRgbSnapshot.value);
  // PlayerCover's size, so the header shows an image that is already decoded.
  const cover = computed(() => coverUrl(song.value?.album?.picUrl, 1024));
  const artists = computed(() => (song.value?.artist ?? []).map((a) => a.name).join(" / "));
  const fileName = computed(() => [song.value?.name, artists.value].filter(Boolean).join(" - "));

  /** Runs a task of the layer, reporting its failure. */
  async function run(task: () => Promise<unknown>) {
    try {
      await task();
    } catch (error) {
      console.error("[lyricShare]", error);
      window.$message.error(t("player.share.failed"));
    }
  }

  const hooks: Record<Moment, (() => void)[]> = { open: [], hide: [], leave: [] };
  const fire = (moment: Moment) => hooks[moment].forEach((hook) => hook());
  watch(visible, (shown) => fire(shown ? "open" : "hide"));
  hooks.open.push(() => {
    songSnapshot.value = music.getPlaySongData;
    themeRgbSnapshot.value = site.songPicColor;
    picked.value = [originIndex.value];
  });

  // A share layer restored from history (reload, forward) has nothing to show.
  watch(
    () => navigation.playerShareVisible.value && !request.value,
    (stale) => stale && navigation.closeTop("share"),
    { immediate: true },
  );
  onScopeDispose(() => {
    if (request.value) clear();
  });

  return {
    visible,
    isMobile,
    request,
    rows,
    originIndex,
    originRow,
    picked,
    pickedRows,
    isPicked,
    toggle,
    unpickAll: () => (picked.value = []),
    song,
    themeRgb,
    cover,
    artists,
    fileName,
    run,
    close: () => navigation.closeTop("share"),
    onOpen: (hook: () => void) => hooks.open.push(hook),
    onHide: (hook: () => void) => hooks.hide.push(hook),
    onLeave: (hook: () => void) => hooks.leave.push(hook),
    /** The leave transition is over. */
    leave() {
      // Reopened while the last one was still fading out: this is the retired node's
      // `@after-leave`, and the session it would wipe is the new one.
      if (visible.value) return;
      fire("leave");
      clear();
    },
  };
}

export type ShareContext = ReturnType<typeof useShareContext>;
