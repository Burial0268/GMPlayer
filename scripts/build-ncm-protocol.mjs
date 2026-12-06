// Bundles the NeteaseCloudMusic protocol layer into a single script that runs
// inside the embedded QuickJS isolate (`src-tauri/crates/ncm-core`).
//
// What this produces is NOT a server. `server.js`, express, the proxy agents
// and the CLI are all dropped; what survives is the endpoint modules plus the
// weapi/eapi/xeapi request envelope, with every Node primitive redirected to a
// Rust host op. See docs/native-ncm-api-embedding-plan.md.
//
//   pnpm build:ncm-protocol           # rebuild from the pinned tarball
//   pnpm build:ncm-protocol --check   # verify the committed output is current
//
// The output IS committed, so a plain `cargo build` never needs Node. CI runs
// --check to guarantee the committed artifact matches this script's output.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

// ── Pinned upstream ──────────────────────────────────────────────
// Bump deliberately, never with a range. `integrity` is npm's published
// dist.integrity for this exact version; a mismatch aborts the build rather
// than silently baking in a different protocol implementation.
const PKG_NAME = "@neteasecloudmusicapienhanced/api";
const PKG_VERSION = "4.41.1";
const PKG_INTEGRITY =
  "sha512-0QDKtLrSLfz4iP2M57nQTqRQuJkzJV2AUOjHSCSBgqOFQEoGkw4zSue8bbfkzz/lFRLvnIr9SjsrPj95BThxUQ==";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const CRATE = path.join(REPO, "src-tauri", "crates", "ncm-core");
const SHIM = path.join(CRATE, "js", "shim");
const CACHE = path.join(CRATE, ".cache");
const PKG_DIR = path.join(CACHE, `api-${PKG_VERSION}`);
const OUT_FILE = path.join(CRATE, "js", "ncm-protocol.js");

const checkOnly = process.argv.includes("--check");

// ── Module resolution policy ─────────────────────────────────────
// Every bare import the bundle can reach must land in exactly one bucket.
// Anything unlisted is a hard error: silently externalizing a dependency would
// produce a bundle that only fails at call time, inside the isolate, with no
// stack worth reading.

/** Node builtins and npm packages replaced by a shim backed by Rust host ops. */
const SHIMMED = {
  crypto: "node-crypto.js",
  "node:crypto": "node-crypto.js",
  zlib: "node-zlib.js",
  "node:zlib": "node-zlib.js",
  fs: "node-fs.js",
  "node:fs": "node-fs.js",
  path: "node-path.js",
  "node:path": "node-path.js",
  os: "node-os.js",
  "node:os": "node-os.js",
  url: "node-url.js",
  "node:url": "node-url.js",
  http: "node-http.js",
  "node:http": "node-http.js",
  https: "node-http.js",
  "node:https": "node-http.js",
  buffer: "buffer.js",
  "node:buffer": "buffer.js",
  axios: "axios.js",
  "node-forge": "node-forge.js",
  dotenv: "dotenv.js",
  __ncm_checktoken_v4: "checktoken-v4.js",
};

/**
 * Dependencies with no embedded equivalent. They resolve to a stub that throws
 * a named error when touched, so an unsupported endpoint reports *which*
 * capability it wanted instead of a bare ReferenceError.
 *
 * Each entry lists the endpoints it takes down, so the blast radius of a stub
 * is reviewable here rather than discoverable in production.
 */
const UNAVAILABLE = {
  jsdom: "register/checktoken/v2 (NetEase Yidun anti-cheat, needs a DOM)",
  "music-metadata": "cloud upload metadata probing",
  xml2js: "voice/upload",
  qrcode: "login/qr/create image rendering — the frontend renders the qrurl itself",
  "pac-proxy-agent": "PAC proxy support — configure the proxy on the Rust HTTP client",
  tunnel: "HTTP CONNECT proxy support — configure it on the Rust HTTP client",
  "@neteasecloudmusicapienhanced/unblockmusic-utils":
    "in-package UNM unlocking — this app uses its own UNM service (VITE_UNM_API)",
  // Required at load by util/zstd.js, which util/crypto.js imports. Only the
  // neapi decrypt path calls it. weapi/eapi/xeapi never do, and pulling the
  // pure-JS decompressor into the isolate would tax every startup for a
  // protocol this build does not speak. zstdCompressSync stays absent so
  // util/ncbl.js keeps its gzip fallback.
  fzstd: "neapi response decompression (util/zstd.js) — not used by weapi, eapi, or xeapi",
  express: "the HTTP server shell, which the embedded build does not run",
  "express-fileupload": "the HTTP server shell",
  "safe-decode-uri-component": "the HTTP server shell",
  yargs: "the CLI shell",
  child_process: "subprocess spawning",
  "node:child_process": "subprocess spawning",
  stream: "Node streams",
  "node:stream": "Node streams",
  net: "raw sockets",
  tls: "raw TLS sockets",
};

/** Bundled verbatim from the repo's own node_modules. */
const VENDORED = new Set(["crypto-js"]);

// ── Fetch + verify + extract ─────────────────────────────────────

