import type { EventMeta } from "./events";
import type { AudioThreadMessage } from "./messages";
import type { CommandTicket } from "./transport";

/**
 * The newest command that changes whether the backend wants to play, from
 * anywhere on the page (the sound's play/pause, radio's resume/pause, an
 * autoplay load). An event that does not acknowledge it was produced before
 * the user's latest press, and its `wantsPlaying` must not overwrite it.
 */
let latest: CommandTicket | null = null;

const INTENT_COMMANDS: ReadonlySet<AudioThreadMessage["type"]> = new Set([
  "resumeAudio",
  "pauseAudio",
  "resumeOrPauseAudio",
  "startPersonalFm",
  "stopPersonalFm",
]);

export const notePlayIntentCommand = (msg: AudioThreadMessage, ticket: CommandTicket): void => {
  if (INTENT_COMMANDS.has(msg.type) || (msg.type === "setPlaylist" && msg.autoplay !== undefined)) {
    latest = ticket;
  }
};

export const playIntentAcknowledgedBy = (meta: EventMeta): boolean =>
  latest === null || latest.acknowledgedBy(meta);
