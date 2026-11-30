/**
 * NetEase 易盾 in the WebView: the slider that answers a login's 8821/8810, and the Watchman
 * anti-cheat token the PC client's login carries. Both are NetEase's own browser SDKs; the ids
 * are the ones upstream's #294 and `register_checktoken_v2` use for Netease Cloud Music.
 */

const SLIDER_SDK = "https://cstaticdun.126.net/load.min.js";
const SLIDER_CAPTCHA_ID = "aefd3e6914a546a2a7263b20a5e8304f";
const WATCHMAN_SDK = "https://acstatic-dun.126.net/tool.min.js";
const WATCHMAN_PRODUCT = "YD00000558929251";
const WATCHMAN_BUSINESS = "bd5d2f973ef74cd2a61325a412ae54d9";
const TOKEN_TIMEOUT_MS = 8000;

/**
 * The login answer that asks for the slider before the login is retried with its result. 8810 is
 * not one: it pauses logins and names Netease's own verification page instead (see LoginView).
 */
export const SLIDER_CODE = 8821;

const scripts = new Map<string, Promise<void>>();
const loadScript = (src: string): Promise<void> => {
  let loading = scripts.get(src);
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`could not load ${src}`));
      document.head.appendChild(el);
    });
    // A failed load (offline, an ad blocker) may succeed next time.
    loading.catch(() => scripts.delete(src));
    scripts.set(src, loading);
  }
  return loading;
};

type CaptchaInstance = { destroy?: () => void };
declare global {
  interface Window {
    initNECaptcha?: (
      options: Record<string, unknown>,
      onLoad: (instance: CaptchaInstance) => void,
      onError: (error: unknown) => void,
    ) => void;
    initWatchman?: (options: Record<string, unknown>) => void;
  }
}

/**
 * Show the slider inside `host` and resolve with its `validate`, which the login takes as `sca`.
 * Rejects if the SDK cannot load or the slider reports an error; the caller decides what to say.
 */
export const solveSlider = async (host: HTMLElement, width: number): Promise<string> => {
  await loadScript(SLIDER_SDK);
  const init = window.initNECaptcha;
  if (!init) throw new Error("易盾 slider SDK has no initNECaptcha");
  host.replaceChildren();
  return new Promise<string>((resolve, reject) => {
    let instance: CaptchaInstance | null = null;
    const done = (fn: () => void) => {
      instance?.destroy?.();
      host.replaceChildren();
      fn();
    };
    init(
      {
        captchaId: SLIDER_CAPTCHA_ID,
        element: host,
        mode: "embed",
        // The SDK only takes pixels.
        width: `${Math.round(width)}px`,
        lang: "zh-CN",
        // onVerify must sit in this first object: passed anywhere else the slider still renders
        // and drags, and never reports (#294).
        onVerify: (error: unknown, data?: { validate?: string; data?: { validate?: string } }) => {
          const validate = data?.validate || data?.data?.validate || "";
          if (error || !validate) done(() => reject(error ?? new Error("slider not passed")));
          else done(() => resolve(validate));
        },
      },
      (created) => (instance = created),
      (error) => done(() => reject(error)),
    );
  });
};

type Watchman = { getToken: (business: string, callback: (token: unknown) => void) => void };
let watchman: Promise<Watchman> | null = null;

/**
 * A fresh Watchman token, or "" when it cannot be had in time: the login is still sent, as it
 * was before the token existed, rather than blocked on it.
 */
export const antiCheatToken = async (): Promise<string> => {
  try {
    watchman ??= loadScript(WATCHMAN_SDK).then(
      () =>
        new Promise<Watchman>((resolve, reject) => {
          if (!window.initWatchman) return reject(new Error("no initWatchman"));
          window.initWatchman({
            auto: true,
            productNumber: WATCHMAN_PRODUCT,
            onload: resolve,
            onerror: () => reject(new Error("watchman failed to start")),
          });
        }),
    );
    const instance = await watchman;
    return await new Promise<string>((resolve) => {
      const timer = window.setTimeout(() => resolve(""), TOKEN_TIMEOUT_MS);
      instance.getToken(WATCHMAN_BUSINESS, (token) => {
        window.clearTimeout(timer);
        resolve(typeof token === "string" ? token : "");
      });
    });
  } catch (error) {
    watchman = null;
    console.warn("[yidun] no anti-cheat token:", error);
    return "";
  }
};
