import type { MusicStore } from "@/store/musicData";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { isTauri } from "../../tauri/core/runtime";
import { AudioContextManager } from "../AudioContextManager";
import { seekActiveSound } from "./transport";

/** Names the current song to the browser's media controls and takes their buttons. */
export const updateMediaSession = (music: MusicStore): void => {
  // On Tauri (desktop & Android), Rust owns the OS media session in both directions
  // (`src-tauri/src/media`). Registering `navigator.mediaSession` inside Android WebView creates a
  // second competing session whose `"pause"` action handler can fire on background transitions and
  // silently pause native playback.
  if (isTauri() || !("mediaSession" in navigator)) return;
  const song = music.getPlaySongData;
  if (!Object.keys(song ?? {}).length) return;

  const picUrl = song.album?.picUrl;
  const session = navigator.mediaSession;
  session.metadata = new MediaMetadata({
    title: song.name,
    artist: song.artist.map((artist) => artist.name).join(" & "),
    album: song.album?.name || "",
    // Two sizes so the OS picks the one it wants (`coverUrl` snaps to its steps, so a 96 would
    // be this 128 again) — but for a local file both are the same asset URL, since the resize
    // hint is Netease's and the scheme rewrite would break the asset protocol's origin.
    artwork: picUrl
      ? [
          { src: coverUrl(picUrl, 128), sizes: "128x128" },
          { src: coverUrl(picUrl, 512), sizes: "512x512" },
        ]
      : [],
  });
  session.setActionHandler("nexttrack", () => music.setPlaySongIndex("next"));
  session.setActionHandler("previoustrack", () => music.setPlaySongIndex("prev"));
  session.setActionHandler("play", () => music.setPlayState(true));
  session.setActionHandler("pause", () => music.setPlayState(false));

  if (!AudioContextManager.isMobile()) return;
  try {
    session.setActionHandler("seekto", ({ seekTime }) => {
      if (seekTime !== undefined) seekActiveSound(seekTime);
    });
  } catch {
    // seekto not supported
  }
};
