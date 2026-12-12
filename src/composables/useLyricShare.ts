import { shallowRef } from "vue";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import { useLayerNavigation } from "@/utils/navigation";

/** Where the pressed line sat and how AMLL drew it, so the share list can take its place. */
export interface LyricShareOrigin {
  rect: DOMRect;
  fontSize: number;
  padding: string;
}

export interface LyricShareRequest {
  lines: AMLLLine[];
  lineIndex: number;
  origin: LyricShareOrigin;
}

export type LyricOriginMeasurer = (lineIndex: number) => LyricShareOrigin | null;

// The lyrics view asks, the player's share layer answers: they sit in different
// branches of the player and the layer history cannot carry DOM geometry.
const request = shallowRef<LyricShareRequest>();
let activeMeasurer: LyricOriginMeasurer | null = null;

/**
 * Registers the mounted LyricPlayer's live origin measurer so LyricShare can track
 * AMLL's real column bounds, font size, and padding across window resizes.
 */
export function registerLyricOriginMeasurer(measurer: LyricOriginMeasurer): () => void {
  activeMeasurer = measurer;
  return () => {
    if (activeMeasurer === measurer) activeMeasurer = null;
  };
}

export function measureLiveLyricOrigin(lineIndex: number): LyricShareOrigin | null {
  return activeMeasurer ? activeMeasurer(lineIndex) : null;
}

export function useLyricShare() {
  const navigation = useLayerNavigation();
  return {
    request,
    open(next: LyricShareRequest) {
      request.value = next;
      void navigation.openShare();
    },
    /** Called once the layer has left, so the content stays put while it fades. */
    clear() {
      request.value = undefined;
    },
  };
}