async function ensurePackage() {
  if (fs.existsSync(path.join(PKG_DIR, "package.json"))) return;

  fs.mkdirSync(CACHE, { recursive: true });
  const tarball = `https://registry.npmjs.org/${PKG_NAME}/-/${PKG_NAME.split("/")[1]}-${PKG_VERSION}.tgz`;
  process.stderr.write(`  fetching ${PKG_NAME}@${PKG_VERSION}\n`);

  const res = await fetch(tarball);
  if (!res.ok) throw new Error(`tarball fetch failed: ${res.status} ${res.statusText}`);
  const bytes = Buffer.from(await res.arrayBuffer());

  const [algo, expected] = PKG_INTEGRITY.split("-");
  const actual = createHash(algo).update(bytes).digest("base64");
  if (actual !== expected) {
    throw new Error(
      `integrity mismatch for ${PKG_NAME}@${PKG_VERSION}\n` +
        `  expected ${algo}-${expected}\n  actual   ${algo}-${actual}`,
    );
  }

  const tgz = path.join(CACHE, `api-${PKG_VERSION}.tgz`);
  fs.writeFileSync(tgz, bytes);
  fs.mkdirSync(PKG_DIR, { recursive: true });
  try {
    // `tar` ships with Windows 10+, macOS and every CI image we build on.
    // Paths are passed relative to `cwd`: an absolute Windows path like
    // `H:\...` reads as a `host:path` remote spec to MSYS/GNU tar and fails
    // with "Cannot connect to H".
    execFileSync("tar", ["xzf", path.join("..", path.basename(tgz)), "--strip-components=1"], {
      cwd: PKG_DIR,
      stdio: "pipe",
    });
  } catch (e) {
    throw new Error(`failed to extract ${tgz} — is \`tar\` on PATH?\n${e.message}`);
  }
  fs.rmSync(tgz, { force: true });

  // 14 MB of demo docs we will never read.
  fs.rmSync(path.join(PKG_DIR, "public"), { recursive: true, force: true });
}

// ── Entry generation ─────────────────────────────────────────────

/**
 * Static data files the protocol layer reads through `fs`, inlined so the
 * embedded runtime needs no real filesystem. Keyed by the suffix
 * `shim/node-fs.js` matches paths against.
 *
 * `china_ip_ranges.txt` is deliberately inlined **empty**. Upstream reads it to
 * mint a random Chinese IP for `X-Real-IP` / `X-Forwarded-For`, which only
 * makes sense for a *deployed server* proxying on someone's behalf. We are the
 * client: Netease sees the user's own address on the socket, and a forwarding
 * header claiming a different one is a mismatch their risk control can act on.
 * Nothing here sets `realIP`, so the header is never emitted — the table was
 * 68 KB of bundle re-parsed into ~9k CIDR ranges on every isolate start, for a
 * value that was already unused. The upstream loader treats an empty file as
 * "no ranges" without erroring.
 */
function generateAssets() {
  const assets = {
    "china_ip_ranges.txt": "",
  };
  const out = path.join(SHIM, "generated-data.js");
  fs.writeFileSync(
    out,
    "// GENERATED by scripts/build-ncm-protocol.mjs — do not edit.\n" +
      "// Static assets the protocol layer reads via fs, inlined for the embedded runtime.\n" +
      `export const ASSETS = ${JSON.stringify(assets)};\n` +
      "export default ASSETS;\n",
  );
  return Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, v.length]));
}

/**
 * Every endpoint module in the package, not just the ones `src/api/*.ts`
 * currently calls.
 *
 * A whitelist was the original design, but it cannot be derived reliably:
 * several call sites build the path dynamically (`/comment/${type}`,
 * `/toplist${detail ? "/detail" : ""}`), so a scanner either misses them or
 * needs a hand-maintained exception list that silently rots. Bundling all of
 * them costs far less than that drift — the endpoint modules are thin
 * parameter shaping over a shared request core.
 */
