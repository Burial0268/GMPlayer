// A package knows nothing of the app, and modules do not import each other in a circle.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, posix } from "node:path";
import test from "node:test";

const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => `${dir}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /(?<!\.d)\.(ts|vue)$/.test(path) && !path.includes("/node_modules/"));

/** What a file imports when it is loaded: no types, no `import()`. */
const imports = (path: string) =>
  [
    ...readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/^(?:import|export)\s+(?!type\b)(?:([\w*{}\s,$]+?)\s+from\s+)?"([^"]+)"/gm),
  ]
    .filter(([, names]) => {
      const list = names?.match(/^\{([^}]*)\}$/)?.[1].split(",");
      return !list?.every((name) => !name.trim() || name.trim().startsWith("type "));
    })
    .map(([, , from]) => from);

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

test("no module of the app imports itself by way of others", () => {
  const files = new Set(sources("src"));
  const resolve = (from: string, to: string) => {
    if (!/^(@\/|\.)/.test(to)) return undefined;
    const base = to.startsWith("@/") ? `src/${to.slice(2)}` : posix.join(dirname(from), to);
    return ["", ".ts", ".vue", "/index.ts", "/index.vue"]
      .map((e) => base + e)
      .find((p) => files.has(p));
  };
  const graph = new Map(
    [...files].map((path) => [
      path,
      imports(path)
        .map((to) => resolve(path, to))
        .filter(Boolean),
    ]),
  );
  const done = new Set<string>();
  const cycles: string[] = [];
  const visit = (path: string, trail: string[]) => {
    if (trail.includes(path)) cycles.push([...trail.slice(trail.indexOf(path)), path].join(" → "));
    if (trail.includes(path) || done.has(path)) return;
    for (const next of graph.get(path)!) visit(next!, [...trail, path]);
    done.add(path);
  };
  for (const path of files) visit(path, []);
  assert.deepEqual(cycles, []);
});
