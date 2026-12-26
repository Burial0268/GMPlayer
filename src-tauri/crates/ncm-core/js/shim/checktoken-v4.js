// Self-signed WatchMan v4 anti-cheat checkToken for the embedded NCM runtime.
//
// Registers a `dt` once every 20 hours via `POST https://ac.dun.163.com/v2/m/d`
// (AES-128-ECB/PKCS7 + RSA-1024/PKCS1v1.5), persists it in `StateStore` across
// launches, and mints a fresh nonce token locally on each request with zero DOM
// or WebView involvement.
//
// Protocol details (Android 9.6.22 `com.netease.mobsec.h`):
//   - Nonce MD5 salt (`t.a`) and optional signature salt (`p.a`) are distinct.
//   - Token is sent in the request body (`data.checkToken`), not in Cookie/header.

import { Buffer } from "./buffer.js";
import crypto from "./node-crypto.js";
import axios from "./axios.js";

const RSA_DER_B64 =
  "MIGJAoGBALS9WZIVxbYuTv0Z7PU4D3s8Fv6AXi/MbKiNOCeAX36pEMYImFp4AZI0Ix3WSdiabr8NbwmAtM9FVLt1my8c59vjB1Ct7KVia9AkkeEgcIA6fKx09aWAU6sgJTOl4W/fgv0uJmmZkqJd7pG4355K7XEgrbOu/C0l+Vb8AB91P/6zAgMBAAE=";

const REG_URL = "https://ac.dun.163.com/v2/m/d";
const STATE_KEY = "checktoken_v4_dt";
const DT_TTL_MS = 20 * 3600 * 1000;
const DT_MIN_RETRY_AGE_MS = 5 * 60 * 1000;
const XOR_KEY = Buffer.from([31, 125, 0xf4, 60, 32, 0x30]);
const SALT_NONCE = Buffer.from("7pNRBg3m2HgFFIuxSjcxnlGvyRGAnrBY");
const SALT_SIG = Buffer.from("mvcgwOjB5yIpKyKGbqbmp7w3PBjknDGx");
const R_VERSION = 5;

const TEMPLATE = {
  0: "200",
  1: "A4.4.7.16",
  10: "",
  2: "",
  3: "",
  9: "YD00000558929251",
  A: 1796568879,
  ABS: "",
  B: 36,
  BD: "missi-user 16 BP2A.250605.031.A3 OS3.0.308.0.WNNCNXM release-keys",
  BF: "Redmi/rothko/rothko:16/BP2A.250605.031.A3/OS3.0.308.0.WNNCNXM:user/release-keys",
  BP: "missi",
  C: "",
  D: "",
  F: 0,
  GSS: "",
  GVB: "",
  HW: "mt6989",
  I: "",
  M: 24,
  P: "",
  PB: "rothko",
  PD: "rothko",
  PN: "rothko",
  US: "adb",
  VD: "",
  a: "2407FRK8EC",
  b: "arm64-v8a",
  bl: 100,
  bn: "44",
  c: "",
  ch: "netease",
  cp: "Unknown",
  cs: 1,
  d: "",
  f: 12004,
  fd: "6",
  fm: "67160",
  g: "9.6.13",
  h: 729065590,
  h2: 1428224919,
  hf: "android.os.BinderProxy",
  icp: 0,
  in: "",
  inf: 1,
  ll: "zh",
  mf: "Xiaomi",
  mo: 0,
  mr: 10610,
  n: -1,
  nt: -1,
  pn: "com.netease.cloudmusic",
  psek: "",
  q: 1796568879,
  r: 0,
  rm: 0,
  sin: "None",
  t: 5,
  ta: "release-keys",
  td: "481",
  tm: "11447228",
  u: 0,
  v: "16",
  vp: "10.1.10.1",
  wp: "",
  y: 1796568879,
};

let seq = 0;
const nextSeq = () => {
  seq = (seq + 1) & 0xffff;
  return String(seq);
};

function buildReport() {
  const r = { ...TEMPLATE };
  r.I = crypto.randomBytes(8).toString("hex");
  r.d = crypto.randomBytes(16).toString("hex");
  r["4"] = crypto.randomUUID().replace(/-/g, "");
  r["5"] = String(Math.floor(Date.now() / 1000));
  r["6"] = nextSeq();
  r["7"] = "";
  r["8"] = "";
  return r;
}

function encryptPlain(plain) {
  const out = Buffer.allocUnsafe(plain.length);
  for (let i = 0; i < plain.length; i++) {
    out[i] = (256 - ((XOR_KEY[i % 6] ^ plain[i]) & 0xff)) & 0xff;
  }
  return out.toString("hex");
}