function generateEntry() {
  const moduleDir = path.join(PKG_DIR, "module");
  const names = fs
    .readdirSync(moduleDir)
    .filter((f) => f.endsWith(".js"))
    .map((f) => f.slice(0, -3))
    .sort();

  const lines = [
    "// GENERATED by scripts/build-ncm-protocol.mjs — do not edit.",
    `import ${JSON.stringify(path.join(SHIM, "prelude.js").replace(/\\/g, "/"))};`,
    'const util = require("./util/index.js");',
    "const { cookieToJson } = util;",
    'const { getXeapiPublicKey } = require("./util/xeapiKey.js");',
    'const request = require("./util/request.js");',
    "",
    // One deviceId per install. Upstream mints a fresh one inside every
    // `register_anonimous` and keeps it only in `globalThis`, which the deployed
    // server re-runs at each start. Here the handshake runs once per bundle, so
    // every later launch sent `deviceId=undefined` — login included, which is
    // why a session never appeared among the account's devices, and the NCBL
    // scrobble went out with an empty one. So the id is persisted, and
    // `register_anonimous` is handed it instead of minting another (it takes
    // `generateDeviceId` from `util/index` when it is first loaded, which is
    // after this runs), so the anonymous token stays bound to the id in use.
    "const mintDeviceId = util.generateDeviceId;",
    "const installDeviceId = () => {",
    "  let id = globalThis.__ncm_host.stateRead('device_id');",
    "  if (!id) {",
    "    id = mintDeviceId();",
    "    globalThis.__ncm_host.stateWrite('device_id', id);",
    "  }",
    "  return id;",
    "};",
    "util.generateDeviceId = installDeviceId;",
    "globalThis.deviceId = installDeviceId();",
    "",
    // The desktop client's clientSign, which the NCBL scrobble carries and
    // upstream leaves empty. Kept per install like the deviceId. Upstream's own
    // generator, but always from a random MAC: the real one is the user's
    // hardware identity and nothing here needs it to be genuine.
    'const ClientSign = require("./util/client-sign.js");',
    "const installClientSign = () => {",
    "  let sign = globalThis.__ncm_host.stateRead('client_sign');",
    "  if (!sign) {",
    "    sign = ClientSign.generateWithCustomDeviceId(",
    "      ClientSign.generateRandomMac(),",
    "      ClientSign.generateRandomDeviceId()",
    "    );",
    "    globalThis.__ncm_host.stateWrite('client_sign', sign);",
    "  }",
    "  return sign;",
    "};",
    "const clientSign = installClientSign();",
    "",
    // One client per platform for every call: Android is the Android client over xeapi, the
    // desktop is the PC client over eapi. A session that is an Android device in one request, a
    // Mac browser in the next and a Windows client in a third reads to Netease's risk control
    // as a device being switched (8810/8821). Within each identity the UA, the cookie's
    // os/appver/osver and the eapi/xeapi header must name one platform and one version, or the
    // answer is -460. The UAs are upstream's own (`userAgentMap.api`); the cookies match them,
    // where upstream's `osMap` defaults do not (PC 3.1.17 under a 3.1.29 UA; xeapi falls back
    // to app 9.1.65 / Android 16 under a 9.5.61 / Android 12 UA). Read per call, so a test can
    // switch platforms. shortcut: every desktop OS claims the Windows client; macOS has its own
    // client build if Netease ever tells the two apart.
    "const ANDROID_UA = 'NeteaseMusic/9.5.61.260802021928(9005061);Dalvik/2.1.0 (Linux; U; Android 12; HBN-AL00 Build/cd737a2.0)';",
    "const ANDROID_COOKIE = { os: 'android', appver: '9.5.61.260802021928', versioncode: '9005061', osver: '12', mobilename: 'HBN-AL00' };",
    "const IDENTITY = {",
    "  android: {",
    "    crypto: 'xeapi',",
    "    ua: ANDROID_UA,",
    "    cookie: ANDROID_COOKIE,",
    "  },",
    "  android_eapi: {",
    "    crypto: 'eapi',",
    "    ua: ANDROID_UA,",
    "    cookie: ANDROID_COOKIE,",
    "  },",
    "  pc: {",
    "    crypto: 'eapi',",
    "    ua: 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.29.205117',",
    "    cookie: { os: 'pc', appver: '3.1.29.205117', osver: 'Microsoft-Windows-10-Professional-build-19045-64bit', channel: 'netease' },",
    "  },",
    "  web: {",
    "    crypto: 'weapi',",
    "    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0',",
    "    cookie: { os: 'osx', appver: '3.1.10.5100', osver: '15.5', channel: 'netease' },",
    "  },",
    "};",
    // Android SMS login uses the APK's own eapi endpoints (`/eapi/sms/captcha/sent`,
    // `/eapi/sms/captcha/verify`, `/eapi/login/cellphone`) as the Android client, without the
    // PC/web `/api/w/login/cellphone` path or `secrete: music_middleuser_pclogin` that previously
    // triggered 8810. Channel-level errors (400/404, plus 500 on login) fall back to the web
    // client; business/rate-limit codes (405/406/503/250/8810/8821) never retry.
    "const ANDROID_SMS_LOGIN = new Set(['login_cellphone', 'captcha_sent', 'captcha_verify']);",
    // The QR login is the PC client's (upstream asks for `type: 3`); no Android app shows a login
    // QR of its own, so claiming the Android client for it drew 8810.
    "const PC_ON_ANDROID = new Set(['login_qr_key', 'login_qr_check']);",
    // Account writes/reads that are risk-checked against the login session or not served over
    // xeapi (`recommend_songs` answers HTTP 400 over xeapi; `record_recent_song` omits other
    // devices' plays over xeapi) follow the client whose login minted the session. When that
    // login is `android`, they run as `android_eapi` (same Android identity over eapi, never
    // xeapi). A session from before `login_client` was recorded stays `web` until re-login.
    "const FOLLOWS_LOGIN = new Set(['scrobble', 'relay_play_state_submit', 'recommend_songs', 'record_recent_song', 'playlist_subscribe', 'deviceinfo_center_upload']);",
    "const LOGGED_IN = { login_cellphone: 200, login_qr_check: 803 };",
    "const recordLogin = (name, r) => {",
    "  if (LOGGED_IN[name] && r && r.body && r.body.code === LOGGED_IN[name]) {",
    "    const used = r.__loginClient || client(name);",
    "    globalThis.__ncm_host.stateWrite('login_client', used === 'android_eapi' ? 'android' : used);",
    "  }",
    "};",
    "const followLoginIdentity = () => {",
    "  const saved = globalThis.__ncm_host.stateRead('login_client') || 'web';",
    "  return saved === 'android' ? 'android_eapi' : saved;",
    "};",
    "const onAndroid = (name) =>",
    "  FOLLOWS_LOGIN.has(name)",
    "    ? followLoginIdentity()",
    "    : ANDROID_SMS_LOGIN.has(name) ? 'android_eapi' : PC_ON_ANDROID.has(name) ? 'pc' : 'android';",
    "const client = (name) => (globalThis.__ncm_host.android ? onAndroid(name) : 'pc');",
    // NCBL is the PC client's PLV/PLD format on every host. Its context expects the app
    // version and build code separately, then joins them for the outgoing cookie.
    "const identity = (name, forcedClient) => {",
    "  if (name !== 'scrobble_v1') return IDENTITY[forcedClient || client(name)];",
    "  const pc = IDENTITY.pc;",
    "  const version = pc.cookie.appver.split('.');",
    "  return { ...pc, cookie: { ...pc.cookie, appver: version.slice(0, -1).join('.'), versioncode: version.at(-1) } };",
    "};",
    "",
    // The browser-side fingerprint upstream re-rolls on every request (`_ntes_nuid`,
    // `_ntes_nnid`) or every launch (`WNMCID`). A fingerprint that changes per request is an
    // account that keeps changing devices, so it is minted once per install, in upstream's
    // formats, like the deviceId.
    "const installFingerprint = () => {",
    "  const saved = globalThis.__ncm_host.stateRead('fingerprint');",
    "  if (saved) {",
    "    try {",
    "      return JSON.parse(saved);",
    "    } catch (e) {}",
    "  }",
    "  const hex = (n) => Array.from(globalThis.__ncm_host.randomBytes(n), (b) => b.toString(16).padStart(2, '0')).join('');",
    "  const letters = Array.from(globalThis.__ncm_host.randomBytes(6), (b) => String.fromCharCode(97 + (b % 26))).join('');",
    "  const nuid = hex(32);",
    "  const minted = { _ntes_nuid: nuid, _ntes_nnid: nuid + ',' + Date.now(), WNMCID: letters + '.' + Date.now() + '.01.0' };",
    "  globalThis.__ncm_host.stateWrite('fingerprint', JSON.stringify(minted));",
    "  return minted;",
    "};",
    "const fingerprint = installFingerprint();",
    "",
    // Fill what the caller did not say. The transport is the identity's unless the caller named
    // one (the listen report's clientlog weblog) or the module routes itself (`scrobble`'s
    // clientlog domain); the UA and cookie fields follow the identity either way, since an eapi
    // call without a UA goes out as an iPhone.
    // The cellphone login as #294 upstream reproduces the PC client's: its `secrete` and the
    // `MUSIC_TU` ticket an 8830 answer hands out for the SMS stage. Calls may also pass a WebView
    // Watchman `antiCheatToken` (used by PC cellphone login); endpoints that require checkToken
    // without a WebView (like `playlist_subscribe`) self-sign WatchMan v4 directly inside the
    // isolate via `__ncm_checktoken_v4`.
    "const callRequest = (name, q) => {",
    "  const extra = {};",
    "  if (name === 'login_cellphone') {",
    "    if (!globalThis.__ncm_host.android) extra.secrete = 'music_middleuser_pclogin';",
    "    if (q.tu) extra.MUSIC_TU = String(q.tu);",
    "  }",
    "  if (!q.antiCheatToken && !Object.keys(extra).length) return request;",
    "  return (uri, data, options) =>",
    "    request(",
    "      uri,",
    "      { ...data, ...extra },",
    "      q.antiCheatToken",
    "        ? { ...options, checkToken: options.checkToken || 'v2', antiCheatToken: q.antiCheatToken }",
    "        : options",
    "    );",
    "};",
    "",
    // The handshake fetches the xeapi key once per launch, and every Android call is xeapi: a
    // launch whose handshake failed (offline on first run, a refused answer) would fail every call
    // until the next one. The key request itself needs no key, so an xeapi call without one asks
    // again first, at most every XEAPI_KEY_RETRY_MS so a dead network does not double each call.
    "const XEAPI_KEY_RETRY_MS = 30000;",
    "let xeapiKeyKnown = false;",
    "let xeapiKeyFetch = null;",
    "let xeapiKeyTriedAt = -Infinity;",
    "const ensureXeapiKey = () => {",
    "  if (xeapiKeyKnown || (xeapiKeyKnown = !!globalThis.__ncm_host.stateRead('xeapi_public_key')))",
    "    return Promise.resolve();",
    "  if (xeapiKeyFetch) return xeapiKeyFetch;",
    "  if (Date.now() - xeapiKeyTriedAt < XEAPI_KEY_RETRY_MS) return Promise.resolve();",
    "  xeapiKeyTriedAt = Date.now();",
    "  xeapiKeyFetch = getXeapiPublicKey({}, globalThis.deviceId || '')",
    "    .then((pk) => globalThis.__ncm_host.stateWrite('xeapi_public_key', JSON.stringify(pk)))",
    "    .catch((e) => globalThis.__ncm_host.log('warn', 'xeapi key retry failed: ' + (e && e.message ? e.message : String(e))))",
    "    .finally(() => (xeapiKeyFetch = null));",
    "  return xeapiKeyFetch;",
    "};",
    "",
    "const createOption = require('./util/option.js');",
    "const withIdentity = (name, q, baseCookie, forcedClient) => {",
    "  const id = identity(name, forcedClient);",
    "  const cookie = { ...baseCookie };",
    "  for (const [k, v] of Object.entries(id.cookie)) if (name === 'scrobble_v1' || cookie[k] === undefined) cookie[k] = v;",
    "  for (const [k, v] of Object.entries(fingerprint)) if (cookie[k] === undefined) cookie[k] = v;",
    "  if (!cookie.deviceId) cookie.deviceId = globalThis.deviceId;",
    "  if (!cookie.NMTID) {",
    "    const nmtid = globalThis.__ncm_host.stateRead('nmtid');",
    "    if (nmtid) cookie.NMTID = nmtid;",
    "  }",
    "  const out = { ...q, cookie };",
    "  if (out.ua === undefined) out.ua = id.ua;",
    "  if (out.crypto === undefined && name !== 'scrobble') out.crypto = id.crypto;",
    "  return out;",
    "};",
    "",
    "const SMS_FALLBACK_CODES = new Set([400, 404]);",
    "const LOGIN_FALLBACK_CODES = new Set([400, 404, 500]);",
    "const wrapAppLogin = (result, loginClient) => ({",
    "  status: 200,",
    "  body: {",
    "    ...JSON.parse(JSON.stringify(result.body).replace(/avatarImgId_str/g, 'avatarImgIdStr')),",
    "    cookie: (result.cookie || []).join(';'),",
    "  },",
    "  cookie: result.cookie || [],",
    "  __loginClient: loginClient,",
    "});",
    "const runAndroidSms = async (name, q, baseCookie, mod) => {",
    "  const req = callRequest(name, q);",
    "  const channel = q.channel || 'auto';",
    "  const webCall = async () => {",
    "    const res = await mod(withIdentity(name, q, baseCookie, 'web'), req);",
    "    if (name === 'login_cellphone' && res && res.body && res.body.code === 200) {",
    "      return { ...res, __loginClient: 'web' };",
    "    }",
    "    return res;",
    "  };",
    "  if (channel === 'web' || (name === 'login_cellphone' && !q.captcha)) {",
    "    return webCall();",
    "  }",
    "  const appArgs = withIdentity(name, q, baseCookie, 'android_eapi');",
    "  if (name === 'captcha_sent') {",
    "    const appData = { cellphone: q.phone, ctcode: q.ctcode || '86' };",
    "    if (q.ydDeviceToken) appData.ydDeviceToken = q.ydDeviceToken;",
    "    try {",
    "      const appResult = await req('/api/sms/captcha/sent', appData, createOption(appArgs, 'eapi'));",
    "      const code = appResult && appResult.body && appResult.body.code;",
    "      if (code === 200 || channel === 'app' || !SMS_FALLBACK_CODES.has(code)) return appResult;",
    "    } catch (e) {",
    "      if (channel === 'app' || !(e && e.body && SMS_FALLBACK_CODES.has(e.body.code))) throw e;",
    "    }",
    "    return webCall();",
    "  }",
    "  if (name === 'captcha_verify') {",
    "    const appData = { cellphone: q.phone, ctcode: q.ctcode || '86', captcha: q.captcha };",
    "    try {",
    "      const appResult = await req('/api/sms/captcha/verify', appData, createOption(appArgs, 'eapi'));",
    "      const code = appResult && appResult.body && appResult.body.code;",
    "      if (code === 200 || channel === 'app' || !SMS_FALLBACK_CODES.has(code)) return appResult;",
    "    } catch (e) {",
    "      if (channel === 'app' || !(e && e.body && SMS_FALLBACK_CODES.has(e.body.code))) throw e;",
    "    }",
    "    return webCall();",
    "  }",
    "  const appData = {",
    "    phone: q.phone,",
    "    countrycode: q.countrycode || '86',",
    "    captcha: q.captcha,",
    "    ...(q.sca ? { secureCaptcha: q.sca } : {}),",
    "  };",
    "  try {",
    "    const appResult = await req('/api/login/cellphone', appData, createOption(appArgs, 'eapi'));",
    "    const code = appResult && appResult.body && appResult.body.code;",
    "    if (code === 200) return wrapAppLogin(appResult, 'android');",
    "    if (channel === 'app' || !LOGIN_FALLBACK_CODES.has(code)) return appResult;",
    "  } catch (e) {",
    "    if (channel === 'app' || !(e && e.body && LOGIN_FALLBACK_CODES.has(e.body.code))) throw e;",
    "  }",
    "  return webCall();",
    "};",
    "",
    // Endpoint modules load on first call, never at startup. Two reasons:
    //
    //  1. Some modules run code at import time (`voice_upload` does
    //     `new xml2js.Parser()`), and those that depend on a stubbed package
    //     would take the whole isolate down during evaluation — including for
    //     callers that never touch them.
    //  2. Evaluating 439 modules to serve one endpoint is wasted startup.
    "const loaders = {",
    ...names.map((n) => `  ${JSON.stringify(n)}: () => require("./module/${n}.js"),`),
    "};",
    "",
    "const loaded = Object.create(null);",
    "const load = (name) => {",
    "  if (!(name in loaded)) loaded[name] = loaders[name]();",
    "  return loaded[name];",
    "};",
    "",
    // Mirrors main.js's per-call wrapper: normalize the cookie into the object
    // form the modules expect, then hand them the shared request function.
    //
    // The result is JSON, and the promise never rejects. `util/request.js`
    // rejects with its `answer` object for any non-200 upstream code, but those
    // are real responses the caller acts on (301 = not logged in, and so on) —
    // surfacing them as isolate errors would lose the body.
    "const normalize = (r, ok) => {",
    "  try {",
    "    if (r && typeof r === 'object' && 'body' in r) {",
    "      return JSON.stringify({",
    "        ok,",
    "        status: typeof r.status === 'number' ? r.status : ok ? 200 : 500,",
    "        body: r.body,",
    "        cookie: r.cookie || [],",
    "      });",
    "    }",
    "    const msg = r && r.message ? r.message : String(r);",
    "    return JSON.stringify({ ok: false, status: 500, body: { code: 500, msg }, cookie: [] });",
    "  } catch (e) {",
    "    // A body that will not serialize (cycles, BigInt) must still produce a",
    "    // well-formed envelope rather than taking down the isolate.",
    "    return JSON.stringify({",
    "      ok: false,",
    "      status: 500,",
    "      body: { code: 500, msg: 'response could not be serialized: ' + (e && e.message) },",
    "      cookie: [],",
    "    });",
    "  }",
    "};",
    "",
    "globalThis.__ncmProtocol = {",
    "  version: " + JSON.stringify(PKG_VERSION) + ",",
    "  endpoints: Object.keys(loaders),",
    "  call(name, queryJson) {",
    "    if (!Object.hasOwn(loaders, name)) {",
    "      return Promise.resolve(",
    "        normalize({ status: 404, body: { code: 404, msg: 'unknown endpoint: ' + name } }, false)",
    "      );",
    "    }",
    "    let q;",
    "    try {",
    "      q = queryJson ? JSON.parse(queryJson) : {};",
    "    } catch (e) {",
    "      return Promise.resolve(",
    "        normalize({ status: 400, body: { code: 400, msg: 'malformed query JSON' } }, false)",
    "      );",
    "    }",
    "    const cookie =",
    "      typeof q.cookie === 'string' ? cookieToJson(q.cookie) : q.cookie || {};",
    // Modules that read the cookie raw (`scrobble_v1`'s NCBL context) never pass
    // through `request.js`, which is what falls back to the global id, and
    // nothing upstream supplies a clientSign at all. The clientSign is the
    // desktop client's, so only the desktop NCBL upload carries it: weapi
    // copies every cookie field into the header, and an Android or web
    // identity must not arrive signed as a Windows PC.
    "    if (!cookie.clientSign && name === 'scrobble_v1') cookie.clientSign = clientSign;",
    "    try {",
    "      // load() is inside the try: a module that throws while being",
    "      // evaluated (an unavailable dependency at import time) must report",
    "      // as a failed call, not escape into the host.",
    "      const mod = load(name);",
    "      if (globalThis.__ncm_host.android && ANDROID_SMS_LOGIN.has(name)) {",
    "        return runAndroidSms(name, q, cookie, mod).then(",
    "          (r) => (recordLogin(name, r), normalize(r, true)),",
    "          (e) => normalize(e, false)",
    "        );",
    "      }",
    "      const args = withIdentity(name, q, cookie);",
    "      const ready = args.crypto === 'xeapi' ? ensureXeapiKey() : Promise.resolve();",
    "      return ready",
    "        .then(() => mod(args, callRequest(name, q)))",
    "        .then(",
    "          (r) => (recordLogin(name, r), normalize(r, true)),",
    "          (e) => normalize(e, false)",
    "        );",
    "    } catch (e) {",
    "      return Promise.resolve(normalize(e, false));",
    "    }",
    "  },",
    "",
    // Equivalent of the upstream `generateConfig.js`, which the deployed server
    // runs once at startup. The embedded runtime has no such step, so it does
    // the same work itself.
    //
    // The ordering is subtle and worth stating, because it looks wrong:
    //
    //   * The xeapi key request needs a deviceId.
    //   * The only thing that mints a deviceId is `register_anonimous`, which
    //     publishes it to `globalThis.deviceId` *before* issuing its own
    //     request — and that request is itself xeapi, so on cold state it
    //     fails for want of the very key we are trying to fetch.
    //
    // So the first anonymous attempt is expected to fail; it runs for its side
    // effect. Upstream gets the same result by accident, converging only on a
    // second process launch. Doing both passes here makes a cold start work in
    // one go.
    "  async bootstrap() {",
    "    const report = { xeapiKey: null, anonymousToken: null };",
    "",
    "    const anonymous = async () => {",
    "      try {",
    "        const res = await load('register_anonimous')(withIdentity('register_anonimous', {}, {}), request);",
    "        const raw = res && res.body && res.body.cookie;",
    "        const obj = raw ? cookieToJson(raw) : {};",
    "        if (!obj.MUSIC_A) return 'no MUSIC_A in response';",
    "        globalThis.__ncm_host.stateWrite('anonymous_token', obj.MUSIC_A);",
    "        return 'ok';",
    "      } catch (e) {",
    "        return 'failed: ' + (e && e.message ? e.message : String(e));",
    "      }",
    "    };",
    "",
    "    report.anonymousToken = await anonymous();",
    "",
    "    try {",
    "      let current = {};",
    "      const cached = globalThis.__ncm_host.stateRead('xeapi_public_key');",
    "      if (cached) {",
    "        try {",
    "          current = JSON.parse(cached);",
    "        } catch (e) {}",
    "      }",
    "      const pk = await getXeapiPublicKey(current, globalThis.deviceId || '');",
    "      globalThis.__ncm_host.stateWrite('xeapi_public_key', JSON.stringify(pk));",
    "      report.xeapiKey = 'ok';",
    "    } catch (e) {",
    "      report.xeapiKey = 'failed: ' + (e && e.message ? e.message : String(e));",
    "    }",
    "",
    "    if (report.xeapiKey === 'ok' && report.anonymousToken !== 'ok') {",
    "      report.anonymousToken = await anonymous();",
    "    }",
    "",
    "    return JSON.stringify(report);",
    "  },",
    "};",
    "",
  ];

  const entry = path.join(PKG_DIR, "__ncm_entry.js");
  fs.writeFileSync(entry, lines.join("\n"));
  return { entry, count: names.length };
}

