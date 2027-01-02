import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { bundleAnalyzerPlugin } from 'rolldown/experimental';
import { minify } from 'rolldown/utils';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, type Plugin, type PluginOption } from 'vite';

const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://api:3000';
const configDir = fileURLToPath(new URL('.', import.meta.url));
const analyzeBundle = process.env.ANALYZE === '1' || process.env.ANALYZE === 'true';
const analyzeOutDir = fileURLToPath(new URL('./.bundle-stats', import.meta.url));
const ROLLDOWN_ANALYZE_FILES = [
  { tempName: '.analyze-report.md', targetName: 'report.md' },
  { tempName: '.analyze-data.json', targetName: 'stats.json' },
] as const;

/**
 * Prevents mobile browsers / WebViews from triggering a full page reload when the OS
 * suspends Vite's background HMR WebSocket while the app is minimized.
 */
function suppressHmrDisconnectReload(): Plugin {
  const disconnectReloadPattern =
    /(if\s*\(\s*payload\.event\s*===\s*["']vite:ws:disconnect["']\s*\)\s*\{[\s\S]*?await\s+waitForSuccessfulPing\([^)]*\);\s*)location\.reload\(\);/;

  return {
    name: 'suppress-hmr-disconnect-reload',
    apply: 'serve',
    transform(code, id) {
      if (!id.includes('vite/dist/client/client.mjs') && !id.includes('/@vite/client')) {
        return null;
      }
      const patched = code.replace(
        disconnectReloadPattern,
        "$1console.debug('[vite] server connection restored (reload suppressed).');"
      );
      if (patched === code) return null;
      return { code: patched, map: null };
    },
  };
}

/**
 * Serves live Web & Android changelogs at /changelog.json and /api/changelog in dev
 * (bypassing stale in-memory HMR bundles) and emits dist/changelog.json during production builds.
 */
function serveChangelogJson(): Plugin {
  return {
    name: 'serve-changelog-json',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqUrl = req.url ?? '';
        const reqPath = reqUrl.split('?')[0];
        if (
          req.method !== 'GET' ||
          (reqPath !== '/changelog.json' && reqPath !== '/api/changelog')
        ) {
          next();
          return;
        }
        void (async () => {
          try {
            const urls = ['/src/data/web-changelog.ts', '/src/data/android-changelog.ts'];
            for (const url of urls) {
              const mod = await server.moduleGraph.getModuleByUrl(url);
              if (mod) {
                server.moduleGraph.invalidateModule(mod);
              }
            }
            const [webMod, androidMod] = await Promise.all([
              server.ssrLoadModule('/src/data/web-changelog.ts'),
              server.ssrLoadModule('/src/data/android-changelog.ts'),
            ]);
            const webEntries = Array.isArray(webMod.WEB_CHANGELOG) ? webMod.WEB_CHANGELOG : [];
            const androidEntries = Array.isArray(androidMod.ANDROID_CHANGELOG)
              ? androidMod.ANDROID_CHANGELOG
              : [];

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');

            if (reqPath === '/changelog.json') {
              res.end(
                JSON.stringify({
                  web: webEntries,
                  android: androidEntries,
                })
              );
              return;
            }

            const parsedUrl = new URL(reqUrl, 'http://localhost');
            const rawPlatform = parsedUrl.searchParams.get('platform');
            const platform = rawPlatform === 'android' ? 'android' : 'web';
            const rawPage = Number.parseInt(parsedUrl.searchParams.get('page') ?? '1', 10);
            const rawLimit = Number.parseInt(parsedUrl.searchParams.get('limit') ?? '20', 10);
            const rawQuery = (parsedUrl.searchParams.get('q') ?? '').trim().slice(0, 200);
            const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 20;
            const requestedPage = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

            const allEntries = platform === 'android' ? androidEntries : webEntries;
            const entries = rawQuery
              ? allEntries.filter(
                  (entry: { version: string; date: string; title: string; changes: string[] }) => {
                    const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
                    const dateMatch = entry.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                    const shortMonths = [
                      'jan',
                      'feb',
                      'mar',
                      'apr',
                      'may',
                      'jun',
                      'jul',
                      'aug',
                      'sep',
                      'oct',
                      'nov',
                      'dec',
                    ];
                    const longMonths = [
                      'january',
                      'february',
                      'march',
                      'april',
                      'may',
                      'june',
                      'july',
                      'august',
                      'september',
                      'october',
                      'november',
                      'december',
                    ];
                    const searchableDate =
                      dateMatch?.[1] && dateMatch[2] && dateMatch[3]
                        ? `${entry.date} ${shortMonths[Number(dateMatch[2]) - 1] ?? ''} ${Number(dateMatch[3])}, ${dateMatch[1]} ${longMonths[Number(dateMatch[2]) - 1] ?? ''} ${Number(dateMatch[3])}, ${dateMatch[1]}`
                        : entry.date;
                    const haystack = [
                      `v${entry.version}`,
                      searchableDate,
                      entry.title,
                      ...entry.changes,
                    ]
                      .join(' ')
                      .toLowerCase();
                    return tokens.every((token) => haystack.includes(token));
                  }
                )
              : allEntries;
            const total = entries.length;
            const totalPages = Math.max(1, Math.ceil(total / limit));
            const page = Math.min(requestedPage, totalPages);
            const startIndex = (page - 1) * limit;

            res.end(
              JSON.stringify({
                platform,
                items: entries.slice(startIndex, startIndex + limit),
                page,
                limit,
                total,
                totalPages,
                latestWebVersion: webEntries[0]?.version ?? null,
                latestAndroidVersion: androidEntries[0]?.version ?? null,
              })
            );
          } catch (err) {
            next(err);
          }
        })();
      });
    },
    async generateBundle() {
      // Load via runtime file URLs so Vite's config watcher does not track changelog/version
      // source files as config dependencies and restart the dev server on every version bump.
      const webChangelogUrl = pathToFileURL(resolve(configDir, 'src/data/web-changelog.ts')).href;
      const androidChangelogUrl = pathToFileURL(
        resolve(configDir, 'src/data/android-changelog.ts')
      ).href;
      const [{ WEB_CHANGELOG }, { ANDROID_CHANGELOG }] = (await Promise.all([
        import(/* @vite-ignore */ webChangelogUrl),
        import(/* @vite-ignore */ androidChangelogUrl),
      ])) as [{ WEB_CHANGELOG: unknown[] }, { ANDROID_CHANGELOG: unknown[] }];
      this.emitFile({
        type: 'asset',
        fileName: 'changelog.json',
        source: JSON.stringify({
          web: WEB_CHANGELOG,
          android: ANDROID_CHANGELOG,
        }),
      });
    },
  };
}

