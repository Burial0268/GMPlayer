interface Attempt {
  url: string;
  label: string;
  init: RequestInit;
}

const RANGE = { Range: "bytes=0-" };

const parseUrl = (src: string): URL | null => {
  try {
    return new URL(src, self.location.href);
  } catch {
    return null;
  }
};

const attemptsAt = (url: string, via: string): Attempt[] => {
  // Netease media URLs commonly return `Access-Control-Allow-Origin: *`.
  // Cross-origin credentialed fetches are rejected for wildcard ACAO, and the
  // playback element does not need cookies, so never include credentials there.
  const inits: Array<[string, RequestInit]> =
    parseUrl(url)?.origin === self.location.origin
      ? [
          ["range+credentials", { credentials: "include", headers: RANGE }],
          ["range", { credentials: "same-origin", headers: RANGE }],
          ["credentials", { credentials: "include" }],
          ["default", { credentials: "same-origin" }],
        ]
      : [
          ["range", { credentials: "omit", headers: RANGE }],
          ["default", { credentials: "omit" }],
        ];
  return inits.map(([label, init]) => ({ url, label: `${label}, ${via}`, init }));
};

/** The proxy of the deployed site, for a server that does not let the page read its files. */
const proxyOf = (src: string): string | null => {
  const url = parseUrl(src);
  if (!url || !/^https?:$/.test(url.protocol) || url.origin === self.location.origin) return null;
  return `/api/audio-proxy?url=${encodeURIComponent(url.href)}`;
};

export const extensionOf = (src: string): string => {
  const name = src.split(/[?#]/, 1)[0].split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The whole file, to be decoded: from where it is, or else through the proxy. */
export const fetchAudioBytes = async (
  src: string,
): Promise<{ bytes: Uint8Array; extension: string }> => {
  const proxy = proxyOf(src);
  const attempts = [...attemptsAt(src, "direct"), ...(proxy ? attemptsAt(proxy, "proxy") : [])];
  let lastError = "";
  for (const { url, label, init } of attempts) {
    try {
      const response = await fetch(url, init);
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
      const buffer = await response.arrayBuffer();
      if (!buffer.byteLength) throw new Error("empty response");
      const from = response.headers.get("x-audio-source-url") || response.url;
      return { bytes: new Uint8Array(buffer), extension: extensionOf(from) || extensionOf(src) };
    } catch (err) {
      lastError = `${err instanceof Error ? err.message : err} (${label})`;
    }
  }
  throw new Error(`unable to fetch audio to analyse: ${lastError}; url=${src}`);
};
