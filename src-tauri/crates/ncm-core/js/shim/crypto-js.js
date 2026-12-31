// The upstream package still imports CryptoJS, though the project has been
// discontinued. Keep only the small API surface it uses and route every
// operation through the existing Rust-backed node:crypto shim.

import crypto from "./node-crypto.js";
import { Buffer } from "./buffer.js";

const asBytes = (value) => {
  if (value instanceof WordArray) return value.bytes;
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  throw new TypeError("crypto-js shim: expected a string or byte array");
};

class WordArray {
  constructor(bytes) {
    this.bytes = Buffer.from(bytes);
    this.sigBytes = this.bytes.length;
  }

  toString(encoder = enc.Hex) {
    return encoder.stringify(this);
  }

  static random(size) {
    return new WordArray(crypto.randomBytes(size));
  }
}

const enc = {
  Hex: {
    stringify: (wordArray) => Buffer.from(asBytes(wordArray)).toString("hex"),
    parse: (text) => new WordArray(Buffer.from(String(text), "hex")),
  },
  Base64: {
    stringify: (wordArray) => Buffer.from(asBytes(wordArray)).toString("base64"),
    parse: (text) => new WordArray(Buffer.from(String(text), "base64")),
  },
  Utf8: {
    stringify: (wordArray) => {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(asBytes(wordArray));
      } catch {
        throw new Error("Malformed UTF-8 data");
      }
    },
    parse: (text) => new WordArray(Buffer.from(String(text), "utf8")),
  },
};

const mode = {
  CBC: { name: "cbc" },
  ECB: { name: "ecb" },
};

const encryptAes = (message, key, cfg = {}) => {
  const keyBytes = asBytes(key);
  const modeName = cfg.mode?.name || "cbc";
  const iv = cfg.iv ? asBytes(cfg.iv) : Buffer.alloc(0);
  const cipher = crypto.createCipheriv(`aes-${keyBytes.length * 8}-${modeName}`, keyBytes, iv);
  const ciphertext = new WordArray(
    Buffer.concat([cipher.update(asBytes(message)), cipher.final()]),
  );
  return {
    ciphertext,
    toString: (encoder = enc.Base64) => ciphertext.toString(encoder),
  };
};

const decryptAes = (encrypted, key, cfg = {}) => {
  const ciphertext =
    typeof encrypted === "string"
      ? Buffer.from(encrypted, "base64")
      : asBytes(encrypted?.ciphertext ?? encrypted);
  const keyBytes = asBytes(key);
  const modeName = cfg.mode?.name || "cbc";
  const iv = cfg.iv ? asBytes(cfg.iv) : Buffer.alloc(0);
  const decipher = crypto.createDecipheriv(`aes-${keyBytes.length * 8}-${modeName}`, keyBytes, iv);
  return new WordArray(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
};

const CryptoJS = {
  AES: { encrypt: encryptAes, decrypt: decryptAes },
  MD5: (message) =>
    new WordArray(
      crypto
        .createHash("md5")
        .update(message ? asBytes(message) : Buffer.alloc(0))
        .digest(),
    ),
  enc,
  lib: { WordArray },
  mode,
  pad: { Pkcs7: {} },
};

// Upstream consumes this package with CommonJS require(), which receives the
// ESM namespace object in esbuild. Named exports preserve CryptoJS's original
// top-level shape for those call sites.
export const AES = CryptoJS.AES;
export const MD5 = CryptoJS.MD5;
export const lib = CryptoJS.lib;
export const pad = CryptoJS.pad;
export { enc, mode };
export default CryptoJS;
