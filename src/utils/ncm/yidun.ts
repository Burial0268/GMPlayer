/**
 * NetEase 易盾 in the WebView: the slider that answers a login's 8821/8810, and the Watchman
 * anti-cheat token the PC client's login carries. Both are NetEase's own browser SDKs; the ids
 * are the ones upstream's #294 and `register_checktoken_v2` use for Netease Cloud Music.
 *
 * Both run in a sandboxed iframe (`allow-scripts`, no `allow-same-origin`), never in the app's
 * frame: they are third-party code fetched at run time, and the app's frame has every Tauri
 * command (`withGlobalTauri`, no CSP). An opaque-origin frame can read none of the page's
 * globals, and Tauri's IPC scripts are main-frame only, its calls checked against a per-launch
 * invoke key. Answers come back by postMessage, taken only from that frame and only as strings.
 */

const SLIDER_SDK = "https://cstaticdun.126.net/load.min.js";
const SLIDER_CAPTCHA_ID = "aefd3e6914a546a2a7263b20a5e8304f";
const WATCHMAN_SDK = "https://acstatic-dun.126.net/tool.min.js";
const WATCHMAN_PRODUCT = "YD00000558929251";
const WATCHMAN_BUSINESS = "bd5d2f973ef74cd2a61325a412ae54d9";
const START_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 8_000;

/**
 * The login answer that asks for the slider before the login is retried with its result. 8810 is
 * not one: it pauses logins and names Netease's verification page instead (see `usePhoneLogin`).
 */
export const SLIDER_CODE = 8821;

type FrameMessage = { yidun: true; type: string; [key: string]: unknown };

/** What the frame's SDK stored in its cookie and localStorage, handed back on the next start. */
type FrameStore = { cookies: Record<string, string>; local: Record<string, string> };

/**
 * The frame's document: storage stand-ins, the SDK, then `boot`, which talks back through `post`.
 *
 * Both SDKs read `document.cookie` and `localStorage` as they start, and an opaque origin throws
 * on either, so the frame gets in-memory ones. Every change is posted out as a `store` message,
 * which is how a caller keeps them across launches: Watchman's device record lived in the app
 * origin's cookie and storage before, and a device that is new at every launch is what the
 * protocol layer's stable fingerprint exists to avoid.
 */
const frameDocument = (sdk: string, boot: string, store?: FrameStore): string => `<!doctype html>
<html><head><meta charset="utf-8">
<style>html,body{margin:0;background:transparent;overflow:hidden}</style>
<script>
const post = (message) => parent.postMessage(Object.assign({ yidun: true }, message), "*");
const fail = (error) => post({ type: "error", message: String((error && error.message) || error) });
(() => {
  const seed = ${JSON.stringify(store ?? { cookies: {}, local: {} }).replace(/</g, "\\u003c")};
  const cookies = Object.assign({}, seed.cookies);
  const local = Object.assign({}, seed.local);
  const changed = () => post({ type: "store", cookies, local });
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => Object.entries(cookies).map(([name, value]) => name + "=" + value).join("; "),
    set: (raw) => {
      const [pair, ...attributes] = String(raw).split(";");
      const at = pair.indexOf("=");
      const name = at < 0 ? "" : pair.slice(0, at).trim();
      const value = (at < 0 ? pair : pair.slice(at + 1)).trim();
      const expired = attributes.some((attribute) => {
        const [key, given = ""] = attribute.split("=");
        const k = key.trim().toLowerCase();
        return k === "max-age" ? Number(given) <= 0 : k === "expires" && Date.parse(given) < Date.now();
      });
      if (expired) delete cookies[name];
      else cookies[name] = value;
      changed();
    },
  });
  const storage = (data, onChange) => ({
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
      onChange();
    },
    removeItem: (key) => {
      delete data[key];
      onChange();
    },
    clear: () => {
      for (const key of Object.keys(data)) delete data[key];
      onChange();
    },
    key: (index) => Object.keys(data)[index] ?? null,
    get length() {
      return Object.keys(data).length;
    },
  });
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage(local, changed) });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: storage({}, () => {}) });
  // The slider takes clean built-ins (parseInt…) from a hidden iframe it creates. In a sandbox
  // that child is another opaque origin, so reading it throws and the puzzle never loads; this
  // frame's own built-ins are just as clean.
  const contentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      const child = contentWindow.get.call(this);
      try {
        return child && child.parseInt ? child : window;
      } catch {
        return window;
      }
    },
  });
})();
</script>
<script src="${sdk}" onerror="fail('could not load ${sdk}')"></script>
</head><body><div id="host"></div><script>
try {
${boot}
} catch (error) {
  fail(error);
}
</script></body></html>`;

