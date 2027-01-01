export interface OrpheusPayload {
  type: string;
  id: string;
  cmd: string;
}

/** Decode the URL-safe Base64 JSON used by Netease's `orpheus://` links. */
export const parseOrpheus = (url: string): OrpheusPayload | null => {
  const prefix = "orpheus://";
  if (!url.startsWith(prefix)) return null;

  let encoded = url.slice(prefix.length);
  if (encoded.endsWith("/")) encoded = encoded.slice(0, -1);
  try {
    encoded = decodeURIComponent(encoded);
  } catch {
    // Keep the original payload. Invalid percent escapes will fail Base64 decoding below.
  }

  encoded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = encoded.length % 4;
  if (remainder > 0) encoded += "=".repeat(4 - remainder);

  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== "object") return null;

    const payload = value as Record<string, unknown>;
    if (!payload.type || !payload.id) return null;
    return {
      type: String(payload.type),
      id: String(payload.id),
      cmd: String(payload.cmd ?? ""),
    };
  } catch {
    return null;
  }
};
