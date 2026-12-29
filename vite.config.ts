import { fileURLToPath, URL } from "node:url";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { defineConfig, loadEnv, type Plugin, type Rolldown, ViteDevServer } from "vite";
import { NaiveUiResolver } from "unplugin-vue-components/resolvers";
import { VitePWA } from "vite-plugin-pwa";
import vue from "@vitejs/plugin-vue";
import { compression } from "vite-plugin-compression2";
import AutoImport from "unplugin-auto-import/vite";
import wasm from "vite-plugin-wasm";
import { VueMcp } from "vite-plugin-vue-mcp";
import vueDevTools from "vite-plugin-vue-devtools";
import Components from "unplugin-vue-components/vite";
import MotionResolver from "motion-v/resolver";

const AUDIO_PROXY_PATH = "/api/audio-proxy";

// 只取应用真正用到的四个字段。直接 import package.json 会把整份依赖版本表
// 打进 main chunk（已验证产物中含完整 devDependencies 列表）。
const pkg = createRequire(import.meta.url)("./package.json");
const APP_INFO = {
  version: pkg.version,
  author: pkg.author,
  home: pkg.home,
  github: pkg.github,
};

function wasmBuildPlugins() {
  return [
    wasm(),
  ];
}

function isBlockedAudioProxyHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "127.0.0.1" ||
    host === "::1"
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  const private172 = /^172\.(1[6-9]|2\d|3[0-1])\./;
  return private172.test(host);
}

