import type { WasmAudioBackend } from "@player-helper/gmplayer-audio-backend";
import type { WasmReply, WorkerAnswer } from "./protocol";

let backend: Promise<WasmAudioBackend> | null = null;

const loadBackend = (): Promise<WasmAudioBackend> =>
  (backend ??= import("@player-helper/gmplayer-audio-backend").then(
    ({ WasmAudioBackend }) => new WasmAudioBackend(),
  ));

type Answer = string | Float32Array | undefined;

const parse = (json: string): WasmReply => {
  try {
    const reply = JSON.parse(json) as WasmReply;
    return reply && typeof reply === "object" ? reply : {};
  } catch {
    return {};
  }
};

/**
 * Answers every request with its id. `handle` returns the backend's JSON, an analysis frame,
 * which moves to the page without being written out or copied, or nothing to tell.
 */
export const serve = <Request>(
  handle: (backend: WasmAudioBackend, request: Request) => Answer | Promise<Answer>,
): void => {
  const answer = (value: WorkerAnswer, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(value, transfer);
  self.onmessage = ({ data }: MessageEvent<Request & { id: number }>) => {
    const { id } = data;
    loadBackend()
      .then((loaded) => handle(loaded, data))
      .then((told) => {
        if (told instanceof Float32Array) {
          answer({ id, ok: true, reply: { frame: told } }, [told.buffer]);
        } else answer({ id, ok: true, reply: told === undefined ? undefined : parse(told) });
      })
      .catch((err) =>
        answer({ id, ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
  };
};