const sandboxedFrame = (html: string, hidden = false): HTMLIFrameElement => {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  if (hidden) frame.setAttribute("aria-hidden", "true");
  frame.srcdoc = html;
  frame.style.border = "0";
  return frame;
};

/** Messages from `frame` alone: any other frame or window can post to this one. */
const listen = (frame: HTMLIFrameElement, handler: (message: FrameMessage) => void) => {
  const onMessage = (event: MessageEvent) => {
    const win = frame.contentWindow;
    if (!win || event.source !== win || event.origin !== "null" || event.data?.yidun !== true) {
      return;
    }
    handler(event.data as FrameMessage);
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * Show the slider inside `host` and resolve with its `validate`, which the login takes as `sca`.
 * Rejects if the SDK cannot load, is aborted, or reports an error; the caller decides what to say.
 */
export const solveSlider = (
  host: HTMLElement,
  width: number,
  signal?: AbortSignal,
): Promise<string> => {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("slider cancelled", "AbortError"));
  }
  // The SDK only takes pixels.
  const px = Math.round(width);
  // onVerify must sit in this first object: passed anywhere else the slider still renders and
  // drags, and never reports (#294).
  const boot = `
new ResizeObserver(() =>
  post({ type: "height", height: document.documentElement.scrollHeight }),
).observe(document.body);
if (!window.initNECaptcha) throw new Error("易盾 slider SDK has no initNECaptcha");
initNECaptcha(
  {
    captchaId: ${JSON.stringify(SLIDER_CAPTCHA_ID)},
    element: "#host",
    mode: "embed",
    width: "${px}px",
    lang: "zh-CN",
    onVerify: (error, data) => {
      const validate = (data && (data.validate || (data.data && data.data.validate))) || "";
      if (error || !validate) fail(error || "slider not passed");
      else post({ type: "verify", validate });
    },
  },
  () => {},
  fail,
);`;
  const frame = sandboxedFrame(frameDocument(SLIDER_SDK, boot));
  frame.style.width = `${px}px`;
  frame.style.height = "0";
  frame.style.display = "block";
  host.replaceChildren(frame);

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      stop();
      signal?.removeEventListener("abort", onAbort);
      if (frame.parentNode === host) host.replaceChildren();
      cb();
    };
    const onAbort = () => finish(() => reject(new DOMException("slider cancelled", "AbortError")));
    const stop = listen(frame, (message) => {
      if (message.type === "height") {
        frame.style.height = `${Number(message.height) || 0}px`;
        return;
      }
      if (message.type !== "verify" && message.type !== "error") return;
      const validate = text(message.validate);
      finish(() => {
        if (message.type === "verify" && validate) resolve(validate);
        else reject(new Error(text(message.message) || "slider not passed"));
      });
    });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

/** One Watchman, kept alive in its hidden frame like the SDK expects, answering token requests. */
interface WatchmanHandle {
  frame: HTMLIFrameElement;
  dispose: () => void;
}
let watchman: Promise<WatchmanHandle> | null = null;
let tokenRequests = 0;

