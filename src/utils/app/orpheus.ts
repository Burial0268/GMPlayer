import { getMusicDetail } from "@/api/song";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { usePlayAllSong } from "@/composables/usePlayAllSong";
import { useLayerNavigation } from "@/utils/navigation";
import { songEntry } from "@/utils/ncm/transformSongData";
import { parseOrpheus } from "./parseOrpheus";

export { parseOrpheus } from "./parseOrpheus";

export interface PendingOrpheusUrl {
  id: number;
  url: string;
}

export async function handleOrpheusUrl(url: string): Promise<void> {
  const payload = parseOrpheus(url);
  if (!payload) return;

  switch (payload.type) {
    case "song": {
      if (payload.cmd !== "play") return;
      const response = await getMusicDetail(payload.id);
      const track = response.songs?.[0];
      if (track) usePlayAllSong().playAllSong([songEntry(track)]);
      return;
    }
    case "album":
      await useLayerNavigation().openPage({ path: "/album", query: { id: payload.id } });
      return;
    case "playlist":
      await useLayerNavigation().openPage({
        path: "/playlist",
        query: { id: payload.id, page: "1" },
      });
      return;
    default:
      return;
  }
}

/** Subscribe before reading pending URLs so new events cannot fall in the gap. */
export async function listenForOrpheusUrls(
  onUrl: (entry: PendingOrpheusUrl) => void,
): Promise<PendingOrpheusUrl[]> {
  if (getCurrentWindow().label !== "main") return [];

  await listen<PendingOrpheusUrl>("orpheus://pending", ({ payload }) => onUrl(payload));
  return invoke<PendingOrpheusUrl[]>("orpheus_pending_urls");
}

export async function acknowledgeOrpheusUrl(id: number): Promise<boolean> {
  return invoke<boolean>("orpheus_ack_url", { id });
}
