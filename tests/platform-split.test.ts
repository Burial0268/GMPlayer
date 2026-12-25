// Platform differences live in the platform files; shared code asks those. A check that creeps back
// into shared code fails here.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

/** Files under `dir` with one of `extensions` whose text matches `pattern`. */
const matching = (dir: string, extensions: string[], pattern: RegExp) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => `${dir}/${name.replaceAll("\\", "/")}`)
    .filter((path) => extensions.some((extension) => path.endsWith(extension)))
    .filter((path) => pattern.test(readFileSync(path, "utf8")))
    .sort();

test("the page asks utils/app/platform.ts which system and engine it runs on", () => {
  assert.deepEqual(
    matching("src", [".ts", ".vue"], /navigator\??\.(vendor|platform|userAgent)\b/),
    [
      "src/utils/AudioContext/AudioContextManager.ts", // touch screens count as mobile here
      "src/utils/app/systemInfo.ts", // version numbers for the About page
      "src/utils/tauri/core/env.ts", // the web fallback of the Rust command
      "src/utils/tauri/platform/mobile.ts", // isMobileDevice, asked on every call
    ],
  );
});

test("the native windows ask window/platform for what differs between desktops", () => {
  const files = matching("src-tauri/src/desktop/window", [".rs"], /cfg.*(target_os|windows|unix)/);
  assert.deepEqual(
    files.filter((path) => !path.includes("/window/platform/")),
    [
      "src-tauri/src/desktop/window/commands.rs", // Unix termination signals
      "src-tauri/src/desktop/window/config.rs", // the taskbar lyrics exist on Windows only
    ],
  );
});

test("the library, downloads and media session keep each system's half in platform/", () => {
  const cfg = /cfg.*target_os/;
  assert.deepEqual(matching("src-tauri/src/download", [".rs"], cfg), [
    "src-tauri/src/download/platform/mod.rs",
  ]);
  assert.deepEqual(matching("src-tauri/src/local", [".rs"], cfg), [
    "src-tauri/src/local/platform/mod.rs",
    "src-tauri/src/local/playlist.rs", // whether paths ignore case
  ]);
  // `media/mod.rs` keeps its state machine's own `cfg`s, but calls no system.
  assert.doesNotMatch(
    readFileSync("src-tauri/src/media/mod.rs", "utf8"),
    /use (tauri_plugin_media_session|gmplayer_now_playing_controls)/,
  );
});

test("no element takes a registered property with `inherit`: WebKit never updates it", () => {
  const registered = matching("src", [".vue", ".scss"], /@property --/).flatMap((path) =>
    [...readFileSync(path, "utf8").matchAll(/@property (--[\w-]+)/g)].map(([, name]) => name),
  );
  assert.ok(registered.length > 0);
  assert.deepEqual(
    matching("src", [".vue", ".scss"], new RegExp(`(${registered.join("|")}): inherit;`)),
    [],
  );
});
