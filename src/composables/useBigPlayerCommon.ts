import { ref, computed, nextTick, type Ref } from "vue";
import { useLayerNavigation } from "@/utils/navigation";
import { musicStore, settingStore } from "@/store";
import { activeSound, seekActiveSound } from "@/utils/AudioContext";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { useAutoMixVisual } from "./useAutoMixVisual";

export function useBigPlayerCommon(isMobile: Ref<boolean>) {
  const navigation = useLayerNavigation();
  const music = musicStore();
  const setting = settingStore();

  // --- Cover image URLs ---
  // Through `coverUrl` because a local track's cover is an asset-protocol URL:
  // the old unconditional `http:` → `https:` rewrite turned
  // `http://asset.localhost/…` into an origin with no protocol handler, and
  // AMLL's `setAlbum` then retried a network fetch until it gave up.
  //
  // Past the equal-power point of an AutoMix crossfade the incoming song leads: the background
  // takes only a URL, so it switches there with its own transition, and when the store catches up
  // at the end of the mix the URL is already the one it holds.
  const mix = useAutoMixVisual();
  const visualPicUrl = computed(
    () => ((mix.pastMidpoint.value && mix.incoming.value) || music.getPlaySongData)?.album?.picUrl,
  );
  // Only the background reads it, and both renderers blur it (AMLL shrinks it to 32×32): an
  // original can be 2048 px and over, decoded in full on every song change.
  const coverImageUrl = computed(() => coverUrl(visualPicUrl.value, 512));

  // The resize hint is Netease's; a file on disk is served as-is.
  // The mobile artwork follows the playing song, not the midpoint switch: it blends the incoming
  // cover over itself (MobileCoverFrame's overlay), so switching it here would cut mid-blend.
  const coverImageUrl500 = computed(() => coverUrl(music.getPlaySongData?.album?.picUrl, 500));

  // --- Song metadata ---
  const artistList = computed(() => music.getPlaySongData?.artist ?? []);
  const songName = computed(() => music.getPlaySongData?.name ?? "");

  // --- Has lyrics ---
  // Any real line counts, however few; a placeholder notice does not.
  const hasLyrics = computed(
    () => !!music.getPlaySongLyric?.lrc?.length && !music.getPlaySongLyric.placeholder,
  );
  // setPlaySongLyric always leaves at least a placeholder line, so an empty lrc is a reset whose
  // fetch has not answered yet.
  const lyricsPending = computed(() => !music.getPlaySongLyric?.lrc?.length);

  // --- Lyric mouse/scroll ---
  const lrcMouseStatus = ref(false);

  const lyricsScroll = (index: number) => {
    const lrcType = !music.getPlaySongLyric.hasYrc || !setting.showYrc ? "lrc" : "yrc";
    const el = document.getElementById(lrcType + index);
    if (!el || lrcMouseStatus.value) return;

    const container = el.parentElement;
    if (!container) return;

    const containerHeight = container.clientHeight;
    const scrollDistance = el.offsetTop - container.offsetTop - containerHeight * 0.35;

    container.scrollTo({
      top: scrollDistance,
      behavior: "smooth",
    });
  };

  const lrcAllLeave = () => {
    lrcMouseStatus.value = false;
    lyricsScroll(music.getPlaySongLyricIndex);
  };

  const lrcTextClick = (time: number) => {
    if (activeSound.value) {
      seekActiveSound(time);
      music.setPlayState(true);
    }
    lrcMouseStatus.value = false;
  };

  // --- Actions ---
  const closeBigPlayer = () => {
    navigation.closeTop("player");
  };

  const handleProgressSeek = (val: number) => {
    if (music.getPlaySongTime?.duration) {
      seekActiveSound(val);
    }
  };

  // `beforeOpen` runs first and answers whether to go on (the mobile player retracts).
  const toComment = async (beforeOpen?: () => Promise<boolean>) => {
    // A local file has no comment thread, and `/comment?id=-N` would ask Netease
    // for one anyway — the view fetches on mount. The button is hidden for local
    // tracks; this is the guard for the paths that reach the handler directly.
    if (music.getPlaySongData?.local?.uri) return;
    // Read before waiting: the track can change while the player retracts.
    const id = music.getPlaySongData ? music.getPlaySongData.id : null;
    if (beforeOpen && !(await beforeOpen())) return;
    navigation.openPage({ path: "/comment", query: { id } });
  };

  // --- Name overflow detection (mobile) ---
  const isNameOverflow = ref(false);
  const nameWrapperRef = ref<HTMLElement | null>(null);
  const nameTextRef = ref<HTMLElement | null>(null);

  const checkNameOverflow = () => {
    if (!isMobile.value) return;
    nextTick(() => {
      const wrapper = nameWrapperRef.value;
      const text = nameTextRef.value;
      if (wrapper && text) {
        const inner = text.querySelector(".name-inner") as HTMLElement | null;
        if (inner) {
          isNameOverflow.value = inner.scrollWidth > wrapper.clientWidth;
        }
      }
    });
  };

  return {
    coverImageUrl,
    coverImageUrl500,
    artistList,
    songName,
    hasLyrics,
    lyricsPending,
    lrcMouseStatus,
    lyricsScroll,
    lrcAllLeave,
    lrcTextClick,
    closeBigPlayer,
    handleProgressSeek,
    toComment,
    isNameOverflow,
    nameWrapperRef,
    nameTextRef,
    checkNameOverflow,
  };
}