const PRECACHE_CORE_ROUTE_PATTERNS = [
  /^assets\/AuthenticatedAppShell-/,
  /^assets\/HomePage-/,
  /^assets\/LibraryPage-/,
  /^assets\/BookDetailPage-/,
  /^assets\/EbookReaderPage-/,
  /^assets\/view-/,
  /^assets\/epub-/,
  /^assets\/paginator-/,
  /^assets\/fixed-layout-/,
  /^assets\/zip-/,
  /^assets\/DownloadsPage-/,
  /^assets\/MobileNowPlayingSheet-/,
  /^assets\/cross-user-cache-cleanup-/,
  /^assets\/ChaptersModal-/,
  /^assets\/BookmarksModal-/,
  /^assets\/PlaybackHistoryModal-/,
  /^assets\/PlayerSettingsModal-/,
  /^assets\/FileInfoModal-/,
  /^assets\/BatchJobToast-/,
  /^assets\/SignOutConfirmModal-/,
  /^assets\/ReloadDiagnosticToast-/,
  /^assets\/web-downloads-/,
];

/**
 * Injects `<link rel="preload" as="font">` for the primary Latin Inter variable font in
 * production builds so the browser discovers it immediately instead of chaining behind CSS.
 */
function preloadInterFont(): Plugin {
  return {
    name: 'preload-inter-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return [];
        const latinFont = Object.keys(bundle).find((fileName) =>
          /^assets\/inter-latin-wght-normal-.*\.woff2$/.test(fileName)
        );
        if (!latinFont) return [];
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `/${latinFont}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head',
          },
        ];
      },
    },
  };
}

const PRECACHE_ALLOWED_FONT_PATTERNS = [/inter-latin(-ext)?-wght-normal-.*\.woff2$/];

/**
 * Emits dist/precache-manifest.json listing only entry assets, core offline playback &
 * navigation chunks (plus their transitive Rollup imports/CSS), and Latin Inter fonts.
 */
function emitPrecacheManifest(): Plugin {
  let manifestRevision = 'v1';
  let resolvedOutDir = 'dist';

  return {
    name: 'emit-precache-manifest',
    apply: 'build',
    configResolved(config) {
      resolvedOutDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      const included = new Set<string>();
      const visitedChunks = new Set<string>();

      const includeChunkGraph = (fileName: string) => {
        if (visitedChunks.has(fileName)) return;
        visitedChunks.add(fileName);
        const item = bundle[fileName];
        if (!item) return;
        if (fileName.startsWith('assets/')) {
          included.add(fileName);
        }
        if (item.type === 'chunk') {
          for (const imported of item.imports) {
            includeChunkGraph(imported);
          }
          const importedCss = (item as { viteMetadata?: { importedCss?: Set<string> } })
            .viteMetadata?.importedCss;
          if (importedCss) {
            for (const cssFile of importedCss) {
              if (cssFile.startsWith('assets/')) included.add(cssFile);
            }
          }
        }
      };

      for (const [fileName, item] of Object.entries(bundle)) {
        if (!fileName.startsWith('assets/')) continue;
        if (item.type === 'chunk') {
          if (
            item.isEntry ||
            PRECACHE_CORE_ROUTE_PATTERNS.some((pattern) => pattern.test(fileName))
          ) {
            includeChunkGraph(fileName);
          }
        } else if (
          fileName.endsWith('.css') ||
          PRECACHE_ALLOWED_FONT_PATTERNS.some((pattern) => pattern.test(fileName))
        ) {
          included.add(fileName);
        }
      }

      const assets = Array.from(included)
        .map((file) => `/${file}`)
        .sort();
      const manifestSource = JSON.stringify(assets);
      manifestRevision = createHash('sha256').update(manifestSource).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: manifestSource,
      });
    },
    async closeBundle() {
      // Minify dist/theme-init.js while keeping it an external same-origin script so strict
      // `script-src 'self'` CSP remains intact without `'unsafe-inline'`.
      const themeInitDistPath = resolve(resolvedOutDir, 'theme-init.js');
      if (existsSync(themeInitDistPath)) {
        try {
          const raw = readFileSync(themeInitDistPath, 'utf8');
          const result = await minify('theme-init.js', raw);
          if (result.errors.length === 0 && result.code && result.code.length < raw.length) {
            writeFileSync(themeInitDistPath, result.code, 'utf8');
          }
        } catch {
          // Keep original unminified theme-init.js if minification fails
        }
      }

      // Stamp dist/sw.js with the manifest SHA-256 revision so every frontend release produces
      // a byte-distinct sw.js, triggering browser SW install, fresh offline precaching, and
      // activation cleanup of previous app-shell caches.
      const swDistPath = resolve(resolvedOutDir, 'sw.js');
      if (existsSync(swDistPath)) {
        const raw = readFileSync(swDistPath, 'utf8');
        const stamped = raw.replaceAll('__APP_SHELL_REVISION__', manifestRevision);
        if (stamped !== raw) {
          writeFileSync(swDistPath, stamped, 'utf8');
        }
      }
    },
  };
}

/**
 * Ensures the gitignored `.bundle-stats/` directory exists before analysis plugins write
 * and relocates Rolldown's emitted report files out of `dist/` so production artifacts stay clean.
 */
function relocateBundleAnalysis(): Plugin {
  let resolvedOutDir = 'dist';

  return {
    name: 'relocate-bundle-analysis',
    apply: 'build',
    configResolved(config) {
      resolvedOutDir = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      mkdirSync(analyzeOutDir, { recursive: true });
    },
    closeBundle() {
      mkdirSync(analyzeOutDir, { recursive: true });
      for (const { tempName, targetName } of ROLLDOWN_ANALYZE_FILES) {
        const srcPath = resolve(resolvedOutDir, tempName);
        if (existsSync(srcPath)) {
          renameSync(srcPath, resolve(analyzeOutDir, targetName));
        }
      }
    },
  };
}

/**
 * Removes `allow-scripts` from `foliate-js` chapter iframes because combining
 * `allow-same-origin` with `allow-scripts` defeats iframe sandboxing on same-origin `blob:` URLs.
 * The parent reader manipulates `iframe.contentDocument` directly without needing scripts inside chapters.
 */
function hardenFoliateSandbox(): Plugin {
  return {
    name: 'harden-foliate-sandbox',
    transform(code, id) {
      const normalized = id.replace(/\\/g, '/');
      if (
        !normalized.includes('node_modules/foliate-js/paginator.js') &&
        !normalized.includes('node_modules/foliate-js/fixed-layout.js')
      ) {
        return null;
      }
      const updated = code.replaceAll("'allow-same-origin allow-scripts'", "'allow-same-origin'");
      const updatedDouble = updated.replaceAll(
        '"allow-same-origin allow-scripts"',
        '"allow-same-origin"'
      );
      if (updatedDouble === code) return null;
      return { code: updatedDouble, map: null };
    },
  };
}

export default defineConfig({
  optimizeDeps: {
    exclude: ['foliate-js'],
  },
  plugins: [
    react(),
    tailwindcss(),
    hardenFoliateSandbox(),
    suppressHmrDisconnectReload(),
    serveChangelogJson(),
    preloadInterFont(),
    emitPrecacheManifest(),
    ...(analyzeBundle
      ? ([
          relocateBundleAnalysis(),
          visualizer({
            filename: resolve(analyzeOutDir, 'treemap.html'),
            title: 'Audiobook Server Web Bundle',
            template: 'treemap',
            gzipSize: true,
            brotliSize: true,
            open: false,
          }),
        ] as PluginOption[])
      : []),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/AuthenticatedAppShell.tsx',
        './src/pages/HomePage.tsx',
        './src/index.css',
      ],
    },
    watch: {
      ignored: ['**/.bundle-stats/**'],
    },
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/abs': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/health': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rolldownOptions: {
      ...(analyzeBundle
        ? {
            plugins: [
              bundleAnalyzerPlugin({
                format: 'md',
                fileName: ROLLDOWN_ANALYZE_FILES[0].tempName,
              }),
              bundleAnalyzerPlugin({
                format: 'json',
                fileName: ROLLDOWN_ANALYZE_FILES[1].tempName,
              }),
            ],
          }
        : {}),
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|zustand)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-query',
              test: /[\\/]node_modules[\\/]@tanstack[\\/](react-query|query-core)[\\/]/,
              priority: 18,
            },
            {
              name: 'vendor-base-ui',
              test: /[\\/]node_modules[\\/]@base-ui[\\/]/,
              priority: 17,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 15,
            },
            {
              name: 'initial',
              tags: ['$initial'],
            },
          ],
        },
      },
    },
  },
});
