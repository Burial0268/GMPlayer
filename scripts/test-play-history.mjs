import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const directory = resolve(".cache/play-history-tests");
await mkdir(directory, { recursive: true });
const outfile = resolve(directory, "play-history.test.cjs");
await build({
  entryPoints: ["tests/play-history.test.ts"],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  // ts-md5's CJS build cannot be required from Node, so everything but these is bundled.
  external: ["vue", "dayjs", "dayjs/*"],
  alias: { "@": resolve("src") },
  logLevel: "warning",
  plugins: [
    {
      // timeTools reads i18n strings through it, which would load the whole store.
      name: "stub-language-data",
      setup(b) {
        b.onResolve({ filter: /\/app\/languageData$/ }, () => ({
          path: "language-data",
          namespace: "stub",
        }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export default (key) => key;",
          loader: "js",
        }));
      },
    },
  ],
});
const result = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exitCode = result.status ?? 1;
