import type { NativePlannerStatus } from "@gmplayer/audio-protocol";
import { isTauri } from "../../../tauri/core/runtime";
import { isNativePersonalFmActive } from "./signals";

/** How long the backend may take to begin its advance (`loadingAudio`, sent at once)... */
const START_TIMEOUT_MS = 2500;
/** ...and then to download the next source. */
const LOAD_TIMEOUT_MS = 20_000;

/**
 * Who moves on when a track ends. The backend does so by itself, also while the page is frozen in
 * the background, when it was given the songs to go on with. The page's own way (`end`) is held
 * back meanwhile, and taken when no advance lands: an expired URL, a failed load, nothing left.
 */
export class BackendAdvance {
  /**
   * The backend has a queue window. Holds for several advances: waking up replays them faster
   * than the window could be sent again.
   */
  hasWindow = false;
  /** The last the planner said of itself. */
  planner: NativePlannerStatus | null = null;
  /** The planner has a manifest to go by, and so owns every advance. */
  plannerActive = false;
  /** The track ended, and the backend's next one has not come yet. */
  pending = false;
  private fallback: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly onMissed: () => void) {}

  get isBackendOwned(): boolean {
    return isTauri() && (this.plannerActive || this.hasWindow);
  }

  begin(): void {
    this.pending = true;
    this.wait(START_TIMEOUT_MS);
  }

  /** The backend began its advance and gets the time to load. */
  loading(): void {
    if (this.pending) this.wait(LOAD_TIMEOUT_MS);
  }

  /** The radio's next song may take any time: Rust refills it, and the page has no other. */
  beginRadio(): void {
    this.settle();
    this.pending = true;
  }

  settle(): void {
    this.pending = false;
    clearTimeout(this.fallback);
  }

  onPlannerStatus(planner: NativePlannerStatus): void {
    this.planner = planner;
    // Where only the server knows the next track (listen together), there is a manifest but
    // advancing is off: taken for active, every track change would wait for the fallback.
    this.plannerActive =
      planner.manifestRevision > 0 && planner.enabled !== false && !planner.exhausted;
  }

  private wait(ms: number): void {
    clearTimeout(this.fallback);
    if (isNativePersonalFmActive()) return;
    this.fallback = setTimeout(this.onMissed, ms);
  }
}
