import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { ANDROID_CHANGELOG } from './src/data/android-changelog';
import { WEB_CHANGELOG } from './src/data/web-changelog';

const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://api:3000';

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
 * Serves live Web & Android changelogs at /changelog.json in dev (bypassing stale
 * in-memory HMR bundles) and emits dist/changelog.json during production builds.
 */
function serveChangelogJson(): Plugin {
  return {
    name: 'serve-changelog-json',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqPath = req.url?.split('?')[0];
        if (req.method !== 'GET' || reqPath !== '/changelog.json') {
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
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(
              JSON.stringify({
                web: webMod.WEB_CHANGELOG ?? [],
                android: androidMod.ANDROID_CHANGELOG ?? [],
              })
            );
          } catch (err) {
            next(err);
          }
        })();
      });
    },
    generateBundle() {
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

/**
 * Emits dist/precache-manifest.json listing all built /assets/*.js and /assets/*.css
 * chunks so the Service Worker can precache lazy-loaded routes for offline navigation.
 */
function emitPrecacheManifest(): Plugin {
  return {
    name: 'emit-precache-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        .filter(
          (file) =>
            file.startsWith('assets/') &&
            (file.endsWith('.js') || file.endsWith('.css') || file.endsWith('.woff2'))
        )
        .map((file) => `/${file}`)
        .sort();
      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: JSON.stringify(assets),
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    suppressHmrDisconnectReload(),
    serveChangelogJson(),
    emitPrecacheManifest(),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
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
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
              priority: 20,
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
