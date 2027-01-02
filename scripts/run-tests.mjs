import { build } from "esbuild";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CACHE_DIR = resolve(ROOT, ".cache/frontend-tests");
const SRC_DIR = resolve(ROOT, "src");
// Bundled from source like the app's own files, where other packages stay external.
const PACKAGES = Object.fromEntries(
  readdirSync(resolve(ROOT, "packages")).map((name) => [
    `@gmplayer/${name}`,
    resolve(ROOT, "packages", name, "src"),
  ]),
);

const stubPlugin = (name, filter, contents) => ({
  name,
  setup(b) {
    const namespace = `stub:${name}`;
    b.onResolve({ filter }, () => ({ path: name, namespace }));
    b.onLoad({ filter: /.*/, namespace }, () => ({ contents, loader: "js" }));
  },
});

/**
 * Frontend unit/regression test suites.
 *
 * Each entry either runs directly with `node --test` (`direct: true`) or is bundled
 * via esbuild into `.cache/frontend-tests/<name>.test.cjs` first.
 */
const SUITES = {
  navigation: {
    entry: "tests/navigation.test.ts",
  },
  orpheus: {
    entry: "tests/orpheus.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-orpheus-song-api",
        /^@\/api\/song$/,
        "export const getMusicDetail = (id) => globalThis.__orpheusTest.getMusicDetail(id);",
      ),
      stubPlugin(
        "stub-orpheus-play-all",
        /^@\/composables\/usePlayAllSong$/,
        "export const usePlayAllSong = () => ({ playAllSong: (songs) => globalThis.__orpheusTest.playAllSong(songs) });",
      ),
      stubPlugin(
        "stub-orpheus-navigation",
        /^@\/utils\/navigation$/,
        "export const useLayerNavigation = () => ({ openPage: (to) => globalThis.__orpheusTest.openPage(to) });",
      ),
      stubPlugin(
        "stub-orpheus-song-entry",
        /^@\/utils\/ncm\/transformSongData$/,
        "export const songEntry = (song) => ({ id: song.id, name: song.name });",
      ),
    ],
  },
  "audio-ui": {
    entry: "tests/audio-ui-delay.test.ts",
  },
  "automix-curves": {
    entry: "tests/automix-curves.test.ts",
  },
  "native-sound-attach": {
    entry: "tests/native-sound-attach.test.ts",
  },
  "audio-lifecycle": {
    entry: "tests/audio-lifecycle.test.ts",
  },
  "listen-together": {
    entry: "tests/listen-together.test.ts",
  },
  "automix-native": {
    entry: "tests/automix-native.test.ts",
  },
  "last-backend-session": {
    entry: "tests/last-backend-session.test.ts",
    alias: true,
  },
  "personal-fm": {
    entry: "tests/personal-fm.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-personal-fm-runtime",
        /^@\/utils\/tauri\/core\/runtime$/,
        "export const isTauri = () => globalThis.__personalFmTest?.isTauri ?? false;",
      ),
      stubPlugin(
        "stub-personal-fm-transport",
        /^@\/utils\/tauri\/audio\/transport$/,
        "export const getAudioBackendTransport = () => ({ send: (message) => globalThis.__personalFmTest.messages.push(message) });",
      ),
      stubPlugin(
        "stub-personal-fm-signals",
        /^@\/utils\/AudioContext\/sound\/backend\/signals$/,
        "export const setNativePersonalFmActive = (active) => { globalThis.__personalFmTest.active = active; };",
      ),
      stubPlugin(
        "stub-personal-fm-config-sync",
        /^\.\/NativeResolverConfigSync$/,
        "export const syncNativeResolverConfig = (options) => { globalThis.__personalFmTest.configSyncs.push(options); };",
      ),
    ],
  },
  "comment-cache": {
    entry: "tests/comment-cache.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-ncm-request",
        /^@\/utils\/ncm\/request$/,
        "export default (config) => globalThis.__commentRequest(config);",
      ),
    ],
  },
  "desktop-lyric-layout": {
    entry: "tests/desktop-lyric-layout.test.ts",
    alias: true,
  },
  "bridge-clock": {
    entry: "tests/bridge-clock.test.ts",
    alias: true,
  },
  "taskbar-lines": {
    entry: "tests/taskbar-lines.test.ts",
    alias: true,
  },
  "song-wiki": {
    entry: "tests/song-wiki.test.ts",
    alias: true,
  },
  "playlist-rows": {
    entry: "tests/playlist-rows.test.ts",
    alias: true,
  },
  "play-history": {
    entry: "tests/play-history.test.ts",
    alias: true,
    // ts-md5's CJS build cannot be required from Node, so bundle everything except vue.
    packages: "bundle",
    external: ["vue"],
    plugins: [
      // timeTools reads i18n strings through the locale helper, which would pull in stores.
      stubPlugin(
        "stub-i18n",
        /(?:\/app\/languageData|@\/locale\/global|@\/locale)$/,
        "export const tGlobal = (key) => key; export default (key) => key;",
      ),
    ],
  },
  "lyric-frames": {
    entry: "tests/lyric-frames.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-store",
        /^@\/store$/,
        `export const musicStore = () => globalThis.__clockTest.music;
         export const settingStore = () => ({ lyricTimeOffset: 0 });`,
      ),
      stubPlugin(
        "stub-sound-manager",
        /^@\/utils\/AudioContext\/sound\/SoundManager$/,
        "export const activeSound = { get value() { return globalThis.__clockTest.sound; } };",
      ),
      stubPlugin(
        "stub-amll",
        /^@applemusic-like-lyrics\/core$/,
        "export const LayoutReason = {};",
      ),
    ],
  },
  "lyric-line-break": {
    entry: "tests/lyric-line-break.test.ts",
    alias: true,
  },
  "lyric-loading": {
    entry: "tests/lyric-loading.test.ts",
    alias: true,
    // The TTML parser is a dependency of `packages/lyrics`, out of reach from the bundle's folder.
    packages: "bundle",
    external: ["vue"],
    plugins: [
      stubPlugin(
        "stub-store",
        /^@\/store(?:\/settingData)?$/,
        `export const musicStore = () => globalThis.__music;
         export const settingStore = () => globalThis.__setting;
         export default () => globalThis.__setting;`,
      ),
      stubPlugin(
        "stub-ncm-request",
        /^@\/utils\/ncm\/request$/,
        "export default (config) => globalThis.__lyricRequest(config);",
      ),
      stubPlugin(
        "stub-local-library",
        /^@\/utils\/library\/localLibrary$/,
        "export const localLyricFor = async () => null;",
      ),
      stubPlugin(
        "stub-ttml-cache",
        /\/ttmlCache$/,
        "export const getCachedTTML = async () => null; export const setCachedTTML = async () => {};",
      ),
    ],
  },
  "lyric-romanization": {
    entry: "tests/lyric-romanization.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-i18n",
        /(?:\/app\/languageData|@\/locale\/global|@\/locale)$/,
        "export const tGlobal = (key) => key; export default (key) => key;",
      ),
      stubPlugin(
        "stub-store",
        /^@\/store$/,
        "export const musicStore = () => ({ songLyric: {} });",
      ),
    ],
  },
  "lyric-timeline": {
    entry: "tests/lyric-timeline.test.ts",
    alias: true,
  },
  "multi-touch": {
    entry: "tests/multi-touch.test.ts",
    alias: true,
  },
  poses: {
    entry: "tests/poses.test.ts",
    alias: true,
  },
  "image-fallback": {
    entry: "tests/image-fallback.test.ts",
    alias: true,
  },
  "page-window-layout": {
    entry: "tests/page-window-layout.test.ts",
    alias: true,
  },
  "player-queue": {
    entry: "tests/player-queue.test.ts",
    alias: true,
    plugins: [
      stubPlugin(
        "stub-local-library",
        /^@\/utils\/library\/localLibrary$/,
        `export const localTracksBySongIds = (ids) => globalThis.__localTracks(ids);
         export const localTrackToSongData = ({ songId, title, key }) =>
           ({ id: songId, name: title, local: { uri: key } });`,
      ),
    ],
  },
  "platform-split": {
    entry: "tests/platform-split.test.ts",
  },
  layering: {
    entry: "tests/layering.test.ts",
  },
  "outro-types": {
    entry: "tests/outro-types.test.ts",
  },
  "wasm-analysis": {
    entry: "tests/wasm-analysis.test.mjs",
    direct: true,
    requiredArtifact: "src-tauri/crates/audio-backend/pkg/gmplayer_audio_backend_bg.wasm",
  },
};

