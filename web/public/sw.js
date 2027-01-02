const APP_SHELL_REVISION = '__APP_SHELL_REVISION__';
const APP_SHELL_CACHE_PREFIX = 'audiobook-app-shell-';
const APP_SHELL_CACHE = `${APP_SHELL_CACHE_PREFIX}${APP_SHELL_REVISION}`;
const OFFLINE_AUDIO_CACHE = 'audiobook-offline-audio-v1';
const OFFLINE_EBOOK_CACHE = 'audiobook-offline-ebooks-v1';
const COVER_THUMB_CACHE = 'audiobook-cover-thumbs-v1';
const MAX_COVER_THUMB_ENTRIES = 500;
const COVER_THUMB_PATH_RE = /^\/api\/books\/[^/]+\/cover$/;
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
];

function isSafeCacheableAssetResponse(pathname, response) {
  if (!response || !response.ok || response.redirected) return false;
  if (response.type && response.type !== 'basic' && response.type !== 'default') return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) return false;
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) {
    return ct.includes('javascript');
  }
  if (pathname.endsWith('.css')) {
    return ct.includes('text/css');
  }
  if (pathname.endsWith('.woff2') || pathname.endsWith('.woff')) {
    return ct.includes('font/') || ct.includes('octet-stream') || ct === '';
  }
  if (pathname.endsWith('.webmanifest')) {
    return ct.includes('manifest') || ct.includes('json');
  }
  if (
    pathname.endsWith('.svg') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.webp') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.jpeg')
  ) {
    return ct.startsWith('image/');
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_SHELL_CACHE)
      .then(async (cache) => {
        await Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            const res = await fetch(url, { cache: 'no-cache' });
            if (url === '/' || url === '/index.html') {
              const ct = (res.headers.get('content-type') || '').toLowerCase();
              if (res.ok && !res.redirected && ct.includes('text/html')) {
                await cache.put(url, res);
              }
            } else if (isSafeCacheableAssetResponse(url, res)) {
              await cache.put(url, res);
            }
          })
        );
        try {
          const res = await fetch('/precache-manifest.json', { cache: 'no-store' });
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && !res.redirected && ct.includes('json')) {
            const assets = await res.json();
            if (Array.isArray(assets) && assets.length > 0) {
              const validAssets = assets.filter(
                (p) => typeof p === 'string' && p.startsWith('/assets/')
              );
              // Precache into the new versioned cache in small batches without mutating
              // any previous app-shell cache still used by open tabs.
              const PRECACHE_CONCURRENCY = 6;
              for (let i = 0; i < validAssets.length; i += PRECACHE_CONCURRENCY) {
                const batch = validAssets.slice(i, i + PRECACHE_CONCURRENCY);
                await Promise.allSettled(
                  batch.map(async (p) => {
                    const assetRes = await fetch(p);
                    if (isSafeCacheableAssetResponse(p, assetRes)) {
                      await cache.put(p, assetRes);
                    }
                  })
                );
              }
              // Prune stale /assets/* entries if this revision's cache already existed
              // (e.g. dev mode or same-revision reinstall); older versioned caches are
              // removed during activate so open tabs are never broken mid-navigation.
              const validAssetSet = new Set(validAssets);
              const existingKeys = await cache.keys();
              await Promise.allSettled(
                existingKeys
                  .filter((req) => {
                    const p = new URL(req.url).pathname;
                    return p.startsWith('/assets/') && !validAssetSet.has(p);
                  })
                  .map((req) => cache.delete(req))
              );
            }
          }
        } catch {
          // Best-effort precaching of lazy chunks
        }
      })
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k !== APP_SHELL_CACHE &&
                k !== OFFLINE_AUDIO_CACHE &&
                k !== OFFLINE_EBOOK_CACHE &&
                k !== COVER_THUMB_CACHE
            )
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Versioned cover thumbnails are immutable: serve Cache-First with bounded pruning
  const coverSizeParam = url.searchParams.get('size');
  if (
    COVER_THUMB_PATH_RE.test(url.pathname) &&
    (coverSizeParam === 'thumb' || coverSizeParam === 'small') &&
    Boolean(url.searchParams.get('v'))
  ) {
    event.respondWith(
      caches.open(COVER_THUMB_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (response.ok && !response.redirected && ct.startsWith('image/')) {
            const clone = response.clone();
            void cache.put(request, clone).then(async () => {
              const keys = await cache.keys();
              if (keys.length > MAX_COVER_THUMB_ENTRIES) {
                const excess = keys.slice(0, keys.length - MAX_COVER_THUMB_ENTRIES);
                await Promise.allSettled(excess.map((k) => cache.delete(k)));
              }
            });
          }
          return response;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // Never intercept other API calls, ABS routes, or health checks
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/abs/') ||
    url.pathname === '/abs' ||
    url.pathname === '/health' ||
    url.pathname.startsWith('/__offline_audio__/')
  ) {
    return;
  }

  // SPA navigation requests: network-first with lie-fi timeout and cached index.html fallback on offline OR proxy 5xx
  if (request.mode === 'navigate') {
    const NAVIGATE_TIMEOUT_MS = 4000;
    event.respondWith(
      (async () => {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller
          ? setTimeout(() => controller.abort(), NAVIGATE_TIMEOUT_MS)
          : null;
        try {
          const response = await fetch(
            request,
            controller ? { signal: controller.signal } : undefined
          );
          if (timer !== null) clearTimeout(timer);
          if (response.status >= 500) {
            const cache = await caches.open(APP_SHELL_CACHE);
            const fallback = (await cache.match('/index.html')) || (await cache.match('/'));
            if (fallback) return fallback;
            return response;
          }
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (response.ok && !response.redirected && contentType.includes('text/html')) {
            const clone = response.clone();
            event.waitUntil(
              caches.open(APP_SHELL_CACHE).then((cache) => cache.put('/index.html', clone))
            );
          }
          return response;
        } catch {
          if (timer !== null) clearTimeout(timer);
          const cache = await caches.open(APP_SHELL_CACHE);
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            new Response('Offline', { status: 503, statusText: 'Offline' })
          );
        }
      })()
    );
    return;
  }

  // Immutable hashed Vite assets: cache-first (with strict MIME & non-redirect guard)
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(APP_SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (isSafeCacheableAssetResponse(url.pathname, response)) {
            void cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // Web app manifest: network-first with cache fallback so PWA rename/icon updates aren't served stale
  if (url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      caches.open(APP_SHELL_CACHE).then(async (cache) => {
        try {
          const response = await fetch(request);
          if (isSafeCacheableAssetResponse(url.pathname, response)) {
            void cache.put(request, response.clone());
          }
          return response;
        } catch {
          return (
            (await cache.match(request)) ||
            new Response('', { status: 503, statusText: 'Offline' })
          );
        }
      })
    );
    return;
  }

  // Other static files (theme bootstrap, icons): stale-while-revalidate
  if (
    url.pathname === '/theme-init.js' ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico')
  ) {
    event.respondWith(
      caches.open(APP_SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (isSafeCacheableAssetResponse(url.pathname, response)) {
              void cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
        return cached || networkPromise;
      })
    );
  }
});

