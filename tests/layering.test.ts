// A package knows nothing of the app.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, posix } from "node:path";
import test from "node:test";

const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => `${dir}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /(?<!\.d)\.(ts|vue)$/.test(path) && !path.includes("/node_modules/"));

test("a package imports nothing of the app", () => {
  const strays = sources("packages").filter((path) =>
    [...readFileSync(path, "utf8").matchAll(/from "([^"]+)"/g)].some(([, from]) => {
      const home = path.split("/").slice(0, 3).join("/");
      return from.startsWith(".")
        ? !posix.join(dirname(path), from).startsWith(`${home}/`)
        : from.startsWith("@/");
    }),
  );
  assert.deepEqual(strays, []);
});