// Watchman's cookie and storage, kept across launches (see `frameDocument`). Written by the
// frame, so only string maps under a size cap are taken.
const WATCHMAN_STORE_KEY = "yidun:watchman";
const WATCHMAN_STORE_LIMIT = 16 * 1024;
const isStringMap = (value: unknown): value is Record<string, string> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.values(value).every((entry) => typeof entry === "string");
const isFrameStore = (value: unknown): value is FrameStore =>
  isStringMap((value as FrameStore)?.cookies) && isStringMap((value as FrameStore)?.local);

const readWatchmanStore = (): FrameStore | undefined => {
  try {
    const stored = JSON.parse(localStorage.getItem(WATCHMAN_STORE_KEY) ?? "null");
    return isFrameStore(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
};

const clearWatchmanStore = () => {
  try {
    localStorage.removeItem(WATCHMAN_STORE_KEY);
  } catch {
    // Storage unavailable; nothing persisted to clear.
  }
};

const saveWatchmanStore = (message: FrameMessage) => {
  const store = { cookies: message.cookies, local: message.local };
  if (!isFrameStore(store)) return;
  const raw = JSON.stringify(store);
  if (raw.length > WATCHMAN_STORE_LIMIT) return;
  try {
    localStorage.setItem(WATCHMAN_STORE_KEY, raw);
  } catch {
    // Storage full or unavailable: the next launch starts a fresh record, as a cleared one would.
  }
};

const startWatchman = (fresh = false): Promise<WatchmanHandle> => {
  if (fresh) clearWatchmanStore();
  const seeded = fresh ? undefined : readWatchmanStore();
  // Watchman's `_getToken(bid, onSuccess, onError)` invokes `onError` (never `onSuccess`) when
  // device registration fails or the server rejects a stale session; omitting it leaves the caller
  // hanging until timeout. `raw.g.vc` marks an offline fallback token generated when `/v3/b` failed.
  const boot = `
if (!window.initWatchman) throw new Error("no initWatchman");
initWatchman({
  auto: true,
  productNumber: ${JSON.stringify(WATCHMAN_PRODUCT)},
  onload: (instance) => {
    const raw = typeof instance.getInstance === "function" ? instance.getInstance() : null;
    const fetchToken = (id) => {
      try {
        instance.getToken(
          ${JSON.stringify(WATCHMAN_BUSINESS)},
          (token) =>
            post({
              type: "token",
              id,
              token: typeof token === "string" ? token : "",
              degraded: Boolean(raw && raw.g && raw.g.vc),
            }),
          (err) =>
            post({
              type: "token",
              id,
              token: "",
              error: String((err && err.message) || err || "watchman getToken failed"),
            }),
        );
      } catch (err) {
        post({
          type: "token",
          id,
          token: "",
          error: String((err && err.message) || err || "watchman getToken threw"),
        });
      }
    };
    addEventListener("message", (event) => {
      if (event.source !== parent || !event.data || event.data.type !== "getToken") return;
      const id = event.data.id;
      if (event.data.refresh && raw && typeof raw.I === "function") {
        let done = false;
        const next = () => {
          if (done) return;
          done = true;
          fetchToken(id);
        };
        const failRefresh = (err) => {
          if (done) return;
          done = true;
          post({
            type: "token",
            id,
            token: "",
            error: String((err && err.message) || err || "watchman register failed"),
          });
        };
        try {
          raw.I(next, failRefresh);
        } catch (err) {
          failRefresh(err);
        }
        return;
      }
      fetchToken(id);
    });
    post({ type: "ready" });
  },
  onerror: (err) => fail(String((err && err.message) || err || "watchman failed to start")),
});`;
  const frame = sandboxedFrame(frameDocument(WATCHMAN_SDK, boot, seeded), true);
  frame.style.display = "none";
  // For the frame's whole life: Watchman keeps writing after it has started.
  const stopStoring = listen(frame, (message) => {
    if (message.type === "store") saveWatchmanStore(message);
  });
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stopStoring();
    frame.remove();
  };
  document.body.appendChild(frame);
  return new Promise<WatchmanHandle>((resolve, reject) => {
    let settled = false;
    const teardown = (reason: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(startTimer);
      stop();
      dispose();
      // A stale persisted wm_cf can pin a removed watchman.min.js build; drop it so retry recovers.
      if (seeded) clearWatchmanStore();
      reject(new Error(reason));
    };
    const startTimer = window.setTimeout(
      () => teardown("watchman startup timed out"),
      START_TIMEOUT_MS,
    );
    const stop = listen(frame, (message) => {
      if (message.type === "ready") {
        if (settled) return;
        settled = true;
        window.clearTimeout(startTimer);
        stop();
        resolve({ frame, dispose });
      } else if (message.type === "error") {
        teardown(text(message.message) || "watchman failed to start");
      }
    });
  });
};

interface TokenResult {
  token: string;
  degraded: boolean;
  error: string;
}

const requestToken = (
  handle: WatchmanHandle,
  timeoutMs: number,
  refresh = false,
): Promise<TokenResult> => {
  const win = handle.frame.isConnected ? handle.frame.contentWindow : null;
  if (!win)
    return Promise.resolve({ token: "", degraded: false, error: "watchman frame detached" });
  if (timeoutMs <= 0) {
    return Promise.resolve({ token: "", degraded: false, error: "watchman token timed out" });
  }
  const id = ++tokenRequests;
  return new Promise<TokenResult>((resolve) => {
    let settled = false;
    const done = (result: TokenResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      stop();
      resolve(result);
    };
    const timer = window.setTimeout(
      () => done({ token: "", degraded: false, error: "watchman token timed out" }),
      timeoutMs,
    );
    const stop = listen(handle.frame, (message) => {
      if (message.type !== "token" || message.id !== id) return;
      done({
        token: text(message.token),
        degraded: message.degraded === true,
        error: text(message.error),
      });
    });
    win.postMessage({ type: "getToken", id, refresh }, "*");
  });
};

const resetWatchman = (current: Promise<WatchmanHandle>, handle?: WatchmanHandle) => {
  if (watchman === current) watchman = null;
  handle?.dispose();
};

const obtainWatchmanToken = async (fresh: boolean): Promise<TokenResult> => {
  if (fresh && watchman) {
    const prev = watchman;
    watchman = null;
    void prev.then(
      (h) => h.dispose(),
      () => {},
    );
  }
  const current = fresh ? startWatchman(true) : (watchman ??= startWatchman(false));
  if (fresh) watchman = current;
  current.catch(() => {
    if (watchman === current) watchman = null;
  });
  const handle = await current;
  const result = await requestToken(handle, TOKEN_TIMEOUT_MS, fresh);
  if (!result.token || result.degraded) {
    resetWatchman(current, handle);
  }
  return result;
};

/**
 * A fresh Watchman token, or "" when it cannot be had in time: the request is still sent rather
 * than blocked on it. Retries once with a clean Watchman frame if a cached session fails, times
 * out, or degrades to an offline token.
 */
export const antiCheatToken = async (): Promise<string> => {
  const hadStore = Boolean(readWatchmanStore());
  let first: TokenResult = { token: "", degraded: false, error: "" };
  try {
    first = await obtainWatchmanToken(false);
    if (first.token && !first.degraded) return first.token;
    console.warn(
      "[yidun] retrying anti-cheat token with fresh Watchman:",
      first.error || (first.degraded ? "degraded offline token" : "empty token"),
    );
  } catch (error) {
    if (!hadStore) {
      console.warn("[yidun] no anti-cheat token:", error);
      return "";
    }
    console.warn("[yidun] retrying anti-cheat token after clearing persisted store:", error);
  }
  try {
    const retry = await obtainWatchmanToken(true);
    if (retry.token && !retry.degraded) return retry.token;
    console.warn(
      "[yidun] no valid anti-cheat token after retry:",
      retry.error || (retry.degraded ? "degraded offline token" : "empty token"),
    );
    return retry.token || first.token;
  } catch (error) {
    console.warn("[yidun] no anti-cheat token after retry:", error);
    return first.token;
  }
};
