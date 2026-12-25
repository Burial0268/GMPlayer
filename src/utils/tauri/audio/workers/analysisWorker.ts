import type { AudioThreadMessage, CommandEnvelope, SongData } from "@gmplayer/audio-protocol";
import type { WasmAudioBackend } from "@player-helper/gmplayer-audio-backend";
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
    return backend.loadAnalysisStream(head, extensionFromSrc(src), musicId, duration);
  }
  const { bytes, responseUrl } = await fetchAnalysisBytes(src);
  const extension = extensionFromSrc(responseUrl) || extensionFromSrc(src);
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

async function fetchAnalysisBytes(
  src: string,
): Promise<{ bytes: Uint8Array; responseUrl: string }> {
  let lastError: unknown = null;
  for (const url of [src, analysisProxyUrl(src)]) {
    if (!url) continue;
    const attempts = buildAnalysisFetchAttempts(url);
    for (const attempt of attempts) {
      try {
        const response = await fetch(url, attempt.init);
        if (!response.ok) {
          lastError = new Error(
            `HTTP ${response.status} ${response.statusText || ""}`.trim() +
              ` (${attempt.label}, ${url === src ? "direct" : "proxy"})`,
          );
          continue;
        }

        const buffer = await response.arrayBuffer();
        if (buffer.byteLength === 0) {
          lastError = new Error(
            `empty response (${attempt.label}, ${url === src ? "direct" : "proxy"})`,
          );
          continue;
        }

        return {
          bytes: new Uint8Array(buffer),
          responseUrl: response.headers.get("x-audio-source-url") || response.url || src,
        };
      } catch (err) {
        lastError = err;
      }
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`unable to fetch analysis audio bytes: ${detail}; url=${src}`);
}

function buildAnalysisFetchAttempts(url: string): Array<{ label: string; init: RequestInit }> {
  if (isSameOriginUrl(url)) {
    return [
      {
        label: "range+credentials",
        init: { credentials: "include", headers: { Range: "bytes=0-" } },
      },
      {
        label: "range",
        init: { credentials: "same-origin", headers: { Range: "bytes=0-" } },
      },
      { label: "credentials", init: { credentials: "include" } },
      { label: "default", init: { credentials: "same-origin" } },
    ];
  }

  // Netease media URLs commonly return `Access-Control-Allow-Origin: *`.
  // Cross-origin credentialed fetches are rejected for wildcard ACAO, and the
  // playback element does not need cookies, so never include credentials here.
  return [
    {
      label: "range",
      init: { credentials: "omit", headers: { Range: "bytes=0-" } },
    },
    { label: "default", init: { credentials: "omit" } },
  ];
}

function isSameOriginUrl(src: string): boolean {
  try {
    return new URL(src, self.location.href).origin === self.location.origin;
  } catch {
    return false;
  }
}

function analysisProxyUrl(src: string): string | null {
  try {
    const url = new URL(src, self.location.href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.origin === self.location.origin) return null;
    return `/api/audio-proxy?url=${encodeURIComponent(url.href)}`;
  } catch {
    return null;
  }
}

function extensionFromSrc(src: string): string {
  const withoutHash = src.split("#", 1)[0] ?? src;
  const withoutQuery = withoutHash.split("?", 1)[0] ?? withoutHash;
  const name = withoutQuery.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}
