import type { AudioThreadMessage, CommandEnvelope, SongData } from "@gmplayer/audio-protocol";
import type { WasmAudioBackend } from "@player-helper/gmplayer-audio-backend";
import { extensionOf, fetchAudioBytes } from "../fetchAudioBytes";
import type { AnalysisRequest } from "./protocol";
import { serve } from "./serve";

// shortcut: a file whose tags (a cover) fill all of this counts as 44.1 kHz stereo in the quality
// badge; read on past the tags if such files turn up.
const HEAD_BYTES = 256 * 1024;

// The analysis worker's backend is private to it; nothing waits on an ack.
const command = (backend: WasmAudioBackend, data: AudioThreadMessage): string =>
  backend.sendMessageJson(JSON.stringify({ cmd: 0, data } satisfies CommandEnvelope));

async function load(
  backend: WasmAudioBackend,
  {
    src,
    musicId,
    currentPlayIndex,
    initialPosition,
    duration,
  }: Extract<AnalysisRequest, { type: "load" }>,
): Promise<string> {
  const song: SongData = { type: "local", filePath: src, origOrder: currentPlayIndex };
  command(backend, { type: "setPlaylist", songs: [song] });
  command(
    backend,
    initialPosition > 0
      ? { type: "jumpToSongAt", songIndex: 0, position: initialPosition }
      : { type: "jumpToSong", songIndex: 0 },
  );
  if (duration !== undefined) {
    const head = await fetchHead(src);
    return backend.loadAnalysisStream(head, extensionOf(src), musicId, duration);
  }
  const { bytes, extension } = await fetchAudioBytes(src);
  return backend.loadAnalysisBytes(bytes, extension, musicId);
}

serve<AnalysisRequest>((backend, request) => {
  switch (request.type) {
    case "load":
      return load(backend, request);
    case "process":
      return request.sound
        ? backend.processAnalysisSamples(
            request.sound.samples,
            request.sound.sampleRate,
            request.deltaMs,
          )
        : backend.processAnalysisFrame(request.position, request.deltaMs);
    case "seek":
      command(backend, { type: "seekAudio", position: request.position });
      return undefined;
    case "setFreqRange":
      return command(backend, {
        type: "setFFTRange",
        fromFreq: request.fromFreq,
        toFreq: request.toFreq,
      });
    case "setFFT":
      return command(backend, { type: "setFFT", enabled: request.enabled });
  }
});

/** The start of the file, or nothing: its format is then taken to be the usual one. */
async function fetchHead(src: string): Promise<Uint8Array> {
  try {
    const response = await fetch(src, {
      credentials: "same-origin",
      headers: { Range: `bytes=0-${HEAD_BYTES - 1}` },
    });
    if (response.status === 206) return new Uint8Array(await response.arrayBuffer());
    await response.body?.cancel();
  } catch (err) {
    console.warn("[audioIpc] could not read the format of", src, err);
  }
  return new Uint8Array();
}
