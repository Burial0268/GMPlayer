import type { WasmAudioBackend } from "@player-helper/gmplayer-audio-backend";
import type { WasmReply, WorkerAnswer } from "./protocol";

let backend: Promise<WasmAudioBackend> | null = null;

const loadBackend = (): Promise<WasmAudioBackend> =>
  (backend ??= import("@player-helper/gmplayer-audio-backend").then(
    ({ WasmAudioBackend }) => new WasmAudioBackend(),
  ));

const parse = (json: string): WasmReply => {
  try {
    const reply = JSON.parse(json) as WasmReply;
    return reply && typeof reply === "object" ? reply : {};
  } catch {
    return {};
  }
};

/** Answers every request with its id. `handle` returns the backend's JSON, or nothing to tell. */
export const serve = <Request>(
  handle: (
    backend: WasmAudioBackend,
    request: Request,
  ) => string | undefined | Promise<string | undefined>,
): void => {
  const answer = (value: WorkerAnswer) => (self as unknown as Worker).postMessage(value);
  self.onmessage = ({ data }: MessageEvent<Request & { id: number }>) => {
    const { id } = data;
    loadBackend()
      .then((loaded) => handle(loaded, data))
      .then((json) => answer({ id, ok: true, reply: json === undefined ? undefined : parse(json) }))
      .catch((err) =>
        answer({ id, ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
  };
};
