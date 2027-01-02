import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

// Exercise the production modules with controllable IPC and lifecycle boundaries.
export function sourceModule(path: string, imports: Record<string, unknown>, globals = {}) {
  const module = { exports: {} as any };
  const code = transformSync(readFileSync(path, "utf8"), {
    loader: "ts",
    format: "cjs",
    define: {
      "import.meta.hot": "false",
      "import.meta.env.DEV": "false",
      "import.meta.env.PROD": "false",
      "import.meta.env.TAURI_PLATFORM_VERSION": '""',
      "import.meta.env.VITE_MUSIC_API": '"https://ncm.example.test"',
      "import.meta.env.VITE_UNM_API": '""',
    },
  }).code;
  runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    crypto: globalThis.crypto,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    ...globals,
    require(id: string) {
      return imports[id] ?? {};
    },
  });
  return module.exports;
}

/**
 * As `sourceModule`, for a module split over several files: those `real` matches are loaded as
 * they are, the rest come from `mocks`. Everything goes by its `@/` path.
 */
export function sourceGraph(real: RegExp, mocks: Record<string, unknown>, globals = {}) {
  const loaded = new Map<string, any>();
  return function load(id: string): any {
    if (loaded.has(id)) return loaded.get(id);
    const imports = new Proxy({} as Record<string, unknown>, {
      get(_, spec: string) {
        const path = spec.startsWith(".") ? posix.join(posix.dirname(id), spec) : spec;
        return real.test(path) ? load(path) : mocks[path];
      },
    });
    const module = sourceModule(`src/${id.slice(2)}.ts`, imports, globals);
    loaded.set(id, module);
    return module;
  };
}