function u64be(v) {
  const out = Buffer.alloc(8);
  let x = BigInt.asUintN(64, BigInt(v));
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

function genNonce(tsMs, uuid64) {
  const ts = u64be(BigInt(tsMs ?? Date.now()));
  const u = u64be(uuid64 ?? BigInt("0x" + crypto.randomBytes(8).toString("hex")));
  const payload = Buffer.allocUnsafe(16);
  for (let k = 0; k < 8; k++) {
    const t = ts[k];
    const x = u[k];
    let even =
      (((t >> 4) & 1) << 1) | (((t >> 5) & 1) << 3) | (((t >> 6) & 1) << 5) | (((t >> 7) & 1) << 7);
    even |= ((x >> 4) & 1) | (((x >> 5) & 1) << 2) | (((x >> 6) & 1) << 4) | (((x >> 7) & 1) << 6);
    let odd =
      ((t & 1) << 1) | (((t >> 1) & 1) << 3) | (((t >> 2) & 1) << 5) | (((t >> 3) & 1) << 7);
    odd |= (x & 1) | (((x >> 1) & 1) << 2) | (((x >> 2) & 1) << 4) | (((x >> 3) & 1) << 6);
    payload[2 * k] = even;
    payload[2 * k + 1] = odd;
  }
  const head = crypto
    .createHash("md5")
    .update(Buffer.concat([payload, SALT_NONCE]))
    .digest()
    .subarray(0, 8);
  return Buffer.concat([head, payload]).toString("base64");
}

function sign(dt, nonceB64, r = R_VERSION) {
  return crypto
    .createHash("md5")
    .update(Buffer.concat([Buffer.from(String(r) + dt + nonceB64), SALT_SIG]))
    .digest()
    .toString("base64");
}

function buildToken(dt, { withSig = false } = {}) {
  const nonce = genNonce();
  const obj = { r: R_VERSION, d: dt, b: nonce };
  if (withSig) obj.t = sign(dt, nonce, R_VERSION);
  return encryptPlain(Buffer.from(JSON.stringify(obj)));
}

let dtCache = { dt: "", ts: 0 };
let minting = null;

function isFresh(entry) {
  if (!entry || typeof entry.dt !== "string" || !entry.dt || typeof entry.ts !== "number") {
    return false;
  }
  const age = Date.now() - entry.ts;
  return age >= 0 && age < DT_TTL_MS;
}

function readPersistedDt() {
  const raw = globalThis.__ncm_host.stateRead(STATE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return isFresh(parsed) ? { dt: parsed.dt, ts: parsed.ts } : null;
  } catch {
    return null;
  }
}

function writePersistedDt(dt, ts) {
  globalThis.__ncm_host.stateWrite(STATE_KEY, dt ? JSON.stringify({ dt, ts }) : "");
}

async function mintDt() {
  const rep = buildReport();
  const plain = Buffer.from(JSON.stringify(rep));
  const key = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-128-ecb", key, null);
  const rdata = Buffer.concat([cipher.update(plain), cipher.final()]);
  const rk = crypto.publicEncrypt(
    {
      key: Buffer.from(RSA_DER_B64, "base64"),
      format: "der",
      type: "pkcs1",
      padding: crypto.constants.RSA_PKCS1_PADDING,
    },
    key,
  );
  const body =
    "d=" +
    encodeURIComponent(
      JSON.stringify({
        rdata: rdata.toString("base64"),
        rk: rk.toString("base64"),
      }),
    );
  const res = await axios.post(REG_URL, body, {
    timeout: 10000,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "okhttp/3.12.13",
    },
  });
  const dt = res && res.data && res.data.result && res.data.result.dt;
  if (typeof dt !== "string" || !dt) {
    const code = res && res.data ? res.data.code : res && res.status;
    throw new Error(`v4 registration refused (code ${code ?? "unknown"})`);
  }
  const ts = Date.now();
  dtCache = { dt, ts };
  writePersistedDt(dt, ts);
  return dt;
}

async function getDt() {
  if (isFresh(dtCache)) return dtCache.dt;
  const persisted = readPersistedDt();
  if (persisted) {
    dtCache = persisted;
    return persisted.dt;
  }
  if (!minting) {
    minting = mintDt().finally(() => {
      minting = null;
    });
  }
  return minting;
}

export function invalidateDt(force = true) {
  if (!force) {
    const entry = isFresh(dtCache) ? dtCache : readPersistedDt();
    if (entry && Date.now() - entry.ts < DT_MIN_RETRY_AGE_MS) {
      return;
    }
  }
  dtCache = { dt: "", ts: 0 };
  minting = null;
  writePersistedDt("", 0);
}

export async function getToken() {
  try {
    const dt = await getDt();
    return buildToken(dt, { withSig: false });
  } catch (e) {
    globalThis.__ncm_host.log(
      "warn",
      "[ncm-anticheat] v4 unavailable: " + (e && e.message ? e.message : String(e)),
    );
    return "";
  }
}

export { buildToken, encryptPlain, genNonce, sign };
export default { getToken, invalidateDt, buildToken, encryptPlain, genNonce, sign };