// ── esbuild plugin: route every bare import ──────────────────────

const routingPlugin = {
  name: "ncm-host-routing",
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      // Relative and absolute paths resolve normally.
      if (args.path.startsWith(".") || path.isAbsolute(args.path)) return null;

      if (Object.hasOwn(SHIMMED, args.path)) {
        return { path: path.join(SHIM, SHIMMED[args.path]) };
      }
      if (Object.hasOwn(UNAVAILABLE, args.path)) {
        // Keyed by the module's own specifier, not a shared shim path:
        // esbuild caches onLoad results per (path, namespace), so reusing one
        // path would collapse every stub into whichever one loaded first —
        // `require('dotenv')` would silently come back as the qrcode stub.
        return { path: args.path, namespace: "ncm-unavailable" };
      }
      if (VENDORED.has(args.path) || args.path.startsWith("crypto-js/")) return null;

      return {
        errors: [
          {
            text:
              `unrouted dependency "${args.path}" (imported from ${path.relative(PKG_DIR, args.importer)}).\n` +
              `Add it to SHIMMED, UNAVAILABLE or VENDORED in scripts/build-ncm-protocol.mjs — ` +
              `leaving it unrouted would build a bundle that only fails inside the isolate.`,
          },
        ],
      };
    });

    // NMTID, the device token Netease issues, decides how its risk control treats a login.
    // (The os=osx patch for weapi logins that used to sit here is gone: every call now names
    // its platform, see IDENTITY in the entry.)
    //
    // 1. Login requests must not carry a *fabricated* NMTID. NMTID is a device token
    // Netease issues; upstream mints a random "00O" + hex for weapi requests, which
    // Netease's risk control rejects: a cellphone login with it answers -462
    // (verifyType 40, a captcha challenge) even for a correct SMS code. Measured
    // against unmodified upstream, same host, same code: fabricated -462; none, or
    // the real value harvested from an earlier eapi response, goes through to the
    // account check. A real NMTID (the caller's, or the one cached from a response)
    // is kept; only the invented fallback is dropped for `login` URIs, as ncm-api-rs
    // does. processCookieObject has no uri, so it is threaded in. Each edit is
    // asserted, so an upstream bump that moves the lines fails the build instead of
    // silently shipping the bug.
    b.onLoad({ filter: /[\\/]module[\\/]playlist_subscribe\.js$/ }, (args) => {
      if (!args.path.startsWith(PKG_DIR)) return null;
      let src = fs.readFileSync(args.path, "utf8");
      // Default playlist_subscribe (both subscribe and unsubscribe) to self-signed
      // WatchMan v4 in the request body instead of upstream's jsdom-backed v2 +
      // hardcoded stale APP_CONF.checkToken.
      const from =
        "  const data = {\n" +
        "    id: query.id,\n" +
        "    ...(query.t === 1\n" +
        "      ? { checkToken: query.checkToken || APP_CONF.checkToken }\n" +
        "      : {}),\n" +
        "  }\n" +
        "  query.checkToken = 'v2' // 强制开启checkToken";
      const to =
        "  const data = {\n" +
        "    id: query.id,\n" +
        "  }\n" +
        "  query.checkToken = query.checkToken || (query.antiCheatToken ? 'v2' : 'v4')";
      if (src.split(from).length !== 2) {
        return {
          errors: [{ text: "module/playlist_subscribe.js no longer matches the checkToken v4 patch" }],
        };
      }
      src = src.replace(from, () => to);
      return { contents: src, loader: "js", resolveDir: path.dirname(args.path) };
    });

    b.onLoad({ filter: /[\\/]util[\\/]request\.js$/ }, (args) => {
      if (!args.path.startsWith(PKG_DIR)) return null;
      let src = fs.readFileSync(args.path, "utf8");
      const edits = [
        [
          "const {\n  getToken: antiCheatTokenV3,\n} = require('../module/register_checktoken_v3')",
          "const {\n  getToken: antiCheatTokenV3,\n} = require('../module/register_checktoken_v3')\nconst {\n  getToken: antiCheatTokenV4,\n  invalidateDt: antiCheatTokenV4Invalidate,\n} = require('__ncm_checktoken_v4')",
        ],
        [
          "const processCookieObject = (cookie, crypto) => {",
          "const processCookieObject = (cookie, crypto, uri = '') => {",
        ],
        [
          "cookie = processCookieObject(cookie, crypto)",
          "cookie = processCookieObject(cookie, crypto, uri)",
        ],
        [
          // 2. The NMTID Netease issues is a device token, so it is kept for the install rather
          // than re-harvested (or, failing that, invented) at every launch.
          "let NMTID = ''",
          "let NMTID = globalThis.__ncm_host.stateRead('nmtid') || ''",
        ],
        [
          // 3. WatchMan checkToken handling:
          // - v2 with a caller-supplied WebView token keeps the X-antiCheatToken header path
          //   (used by PC cellphone login).
          // - v4 (and v2 without a caller token) self-signs natively via __ncm_checktoken_v4
          //   and places `checkToken` in the request body (`body_checktoken = true`), never
          //   in the eapi Cookie/header (where Netease answers 405).
          "  let token = ''\n  switch (options.checkToken) {\n    case 'v2':\n      // 每次实时获取反作弊 token，不缓存\n      token = await antiCheatTokenV2()\n      break\n    case 'v3':\n      // 每次实时获取反作弊 token，不缓存\n      token = await antiCheatTokenV3()\n      break\n  }",
          "  let token = ''\n  let body_checktoken = false\n  switch (options.checkToken) {\n    case 'v2':\n      if (options.antiCheatToken) {\n        token = options.antiCheatToken\n      } else {\n        body_checktoken = true\n        token = await antiCheatTokenV4()\n      }\n      break\n    case 'v3':\n      token = await antiCheatTokenV3()\n      break\n    case 'v4':\n      body_checktoken = true\n      token = await antiCheatTokenV4()\n      break\n  }",
        ],
        [
          "    // 根据加密方式处理\n    switch (crypto) {",
          "    if (body_checktoken && token) {\n      data.checkToken = token\n    }\n    // 根据加密方式处理\n    switch (crypto) {",
        ],
        [
          "        data.csrf_token = csrfToken\n        if (options.checkToken) {\n          headers['X-antiCheatToken'] = token\n        }",
          "        data.csrf_token = csrfToken\n        if (options.checkToken && !body_checktoken && token) {\n          headers['X-antiCheatToken'] = token\n        }",
        ],
        [
          "        if (cookie.MUSIC_U) headers['x-music-u'] = cookie.MUSIC_U\n        if (options.checkToken) {\n          headers['X-antiCheatToken'] = token\n        }",
          "        if (cookie.MUSIC_U) headers['x-music-u'] = cookie.MUSIC_U\n        if (options.checkToken && !body_checktoken && token) {\n          headers['X-antiCheatToken'] = token\n        }",
        ],
        [
          "        if (options.checkToken) header['X-antiCheatToken'] = token",
          "        if (options.checkToken && !body_checktoken && token) {\n          header['X-antiCheatToken'] = token\n          headers['X-antiCheatToken'] = token\n        }",
        ],
        [
          "        if (answer.status === 200) {",
          "        if (\n          body_checktoken &&\n          answer.body &&\n          (answer.body.code === 250 || answer.body.code === 405)\n        ) {\n          try {\n            antiCheatTokenV4Invalidate(answer.body.code === 250)\n          } catch (e) {}\n        }\n\n        if (answer.status === 200) {",
        ],
        [
          "              NMTID = match[1]",
          "              NMTID = match[1]\n              globalThis.__ncm_host.stateWrite('nmtid', NMTID)",
        ],
        [
          "  } else if (NMTID_RETRIES_LEFT <= 0 || crypto !== 'eapi') {",
          "  } else if (\n    (NMTID_RETRIES_LEFT <= 0 || crypto !== 'eapi') &&\n    !uri.includes('login')\n  ) {",
        ],
      ];
      for (const [from, to] of edits) {
        if (src.split(from).length !== 2) {
          return {
            errors: [{ text: `util/request.js no longer matches the NMTID patch: ${from}` }],
          };
        }
        src = src.replace(from, () => to);
      }
      return { contents: src, loader: "js", resolveDir: path.dirname(args.path) };
    });

    b.onLoad({ filter: /.*/, namespace: "ncm-unavailable" }, (args) => ({
      contents:
        `import { unavailable } from ${JSON.stringify(path.join(SHIM, "unavailable.js").replace(/\\/g, "/"))};\n` +
        `module.exports = unavailable(${JSON.stringify(args.path)}, ${JSON.stringify(UNAVAILABLE[args.path])});\n`,
      loader: "js",
      resolveDir: SHIM,
    }));
  },
};