function audioProxyPlugin() {
  return {
    name: "gmplayer-audio-proxy",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(AUDIO_PROXY_PATH, async (req, res) => {
        const requestUrl = new URL(req.url || "", "http://localhost");
        const rawTarget = requestUrl.searchParams.get("url");
        if (!rawTarget) {
          res.statusCode = 400;
          res.end("missing url");
          return;
        }

        let target: URL;
        try {
          target = new URL(rawTarget);
        } catch {
          res.statusCode = 400;
          res.end("invalid url");
          return;
        }

        if (
          (target.protocol !== "http:" && target.protocol !== "https:") ||
          isBlockedAudioProxyHost(target.hostname)
        ) {
          res.statusCode = 400;
          res.end("unsupported url");
          return;
        }

        try {
          const headers = new Headers({
            Accept: "audio/*,*/*;q=0.8",
            Referer: `${target.origin}/`,
            "User-Agent":
              req.headers["user-agent"] || "Mozilla/5.0 AppleWebKit/537.36 Chrome Safari",
          });
          const range = req.headers.range;
          if (range) headers.set("Range", range);

          const upstream = await fetch(target, {
            headers,
            method: req.method === "HEAD" ? "HEAD" : "GET",
            redirect: "follow",
          });

          res.statusCode = upstream.status;
          for (const header of [
            "accept-ranges",
            "cache-control",
            "content-length",
            "content-range",
            "content-type",
            "etag",
            "last-modified",
          ]) {
            const value = upstream.headers.get(header);
            if (value) res.setHeader(header, value);
          }
          res.setHeader("x-audio-source-url", upstream.url || target.href);

          if (req.method === "HEAD" || !upstream.body) {
            res.end();
            return;
          }

          Readable.fromWeb(upstream.body as any).pipe(res);
        } catch (err) {
          res.statusCode = 502;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
    },
  };
}

/**
 * Names a chunk after `name`, apart for what the small windows (lyrics, tray, mini player) start
 * with, so they do not load the main window's part. Neither part can need the other in a circle,
 * which rolldown's own `entriesAware` made when it merged small ones: the app then did not start.
 */
const byWindow = (name: string): Rolldown.CodeSplittingNameFunction => {
  let small: Set<string> | undefined;
  return (id, graph) => {
    if (!small) {
      small = new Set([fileURLToPath(new URL("./src/slave-main.ts", import.meta.url))]);
      // A Set also walks what is added to it on the way.
      for (const each of small)
        graph.getModuleInfo(each)?.importedIds.forEach((next) => small!.add(next));
    }
    return small.has(id) ? `${name}-shared` : name;
  };
};

/**
 * Fails the build when a small window can load the main window's entry chunk: that runs `main.ts`
 * there too, and the window shows the whole app. Dev has no chunks, so it never shows this.
 */
function keepWindowsApart(): Plugin {
  return {
    name: "gmplayer-keep-windows-apart",
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((each) => each.type === "chunk");
      const entry = (name: string) => chunks.find((each) => each.isEntry && each.name === name)!;
      const loads = (from: Rolldown.OutputChunk, to: Rolldown.OutputChunk) =>
        [...from.imports, ...from.dynamicImports].includes(to.fileName);
      const main = entry("main");
      const reached = new Set([entry("slave")]);
      for (const from of reached)
        for (const each of chunks) if (each !== main && loads(from, each)) reached.add(each);
      const guilty = [...reached].filter((each) => loads(each, main));
      if (guilty.length)
        this.error(
          `slave.html reaches the main entry through ${guilty.map((each) => each.name).join(", ")}: ` +
            "a chunk group holds modules of both windows, or an `import()` leads into the main one",
        );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  const isTauriDebug = !!process.env.TAURI_DEBUG;
  const isTauri = !!process.env.TAURI_ENV_PLATFORM;

  return {
    plugins: [
      vue(),
      VueMcp(),
      audioProxyPlugin(),
      vueDevTools(),
      ...wasmBuildPlugins(),
      AutoImport({
        imports: [
          "vue",
          {
            "naive-ui": ["useDialog", "useMessage", "useNotification", "useLoadingBar"],
          },
        ],
      }),
      Components({
        dts: true,
        resolvers: [NaiveUiResolver(), MotionResolver()],
      }),
      !isTauri
        ? VitePWA({
            registerType: "autoUpdate",
            workbox: {
              clientsClaim: true,
              skipWaiting: true,
              cleanupOutdatedCaches: true,
              // The segmenter's dictionaries (~6 MB) load at idle; every update re-downloading them
              // as precache would cost more than the first fetch, so they are cached on use.
              globIgnores: ["**/lyric_segmenter_bg-*.wasm"],
              runtimeCaching: [
                {
                  urlPattern: /lyric_segmenter_bg-[^/]*\.wasm$/,
                  handler: "CacheFirst",
                  options: { cacheName: "wasm-cache" },
                },
                {
                  urlPattern: /(.*?)\.(woff2|woff|ttf)/,
                  handler: "CacheFirst",
                  options: { cacheName: "file-cache" },
                },
                {
                  // Match Netease image CDNs (and static image paths without query-string false hits).
                  // StaleWhileRevalidate avoids pinning opaque CDN errors (status 0) for 30 days,
                  // and the smaller cap bounds Chromium's ~7 MB opaque-entry quota padding.
                  // `no-cors` only: a `crossorigin` image answered with a cached opaque copy fails.
                  urlPattern: ({ request, url }) =>
                    request.destination === "image" &&
                    request.mode === "no-cors" &&
                    (/(^|\.)126\.net$/i.test(url.hostname) ||
                      /(^|\.)127\.net$/i.test(url.hostname) ||
                      /(^|\.)music\.163\.com$/i.test(url.hostname)),
                  handler: "StaleWhileRevalidate",
                  options: {
                    cacheName: "image-cache",
                    cacheableResponse: { statuses: [0, 200] },
                    expiration: {
                      maxEntries: 80,
                      maxAgeSeconds: 14 * 24 * 60 * 60,
                      purgeOnQuotaError: true,
                    },
                  },
                },
              ],
            },
            manifest: {
              name: env.VITE_SITE_TITLE,
              short_name: env.VITE_SITE_TITLE,
              description: env.VITE_SITE_DES,
              display: "standalone",
              start_url: "/",
              theme_color: "#fff",
              background_color: "#efefef",
              icons: [
                {
                  src: "/images/logo/favicon.png",
                  sizes: "200x200",
                  type: "image/png",
                },
              ],
            },
          })
        : null,
      keepWindowsApart(),
      compression({
        algorithms: ["gzip", "brotliCompress"],
      }),
    ].filter(Boolean),
    worker: {
      format: "es",
      plugins: wasmBuildPlugins,
    },
    server: {
      strictPort: true,
      port: 25536,
      open: true,
      watch: {
        ignored: ["**/src-tauri/**", "**/.cache/**"],
      },
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "credentialless",
      },
      proxy: {
        "/api/ncm": {
          target: env.VITE_MUSIC_API,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/ncm/, ""),
        },
        "/api/unm": {
          target: env.VITE_UNM_API,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/unm/, ""),
        },
      },
    },
    envPrefix: [
      "VITE_",
      "TAURI_PLATFORM",
      "TAURI_ARCH",
      "TAURI_FAMILY",
      "TAURI_PLATFORM_VERSION",
      "TAURI_PLATFORM_TYPE",
      "TAURI_DEBUG",
    ],
    define: {
      __GMPLAYER_TAURI_BUILD__: JSON.stringify(isTauri),
      __APP_INFO__: JSON.stringify(APP_INFO),
    },
    resolve: {
      alias: {
        ...(isTauri
          ? {
              "@gmplayer/automix/analysis/workerClient": fileURLToPath(
                new URL(
                  "./packages/automix/src/analysis/workerClient.disabled.ts",
                  import.meta.url,
                ),
              ),
            }
          : {}),
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        ...(isTauri
          ? {
              "@player-helper/gmplayer-audio-backend": fileURLToPath(
                new URL(
                  "./src/utils/tauri/audio/stubs/disabledAudioBackendWasm.ts",
                  import.meta.url,
                ),
              ),
              "@player-helper/audio-analysis": fileURLToPath(
                new URL(
                  "./src/utils/tauri/audio/stubs/disabledAudioAnalysisWasm.ts",
                  import.meta.url,
                ),
              ),
            }
          : {}),
      },
    },
    build: {
      target: "esnext",
      // "esnext" also strips -webkit-backdrop-filter, the only blur Safari and WKWebView knew before
      // 18. Chrome is named for -webkit-mask, which its web views needed before 120.
      cssTarget: ["chrome119", "safari17.6"],
      minify: isTauriDebug ? false : "oxc",
      cssMinify: !isTauriDebug,
      sourcemap: isTauriDebug,
      rolldownOptions: {
        // Neither package says so itself, and we use a few functions of each.
        treeshake: {
          moduleSideEffects: [
            {
              test: /node_modules[\\/](@material[\\/]material-color-utilities|pako)[\\/]/,
              sideEffects: false,
            },
          ],
        },
        input: {
          main: fileURLToPath(new URL("./index.html", import.meta.url)),
          slave: fileURLToPath(new URL("./slave.html", import.meta.url)),
        },
        output: {
          // Oxc minifier options: drop console.log in production
          ...(!isTauriDebug && {
            minify: {
              compress: {
                dropConsole: true,
              },
            },
          }),
          codeSplitting: {
            groups: [
              // Vue core framework
              {
                name: "vue-core",
                test: /node_modules[\\/](vue|vue-router|pinia|pinia-plugin-persistedstate|vue-i18n|@vue)[\\/]/,
                priority: 20,
              },
              // PixiJS rendering
              {
                name: "pixi",
                test: /node_modules[\\/]@pixi[\\/]/,
                priority: 15,
              },
              // The lyric parsers run for every song; with the renderer in their chunk, start-up
              // loaded it and Pixi too.
              {
                name: "amll-parsers",
                test: /node_modules[\\/]@applemusic-like-lyrics[\\/](lyric|ttml)[\\/]/,
                priority: 16,
              },
              // AMLL lyrics & background rendering (keep out of generic vendor so slave windows
              // other than MiniPlayer don't preload AMLL + Pixi at boot)
              {
                name: "amll",
                test: /node_modules[\\/]@applemusic-like-lyrics[\\/]/,
                priority: 15,
              },
              // Media / player libs
              {
                name: "media",
                test: /node_modules[\\/]plyr[\\/]/,
                priority: 10,
              },
              // Animation lib (motion-dom / motion-utils / framer-motion 是 motion-v 的运行时依赖，
              // 必须一起归组，否则会散进 vendor)
              {
                name: "motion",
                test: /node_modules[\\/](motion-v|motion-dom|motion-utils|framer-motion)[\\/]/,
                priority: 10,
              },
              // Tauri store 持久化层。只有 Tauri 里才会动态 import，必须自成
              // 一块——落进 vendor 的话会跟着首屏 chunk 一起预加载，Web 端白下。
              // @tauri-apps/api 要用更高优先级先抢走：它同时被首屏代码静态
              // import，跟着 @tauri-store 走的话会把整块拽成 eager chunk。
              {
                name: byWindow("tauri-api"),
                test: /node_modules[\\/]@tauri-apps[\\/]/,
                priority: 16,
              },
              {
                name: "tauri-store",
                test: /node_modules[\\/]@tauri-store[\\/]/,
                priority: 15,
              },
              // Other packages a window starts with. What only a page needs stays with that page: a
              // group for it (Naive's data and form parts had one each) loads whole for any part of
              // it, and the start had both.
              {
                name: byWindow("vendor"),
                test: /node_modules[\\/]/,
                priority: 0,
                tags: ["$initial"],
              },
            ],
          },
        },
      },
    },
    preview: {
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "credentialless",
      },
      proxy: {
        "/api/ncm": {
          target: env.VITE_MUSIC_API,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/ncm/, ""),
        },
        "/api/unm": {
          target: env.VITE_UNM_API,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api\/unm/, ""),
        },
      },
    },
  };
});