// Background Sync (PWA SyncManager) for queued offline progress, sessions, and bookmarks
const OFFLINE_DB_NAME = 'audiobook_offline_v1';
const OFFLINE_DB_VERSION = 7;
const OFFLINE_BG_SYNC_TAG = 'audiobook-offline-sync';
const PERMANENT_SYNC_STATUSES = new Set([400, 404, 410, 422]);

function openOfflineDbInSw() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event?.oldVersion ?? 0;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains('trackBlobs')) {
        const store = db.createObjectStore('trackBlobs', { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('pendingProgress')) {
        db.createObjectStore('pendingProgress', { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains('pendingSessions')) {
        db.createObjectStore('pendingSessions', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('pendingBookmarks')) {
        db.createObjectStore('pendingBookmarks', { keyPath: 'id' });
      }
      if (oldVersion < 6) {
        if (db.objectStoreNames.contains('ebooks')) {
          db.deleteObjectStore('ebooks');
        }
        if (db.objectStoreNames.contains('pendingReadingProgress')) {
          db.deleteObjectStore('pendingReadingProgress');
        }
        if (db.objectStoreNames.contains('ebookAlignments')) {
          db.deleteObjectStore('ebookAlignments');
        }
      }
      if (!db.objectStoreNames.contains('ebooks')) {
        const store = db.createObjectStore('ebooks', { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('pendingReadingProgress')) {
        const store = db.createObjectStore('pendingReadingProgress', { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('ebookAlignments')) {
        db.createObjectStore('ebookAlignments', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('pendingPreferences')) {
        db.createObjectStore('pendingPreferences', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('pendingNotes')) {
        db.createObjectStore('pendingNotes', { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline DB'));
  });
}

function isUpdatedAtOlderOrEqual(currentUpdatedAt, expectedUpdatedAt) {
  const currentMs = Date.parse(String(currentUpdatedAt || ''));
  const expectedMs = Date.parse(String(expectedUpdatedAt || ''));
  if (Number.isFinite(currentMs) && Number.isFinite(expectedMs)) {
    return currentMs <= expectedMs;
  }
  return String(currentUpdatedAt || '') <= String(expectedUpdatedAt || '');
}

function buildProgressSyncBody(entry, trackIdOverride) {
  const effectiveTrackId = trackIdOverride !== undefined ? trackIdOverride : entry.trackId;
  const effectivePositionSec =
    trackIdOverride === null &&
    typeof entry.overallPositionSec === 'number' &&
    Number.isFinite(entry.overallPositionSec)
      ? entry.overallPositionSec
      : entry.positionSec;
  return JSON.stringify({
    trackId: effectiveTrackId,
    ...(entry.preferredVersionId !== undefined
      ? { preferredVersionId: entry.preferredVersionId }
      : {}),
    positionSec: effectivePositionSec,
    ...(entry.overallPositionSec !== undefined
      ? { overallPositionSec: entry.overallPositionSec }
      : {}),
    isFinished: entry.isFinished,
    ...(entry.creditDuration !== undefined ? { creditDuration: entry.creditDuration } : {}),
    ...(entry.playbackRate !== undefined ? { playbackRate: entry.playbackRate } : {}),
    ...(entry.volumeBoostDb !== undefined ? { volumeBoostDb: entry.volumeBoostDb } : {}),
    ...(entry.autoNormalizeEnabled !== undefined
      ? { autoNormalizeEnabled: entry.autoNormalizeEnabled }
      : {}),
    ...(entry.drcEnabled !== undefined ? { drcEnabled: entry.drcEnabled } : {}),
    ...(entry.eqPreset !== undefined ? { eqPreset: entry.eqPreset } : {}),
    ...(entry.eqBands !== undefined ? { eqBands: entry.eqBands } : {}),
    updatedAt: entry.updatedAt,
  });
}

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function swFetchWithAuthRefresh(url, init, expectedUserId) {
  const mergedHeaders = new Headers(init && init.headers ? init.headers : undefined);
  if (expectedUserId) {
    mergedHeaders.set('X-Sync-Expected-User-Id', expectedUserId);
  }
  const reqInit = { ...init, headers: mergedHeaders, credentials: 'include' };
  let res = await fetch(url, reqInit);
  if (res.status === 401) {
    const refreshRes = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setCookies: true }),
    });
    if (refreshRes.ok) {
      res = await fetch(url, reqInit);
    }
  }
  return res;
}

const OFFLINE_SYNC_LOCK_NAME = 'audiobook-offline-sync';

async function flushOfflineQueueInSw() {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    // Wait for the lock instead of returning early with ifAvailable:true so the browser
    // does not mark the Background Sync tag completed if an open tab's flush fails or aborts.
    return navigator.locks.request(OFFLINE_SYNC_LOCK_NAME, async () => {
      return flushOfflineQueueInSwUnlocked();
    });
  }
  return flushOfflineQueueInSwUnlocked();
}

async function flushOfflineQueueInSwUnlocked() {
  const db = await openOfflineDbInSw();
  let hadTransientFailure = false;

  const getAllFrom = async (storeName) => {
    if (!db.objectStoreNames.contains(storeName)) return [];
    const tx = db.transaction(storeName, 'readonly');
    return (await idbReq(tx.objectStore(storeName).getAll())) || [];
  };

  const getMetaValue = async (key) => {
    if (!db.objectStoreNames.contains('meta')) return null;
    const tx = db.transaction('meta', 'readonly');
    const rec = await idbReq(tx.objectStore('meta').get(key));
    return rec && typeof rec.value === 'string' ? rec.value : null;
  };

  const deleteFrom = async (storeName, key) => {
    if (!db.objectStoreNames.contains(storeName)) return;
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  };

  const updateOfflineBookProgressInSw = async (bookId, progress) => {
    if (!bookId || !progress || !db.objectStoreNames.contains('books')) return;
    try {
      const tx = db.transaction('books', 'readwrite');
      const store = tx.objectStore('books');
      const existing = await idbReq(store.get(bookId));
      if (existing && existing.detail) {
        store.put({
          ...existing,
          detail: {
            ...existing.detail,
            progress,
          },
        });
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      });
    } catch {
      // Best-effort offline cache update
    }
  };

  const deletePendingProgressIfUnchanged = async (bookId, expectedUpdatedAt) => {
    if (!db.objectStoreNames.contains('pendingProgress')) return true;
    const tx = db.transaction('pendingProgress', 'readwrite');
    const store = tx.objectStore('pendingProgress');
    const current = await idbReq(store.get(bookId));
    let deleted = false;
    if (!current) {
      deleted = true;
    } else if (isUpdatedAtOlderOrEqual(current.updatedAt, expectedUpdatedAt)) {
      store.delete(bookId);
      deleted = true;
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
    return deleted;
  };

  const remapPendingBookmarkIds = async (localBookmarkId, serverBookmarkId) => {
    if (!localBookmarkId || !serverBookmarkId || localBookmarkId === serverBookmarkId) return;
    if (!db.objectStoreNames.contains('pendingBookmarks')) return;
    const tx = db.transaction('pendingBookmarks', 'readwrite');
    const store = tx.objectStore('pendingBookmarks');
    const items = (await idbReq(store.getAll())) || [];
    for (const item of items) {
      if (item.bookmarkId === localBookmarkId) {
        store.put({ ...item, bookmarkId: serverBookmarkId });
      }
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  };

  const syncedBookIds = new Set();
  const syncedProgress = [];
  const bookmarkRemaps = [];
  let authFailed = false;
  let ownerMismatch = false;
  try {
    // Verify offline queue owner & epoch before sending any queued mutation (`F-07`).
    const ownerUserId = await getMetaValue('ownerUserId');
    const startEpoch = await getMetaValue('offlineEpoch');
    if (!ownerUserId || ownerUserId === '__logged_out__') {
      return;
    }
    let meRes = await fetch('/api/auth/me', { credentials: 'include' });
    if (meRes.status === 401) {
      const refreshRes = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setCookies: true }),
      });
      if (refreshRes.ok) {
        meRes = await fetch('/api/auth/me', { credentials: 'include' });
      }
    }
    if (meRes.status === 401) {
      authFailed = true;
      return;
    }
    if (!meRes.ok) {
      hadTransientFailure = true;
      return;
    }
    const meJson = await meRes.json().catch(() => null);
    const activeUserId = meJson && meJson.user && typeof meJson.user.id === 'string' ? meJson.user.id : null;
    if (!activeUserId || activeUserId !== ownerUserId) {
      ownerMismatch = true;
      return;
    }
    const isStaleEpoch = async () => {
      const currentEpoch = await getMetaValue('offlineEpoch');
      const currentOwner = await getMetaValue('ownerUserId');
      return currentOwner !== ownerUserId || currentEpoch !== startEpoch;
    };
    const swSyncFetch = async (url, init) => {
      if (await isStaleEpoch()) {
        ownerMismatch = true;
        return new Response(null, { status: 409 });
      }
      const res = await swFetchWithAuthRefresh(url, init, ownerUserId);
      if (res.status === 409) {
        ownerMismatch = true;
      }
      return res;
    };

    // 1. Pending progress
    const pendingProgress = await getAllFrom('pendingProgress');
    for (const entry of pendingProgress) {
      if (ownerMismatch || authFailed) break;
      const progressUrl = `/api/books/${encodeURIComponent(entry.bookId)}/progress`;
      try {
        const res = await swSyncFetch(progressUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: buildProgressSyncBody(entry),
        });
        if (ownerMismatch) break;
        if (res.status === 401) {
          authFailed = true;
          break;
        }
        if (res.ok) {
          let payloadProgress = null;
          try {
            const payload = await res.json();
            if (payload && payload.progress) {
              payloadProgress = payload.progress;
            }
          } catch {
            // Response body may be empty in minimal mocks or 204 responses
          }
          const deleted = await deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
          if (deleted !== false) {
            syncedBookIds.add(entry.bookId);
            if (payloadProgress) {
              syncedProgress.push(payloadProgress);
              await updateOfflineBookProgressInSw(entry.bookId, payloadProgress);
            }
          }
        } else if (res.status === 400 && entry.trackId !== null) {
          const retryRes = await swSyncFetch(progressUrl, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: buildProgressSyncBody(entry, null),
          });
          if (ownerMismatch) break;
          if (retryRes.status === 401) {
            authFailed = true;
            break;
          }
          if (retryRes.ok) {
            let payloadProgress = null;
            try {
              const payload = await retryRes.json();
              if (payload && payload.progress) {
                payloadProgress = payload.progress;
              }
            } catch {
              // ignore non-JSON body
            }
            const deleted = await deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
            if (deleted !== false) {
              syncedBookIds.add(entry.bookId);
              if (payloadProgress) {
                syncedProgress.push(payloadProgress);
                await updateOfflineBookProgressInSw(entry.bookId, payloadProgress);
              }
            }
          } else if (PERMANENT_SYNC_STATUSES.has(retryRes.status)) {
            await deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
          } else {
            hadTransientFailure = true;
          }
        } else if (PERMANENT_SYNC_STATUSES.has(res.status)) {
          await deletePendingProgressIfUnchanged(entry.bookId, entry.updatedAt);
        } else {
          hadTransientFailure = true;
        }
      } catch {
        hadTransientFailure = true;
      }
    }

    // 2. Pending listening sessions
    if (!authFailed && !ownerMismatch) {
      const pendingSessions = await getAllFrom('pendingSessions');
      for (const session of pendingSessions) {
        if (ownerMismatch || authFailed) break;
        try {
          const res = await swSyncFetch(
            `/api/stats/sessions/${encodeURIComponent(session.id)}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                bookId: session.bookId,
                startedAt: session.startedAt,
                endedAt: session.endedAt,
                timeListeningSec: session.timeListeningSec,
                startPositionSec: session.startPositionSec,
                endPositionSec: session.endPositionSec,
                playbackRate: session.playbackRate,
              }),
            }
          );
          if (ownerMismatch) break;
          if (res.status === 401) {
            authFailed = true;
            break;
          }
          if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
            await deleteFrom('pendingSessions', session.id);
          } else {
            hadTransientFailure = true;
          }
        } catch {
          hadTransientFailure = true;
        }
      }
    }

    // 3. Pending bookmark operations
    if (!authFailed && !ownerMismatch) {
      const pendingBookmarks = (await getAllFrom('pendingBookmarks')).sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      );
      const latestPendingTitleByBookmarkId = new Map();
      for (const candidate of pendingBookmarks) {
        if (candidate.op === 'update' && typeof candidate.title === 'string') {
          latestPendingTitleByBookmarkId.set(candidate.bookmarkId, candidate.title);
        }
      }
      const localToServerId = new Map();
      const activeLocalCreates = new Set(
        pendingBookmarks.filter((b) => b.op === 'create').map((b) => b.bookmarkId)
      );
      for (const op of pendingBookmarks) {
        if (ownerMismatch || authFailed) break;
        const targetId = localToServerId.get(op.bookmarkId) || op.bookmarkId;
        try {
          if (op.op === 'create') {
            const res = await swSyncFetch(
              `/api/books/${encodeURIComponent(op.bookId)}/bookmarks`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ timeSec: op.timeSec ?? 0, title: op.title ?? 'Bookmark' }),
              }
            );
            if (ownerMismatch) break;
            if (res.status === 401) {
              authFailed = true;
              break;
            }
            if (res.ok) {
              const data = await res.json().catch(() => null);
              if (data?.bookmark?.id) {
                localToServerId.set(op.bookmarkId, data.bookmark.id);
                syncedBookIds.add(op.bookId);
                const latestTitle = latestPendingTitleByBookmarkId.get(op.bookmarkId);
                const mergedBookmark =
                  latestTitle !== undefined ? { ...data.bookmark, title: latestTitle } : data.bookmark;
                bookmarkRemaps.push({
                  bookId: op.bookId,
                  localId: op.bookmarkId,
                  bookmark: mergedBookmark,
                });
                await remapPendingBookmarkIds(op.bookmarkId, data.bookmark.id);
                if (db.objectStoreNames.contains('books')) {
                  const bookTx = db.transaction('books', 'readwrite');
                  const bookStore = bookTx.objectStore('books');
                  const existingBook = await idbReq(bookStore.get(op.bookId));
                  if (existingBook?.detail && Array.isArray(existingBook.detail.bookmarks)) {
                    let changed = false;
                    const nextBookmarks = existingBook.detail.bookmarks.map((bm) => {
                      if (bm.id === op.bookmarkId) {
                        changed = true;
                        return { ...bm, ...mergedBookmark, id: mergedBookmark.id };
                      }
                      return bm;
                    });
                    if (changed) {
                      bookStore.put({
                        ...existingBook,
                        detail: { ...existingBook.detail, bookmarks: nextBookmarks },
                      });
                    }
                  }
                  await new Promise((resolve, reject) => {
                    bookTx.oncomplete = () => resolve();
                    bookTx.onerror = () => reject(bookTx.error);
                  });
                }
              }
              activeLocalCreates.delete(op.bookmarkId);
              await deleteFrom('pendingBookmarks', op.id);
            } else if (PERMANENT_SYNC_STATUSES.has(res.status)) {
              activeLocalCreates.delete(op.bookmarkId);
              await deleteFrom('pendingBookmarks', op.id);
            } else {
              hadTransientFailure = true;
            }
          } else if (op.op === 'update') {
            if (String(targetId).startsWith('local-bm-')) {
              if (!activeLocalCreates.has(targetId)) {
                await deleteFrom('pendingBookmarks', op.id);
              } else {
                hadTransientFailure = true;
              }
              continue;
            }
            const nextTitle = op.title ?? 'Bookmark';
            const res = await swSyncFetch(
              `/api/books/${encodeURIComponent(op.bookId)}/bookmarks/${encodeURIComponent(targetId)}`,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: nextTitle }),
              }
            );
            if (ownerMismatch) break;
            if (res.status === 401) {
              authFailed = true;
              break;
            }
            if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
              if (res.ok) {
                syncedBookIds.add(op.bookId);
                if (db.objectStoreNames.contains('books')) {
                  const bookTx = db.transaction('books', 'readwrite');
                  const bookStore = bookTx.objectStore('books');
                  const existingBook = await idbReq(bookStore.get(op.bookId));
                  if (existingBook?.detail && Array.isArray(existingBook.detail.bookmarks)) {
                    let changed = false;
                    const nextBookmarks = existingBook.detail.bookmarks.map((bm) => {
                      if (bm.id === targetId || bm.id === op.bookmarkId) {
                        changed = true;
                        return { ...bm, id: targetId, title: nextTitle };
                      }
                      return bm;
                    });
                    if (changed) {
                      bookStore.put({
                        ...existingBook,
                        detail: { ...existingBook.detail, bookmarks: nextBookmarks },
                      });
                    }
                  }
                  await new Promise((resolve, reject) => {
                    bookTx.oncomplete = () => resolve();
                    bookTx.onerror = () => reject(bookTx.error);
                  });
                }
              }
              await deleteFrom('pendingBookmarks', op.id);
            } else {
              hadTransientFailure = true;
            }
          } else if (op.op === 'delete') {
            if (String(targetId).startsWith('local-bm-')) {
              if (!activeLocalCreates.has(targetId)) {
                await deleteFrom('pendingBookmarks', op.id);
              } else {
                hadTransientFailure = true;
              }
              continue;
            }
            const res = await swSyncFetch(
              `/api/books/${encodeURIComponent(op.bookId)}/bookmarks/${encodeURIComponent(targetId)}`,
              { method: 'DELETE' }
            );
            if (ownerMismatch) break;
            if (res.status === 401) {
              authFailed = true;
              break;
            }
            if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
              if (res.ok) {
                syncedBookIds.add(op.bookId);
              }
              await deleteFrom('pendingBookmarks', op.id);
            } else {
              hadTransientFailure = true;
            }
          }
        } catch {
          hadTransientFailure = true;
        }
      }
    }

    // Flush queued offline reading progress (per-ebook, LWW timestamp-guarded)
    if (!authFailed && !ownerMismatch && db.objectStoreNames.contains('pendingReadingProgress')) {
      const pendingReading = await getAllFrom('pendingReadingProgress');
      for (const entry of pendingReading) {
        if (ownerMismatch || authFailed) break;
        if (!entry.ebookId) continue;
        const entryKey = entry.key || `${entry.bookId}:${entry.ebookId}`;
        try {
          const res = await swSyncFetch(
            `/api/books/${encodeURIComponent(entry.bookId)}/ebooks/${encodeURIComponent(entry.ebookId)}/reading-progress`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                cfi: entry.cfi ?? null,
                fraction: entry.fraction ?? 0,
                chapterIndex: entry.chapterIndex ?? null,
                chapterTitle: entry.chapterTitle ?? null,
                chapterFraction: entry.chapterFraction ?? null,
                ebookSha256: entry.ebookSha256 ?? null,
                updatedAt: entry.updatedAt,
              }),
            }
          );
          if (ownerMismatch) break;
          if (res.status === 401) {
            authFailed = true;
            break;
          }
          if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
            let payloadReadingProgress = null;
            if (res.ok) {
              syncedBookIds.add(entry.bookId);
              try {
                const payload = await res.json();
                if (payload && payload.readingProgress) {
                  payloadReadingProgress = payload.readingProgress;
                }
              } catch {
                // Response body may be empty in minimal mocks
              }
            }
            // Only delete if no newer reading progress arrived while request was in flight
            const tx = db.transaction('pendingReadingProgress', 'readwrite');
            const store = tx.objectStore('pendingReadingProgress');
            const curReq = store.get(entryKey);
            let deleted = false;
            await new Promise((resolve, reject) => {
              curReq.onsuccess = () => {
                const current = curReq.result;
                if (current && isUpdatedAtOlderOrEqual(current.updatedAt, entry.updatedAt)) {
                  store.delete(entryKey);
                  deleted = true;
                }
              };
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });
            if (deleted && payloadReadingProgress && db.objectStoreNames.contains('books')) {
              const bookTx = db.transaction('books', 'readwrite');
              const bookStore = bookTx.objectStore('books');
              const bookReq = bookStore.get(entry.bookId);
              await new Promise((resolve, reject) => {
                bookReq.onsuccess = () => {
                  const rec = bookReq.result;
                  if (rec && rec.detail && Array.isArray(rec.detail.ebooks)) {
                    const nextEbooks = rec.detail.ebooks.map((eb) =>
                      eb.id === entry.ebookId
                        ? { ...eb, readingProgress: payloadReadingProgress }
                        : eb
                    );
                    let bestSummary = rec.detail.readingProgressSummary ?? null;
                    for (const eb of nextEbooks) {
                      const rp = eb.readingProgress;
                      if (!rp) continue;
                      const rpTs = rp.serverUpdatedAt || rp.clientUpdatedAt || '';
                      if (!bestSummary || rpTs >= (bestSummary.serverUpdatedAt || '')) {
                        bestSummary = {
                          ebookId: eb.id,
                          fraction: rp.fraction,
                          chapterIndex: rp.chapterIndex ?? null,
                          chapterTitle: rp.chapterTitle ?? null,
                          serverUpdatedAt: rpTs,
                        };
                      }
                    }
                    bookStore.put({
                      ...rec,
                      detail: {
                        ...rec.detail,
                        ebooks: nextEbooks,
                        readingProgressSummary: bestSummary,
                      },
                    });
                  }
                };
                bookTx.oncomplete = () => resolve();
                bookTx.onerror = () => reject(bookTx.error);
              });
            }
          } else {
            hadTransientFailure = true;
          }
        } catch {
          hadTransientFailure = true;
        }
      }
    }

    // 5. Pending preferences (`F-25`)
    if (!authFailed && !ownerMismatch && db.objectStoreNames.contains('pendingPreferences')) {
      const tx = db.transaction('pendingPreferences', 'readonly');
      const prefRec = await idbReq(tx.objectStore('pendingPreferences').get('current'));
      if (prefRec && prefRec.patch && Object.keys(prefRec.patch).length > 0) {
        try {
          const res = await swSyncFetch('/api/preferences', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(prefRec.patch),
          });
          if (ownerMismatch) {
            // Stop flushing without deleting queued preferences or treating mismatch as transient.
          } else if (res.status === 401) {
            authFailed = true;
          } else if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
            const delTx = db.transaction('pendingPreferences', 'readwrite');
            const store = delTx.objectStore('pendingPreferences');
            const cur = await idbReq(store.get('current'));
            if (!cur || cur.version <= prefRec.version) {
              store.delete('current');
            }
            await new Promise((resolve, reject) => {
              delTx.oncomplete = () => resolve();
              delTx.onerror = () => reject(delTx.error);
            });
          } else {
            hadTransientFailure = true;
          }
        } catch {
          hadTransientFailure = true;
        }
      }
    }

    // 6. Pending notes (`F-25`, strictly owner-scoped)
    if (!authFailed && !ownerMismatch && db.objectStoreNames.contains('pendingNotes')) {
      const pendingNotes = await getAllFrom('pendingNotes');
      for (const note of pendingNotes) {
        if (authFailed || ownerMismatch) break;
        if (!note || note.userId !== ownerUserId) continue;
        try {
          const res = await swSyncFetch('/api/notes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: String(note.content ?? '') }),
          });
          if (ownerMismatch) break;
          if (res.status === 401) {
            authFailed = true;
            break;
          }
          if (res.ok || PERMANENT_SYNC_STATUSES.has(res.status)) {
            const delTx = db.transaction('pendingNotes', 'readwrite');
            const store = delTx.objectStore('pendingNotes');
            const cur = await idbReq(store.get(note.userId));
            if (!cur || cur.content === note.content) {
              store.delete(note.userId);
            }
            await new Promise((resolve, reject) => {
              delTx.oncomplete = () => resolve();
              delTx.onerror = () => reject(delTx.error);
            });
          } else {
            hadTransientFailure = true;
          }
        } catch {
          hadTransientFailure = true;
        }
      }
    }
  } finally {
    db.close();
  }

  if (ownerMismatch) {
    return;
  }

  const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windowClients) {
    client.postMessage({
      type: 'OFFLINE_SYNC_COMPLETE',
      bookIds: Array.from(syncedBookIds),
      ...(syncedProgress.length > 0 ? { syncedProgress } : {}),
      ...(bookmarkRemaps.length > 0 ? { bookmarkRemaps } : {}),
    });
  }

  if (hadTransientFailure && !authFailed) {
    throw new Error('Transient error during background offline sync; retrying');
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag === OFFLINE_BG_SYNC_TAG) {
    event.waitUntil(flushOfflineQueueInSw());
  }
});