const requested = process.argv.slice(2);
const names = requested.length > 0 ? requested : Object.keys(SUITES);

for (const name of names) {
  if (!(name in SUITES)) {
    console.error(`Unknown test suite "${name}". Available: ${Object.keys(SUITES).join(", ")}`);
    process.exit(1);
  }
}

await mkdir(CACHE_DIR, { recursive: true });

const targets = [];
await Promise.all(
  names.map(async (name) => {
    const suite = SUITES[name];
    if (suite.direct) {
      if (
        requested.length === 0 &&
        suite.requiredArtifact &&
        !existsSync(resolve(ROOT, suite.requiredArtifact))
      ) {
        console.warn(`[test] skipping ${name} (missing ${suite.requiredArtifact})`);
        return;
      }
      targets.push(resolve(ROOT, suite.entry));
      return;
    }

    const outfile = resolve(CACHE_DIR, `${name}.test.cjs`);
    await build({
      entryPoints: [resolve(ROOT, suite.entry)],
      outfile,
      bundle: true,
      platform: "node",
      format: "cjs",
      packages: suite.packages ?? "external",
      ...(suite.external ? { external: suite.external } : {}),
      alias: { ...PACKAGES, ...(suite.alias ? { "@": SRC_DIR } : {}) },
      ...(suite.plugins ? { plugins: suite.plugins } : {}),
      logLevel: "warning",
    });
    targets.push(outfile);
  }),
);

if (targets.length === 0) {
  console.error("No test targets selected.");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...targets], { stdio: "inherit" });
process.exitCode = result.status ?? 1;
