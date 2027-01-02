import { logNative } from "@/utils/tauri/core/nativeLog";

/**
 * A login step's outcome, for GMPlayer.log: `console` never leaves the WebView, and ncm-core only
 * logs what upstream counts as an HTTP failure (Netease's 400/502 bodies come back as successes).
 * Netease's code and message only: strip URLs/queries so transport errors never log secrets.
 */
export const logLoginStep = (step: string, outcome: unknown) => {
  const response = (outcome as { response?: { status?: number; data?: unknown } })?.response;
  const body = (response?.data ?? (outcome instanceof Error ? null : outcome)) as {
    code?: unknown;
    message?: string;
    msg?: string;
  } | null;
  let detail: string;
  if (body && body.code !== undefined) {
    detail = `code ${body.code} ${body.message ?? body.msg ?? ""}`;
  } else if (response?.status) {
    detail = `HTTP ${response.status}`;
  } else if (outcome instanceof Error) {
    // Strip URLs (which may include query params on some HTTP clients).
    const safeMsg = outcome.message.replace(/https?:\/\/\S+/gi, "[url]");
    detail = `${outcome.name}: ${safeMsg}`;
  } else {
    detail = "unknown error";
  }
  logNative("warn", `[login] ${step}: ${detail}`.trim());
};
