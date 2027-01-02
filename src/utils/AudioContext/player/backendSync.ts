import type { MusicStore } from "@/store/musicData";
import { SoundManager } from "../sound/SoundManager";
import { isBackendSound, type ISound } from "../sound/types";
import { getAudioBackendTransport } from "../../tauri/audio/transport";
import { logNative } from "../../tauri/core/nativeLog";
import { isTauri } from "../../tauri/core/runtime";
import { isPageVisible } from "./pageVisibility";

const REQUEST_GAP_MS = 250;
const AUDIT_GAP_MS = 2000;
const ANSWER_TIMEOUT_MS = 600;

let lastRequestAt = 0;
let lastAuditAt = 0;
let resyncing = false;

const requestBackendStatus = (): void => {
  if (!isBackendSound(SoundManager.getCurrentSound())) return;
  const now = Date.now();
  if (now - lastRequestAt < REQUEST_GAP_MS) return;
  lastRequestAt = now;
  getAudioBackendTransport().send({ type: "syncStatus" });
};

const resync = async (): Promise<void> => {
  const sound = SoundManager.getCurrentSound();
  if (!isBackendSound(sound)) {
    // Even without a live sound controller (e.g. FM waiting, or before first load),
    // resubscribing reconciles PlaybackPhase, PersonalFM and output snapshots.
    await getAudioBackendTransport().resync?.();
    return;
  }
  const isCurrent = () => !sound.isDestroyed() && SoundManager.getCurrentSound() === sound;
  const answered = await sound.requestStatusSync(ANSWER_TIMEOUT_MS);
  if (answered || !isCurrent()) return;
  logNative(
    "warn",
    "[audioIpc] foreground syncStatus timed out; resubscribing backend event channel",
  );
  await getAudioBackendTransport().resync?.();
  if (isCurrent()) void sound.requestStatusSync(ANSWER_TIMEOUT_MS);
};

/**
 * Reconcile with the native backend when returning to the foreground. If the
 * event `Channel` was dropped by the backend while the WebView was suspended in
 * the background, `syncStatus` will time out unanswered; re-subscribing restores
 * the stream and fetches a fresh snapshot.
 */
export const reconcileBackend = (): void => {
  if (!isTauri()) {
    requestBackendStatus();
    return;
  }
  if (resyncing) return;
  resyncing = true;
  resync()
    .catch((err) => logNative("warn", `[audioIpc] foreground resync failed: ${String(err)}`))
    .finally(() => (resyncing = false));
};

/**
 * While a backend sound plays, checks every two seconds that the page still follows it. The check
 * may resubscribe the event stream; `whileHidden` allows that for a hidden page too.
 */
export const auditBackend = (sound: ISound, music: MusicStore, whileHidden: boolean): void => {
  if (!isBackendSound(sound)) return;
  const now = Date.now();
  if (now - lastAuditAt < AUDIT_GAP_MS) return;
  lastAuditAt = now;
  const mayResync = isTauri() && !music.isLoadingSong && (whileHidden || isPageVisible());
  if (mayResync) reconcileBackend();
  else requestBackendStatus();
};