// ── Main ─────────────────────────────────────────────────────────

async function main() {
  await ensurePackage();
  const assets = generateAssets();
  const { entry, count } = generateEntry();

  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2023",
    minify: true,
    write: false,
    metafile: true,
    legalComments: "none",
    // crypto-js probes for `global` when deciding how to source randomness.
    // `__dirname` only ever reaches `path.join(__dirname, '../data/...')`, and
    // the fs shim matches assets by path suffix, so any stable value works —
    // but it has to exist, or the CIDR table silently fails to load and the
    // realIP header falls back.
    define: {
      global: "globalThis",
      __dirname: '"/ncm"',
      __filename: '"/ncm/index.js"',
      "process.env.NODE_ENV": '"production"',
    },
    plugins: [routingPlugin],
  });

  const banner =
    `// GENERATED — do not edit. Source: ${PKG_NAME}@${PKG_VERSION}\n` +
    `// Rebuild: pnpm build:ncm-protocol\n`;
  const code = banner + result.outputFiles[0].text;
  const digest = createHash("sha256").update(code).digest("hex");

  if (checkOnly) {
    if (!fs.existsSync(OUT_FILE)) {
      console.error("✘ ncm-protocol.js is missing. Run: pnpm build:ncm-protocol");
      process.exit(1);
    }
    const committed = fs.readFileSync(OUT_FILE, "utf8");
    if (committed !== code) {
      console.error(
        "✘ ncm-protocol.js is stale — it does not match what this script produces.\n" +
          "  Run: pnpm build:ncm-protocol",
      );
      process.exit(1);
    }
    console.error(
      `✔ ncm-protocol.js is current (${count} endpoints, sha256 ${digest.slice(0, 12)})`,
    );
    return;
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, code);

  const gz = (await import("node:zlib")).gzipSync(Buffer.from(code)).length;
  const assetBytes = Object.values(assets).reduce((a, b) => a + b, 0);
  console.error(
    `✔ ${path.relative(REPO, OUT_FILE)}\n` +
      `  ${count} endpoints | ${code.length} B | ${gz} B gzip | sha256 ${digest.slice(0, 12)}\n` +
      `  inlined assets: ${Object.keys(assets).join(", ")} (${assetBytes} B)`,
  );
}

main().catch((e) => {
  console.error(`✘ ${e.message}`);
  process.exit(1);
});
