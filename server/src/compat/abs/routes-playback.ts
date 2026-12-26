import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { books, bookVersions, progress, tracks } from '../../db/schema';
import { getOrCreateCoverThumbnail } from '../../lib/cover-thumbs';
import { resolveCoverPath, resolvePathInsideRoot } from '../../lib/path-safety';
import { canAccessBook, canUserDownload } from '../../lib/permissions';
import { serveAudioFile } from '../../lib/range';
import { getNonPrimaryVersionIds } from '../../services/book-versions';
import { getTrackRootDir } from '../../services/libraries';
import type { AppDependencies } from '../../types';
import type { AbsEnv } from './auth';
import { mapAbsLibraryItem, mapAbsPlaybackSession } from './mappers';
import {
  type ActiveAbsPlaybackSession,
  computeAbsSingleOverallPositionSec,
  loadBookRelations,
  MAX_ABS_LOCAL_SESSIONS,
  MAX_ACTIVE_ABS_PLAYBACK_SESSIONS,
  pruneAbsPlaybackSessions,
  resolveActivePlaybackAccess,
  upsertBookProgress,
} from './routes-shared';

// ABS v2.26+ serves item covers without auth so <img> tags don't leak tokens in URLs.
export function registerAbsPublicCoverRoute(router: Hono<AbsEnv>, deps: AppDependencies) {
  router.get('/api/items/:id/cover', async (c) => {
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt), isNull(books.missingAt)))
      .get();

    if (!book?.coverPath) {
      return c.json({ error: 'Cover not found' }, 404);
    }

    const fullCoverPath = resolveCoverPath(deps.config.coversDir, book.coverPath);
    if (!fullCoverPath || !(await Bun.file(fullCoverPath).exists())) {
      return c.json({ error: 'Cover file missing' }, 404);
    }

    const widthParam = Number(c.req.query('width') ?? 0);
    if (widthParam > 0 && widthParam <= 400) {
      const thumb = await getOrCreateCoverThumbnail(
        deps.config.coversDir,
        book.id,
        fullCoverPath,
        widthParam <= 200 ? 'small' : 'thumb'
      );
      if (thumb && (await Bun.file(thumb.path).exists())) {
        return new Response(Bun.file(thumb.path), {
          status: 200,
          headers: {
            'Content-Type': thumb.mimeType,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }
    }

    return new Response(Bun.file(fullCoverPath), {
      status: 200,
      headers: {
        'Content-Type': book.coverMime ?? 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });
}

export function registerAbsPlaybackRoutes(router: Hono<AbsEnv>, deps: AppDependencies) {
  const activePlaybackSessions = new Map<string, ActiveAbsPlaybackSession>();

  router.get('/api/items/:id', (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt), isNull(books.missingAt)))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    const expanded = c.req.query('expanded') === '1' || c.req.query('expanded') === 'true';
    const include = (c.req.query('include') ?? '').split(',');
    const rels = loadBookRelations(deps, [book.id]);
    const prog = include.includes('progress')
      ? deps.db
          .select()
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
          .get()
      : null;

    return c.json(
      mapAbsLibraryItem({
        book,
        tracks: rels.tracksByBook.get(book.id) ?? [],
        chapters: rels.chaptersByBook.get(book.id) ?? [],
        authors: rels.authorsByBook.get(book.id),
        narrators: rels.narratorsByBook.get(book.id),
        series: rels.seriesByBook.get(book.id),
        progress: prog ?? null,
        overallPositionSec: prog ? computeAbsSingleOverallPositionSec(deps, prog) : undefined,
        expanded,
      })
    );
  });

  router.post('/api/items/:id/play', async (c) => {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt), isNull(books.missingAt)))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    let deviceInfo: Record<string, unknown> = {};
    try {
      const body = (await c.req.json()) as { deviceInfo?: Record<string, unknown> };
      if (body.deviceInfo && typeof body.deviceInfo === 'object') {
        deviceInfo = body.deviceInfo;
      }
    } catch {
      // optional body
    }

    const rels = loadBookRelations(deps, [book.id]);
    const prog = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
      .get();

    const sessionId = randomUUID();
    const nowMs = Date.now();
    pruneAbsPlaybackSessions(
      activePlaybackSessions,
      nowMs,
      MAX_ACTIVE_ABS_PLAYBACK_SESSIONS,
      auth.userId
    );
    activePlaybackSessions.set(sessionId, {
      id: sessionId,
      userId: auth.userId,
      authSessionId: auth.sessionId,
      bookId: book.id,
      startedAtMs: nowMs,
      lastUpdatedAtMs: nowMs,
    });

    const bookTracks = rels.tracksByBook.get(book.id) ?? [];
    return c.json(
      mapAbsPlaybackSession({
        sessionId,
        auth,
        book,
        tracks: bookTracks,
        chapters: rels.chaptersByBook.get(book.id) ?? [],
        authors: rels.authorsByBook.get(book.id) ?? [],
        narrators: rels.narratorsByBook.get(book.id) ?? [],
        series: rels.seriesByBook.get(book.id) ?? [],
        currentTime: prog?.isFinished ? 0 : computeAbsSingleOverallPositionSec(deps, prog),
        deviceInfo,
      })
    );
  });

  async function handleAbsTrackFile(c: Context<AbsEnv>, download: boolean) {
    const auth = c.get('auth');
    const bookId = c.req.param('id');
    const trackId = c.req.param('ino');
    if (!bookId || !trackId) {
      return c.json({ error: 'File not found' }, 404);
    }

    const row = deps.db
      .select({
        track: tracks,
        book: books,
        versionTrashedAt: bookVersions.trashedAt,
      })
      .from(tracks)
      .innerJoin(books, eq(tracks.bookId, books.id))
      .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
      .where(and(eq(tracks.id, trackId), eq(tracks.bookId, bookId), isNull(books.trashedAt)))
      .get();

    if (
      !row ||
      !canAccessBook(auth, row.book) ||
      row.track.missingAt !== null ||
      row.versionTrashedAt !== null
    ) {
      return c.json({ error: 'File not found' }, 404);
    }

    if (download && !canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }

    const trackRootDir = getTrackRootDir(deps.db, deps.config, row.track);
    const filePath = resolvePathInsideRoot(trackRootDir, row.track.relativePath);
    if (!filePath || !(await Bun.file(filePath).exists())) {
      return c.json({ error: 'Audio file not found on disk' }, 404);
    }

    return serveAudioFile(c, {
      filePath,
      mimeType: row.track.mimeType || 'audio/mpeg',
      etag: `"${row.track.fingerprint}"`,
      lastModifiedMs: row.track.mtimeMs ?? undefined,
      filename: row.track.filename,
      download,
    });
  }

  router.on(['GET', 'HEAD'], '/api/items/:id/file/:ino', (c) => handleAbsTrackFile(c, false));
  router.on(['GET', 'HEAD'], '/api/items/:id/file/:ino/download', (c) =>
    handleAbsTrackFile(c, true)
  );

  // ABS v2.26+ Android/mobile apps stream tracks from /public/session/:sessionId/track/:index
  async function handleAbsSessionTrack(c: Context<AbsEnv>) {
    const sessionId = c.req.param('sessionId');
    const trackIndexParam = Number(c.req.param('index'));
    if (!sessionId || !Number.isInteger(trackIndexParam) || trackIndexParam < 1) {
      return c.json({ error: 'Track not found' }, 404);
    }

    const nowMs = Date.now();
    const active = activePlaybackSessions.get(sessionId);
    const access = active ? resolveActivePlaybackAccess(deps, active, nowMs) : null;
    if (!active || !access) {
      if (active) {
        activePlaybackSessions.delete(sessionId);
      }
      return c.json({ error: 'Playback session not found' }, 404);
    }
    active.lastUpdatedAtMs = nowMs;
    activePlaybackSessions.delete(sessionId);
    activePlaybackSessions.set(sessionId, active);

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, active.bookId);
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, active.bookId), isNull(tracks.missingAt)))
      .all()
      .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId))
      .sort((a, b) => a.trackIndex - b.trackIndex);

    const track = bookTracks[trackIndexParam - 1];
    if (!track) {
      return c.json({ error: 'Track not found' }, 404);
    }

    const trackRootDir = getTrackRootDir(deps.db, deps.config, track);
    const filePath = resolvePathInsideRoot(trackRootDir, track.relativePath);
    if (!filePath || !(await Bun.file(filePath).exists())) {
      return c.json({ error: 'Audio file not found on disk' }, 404);
    }

    return serveAudioFile(c, {
      filePath,
      mimeType: track.mimeType || 'audio/mpeg',
      etag: `"${track.fingerprint}"`,
      lastModifiedMs: track.mtimeMs ?? undefined,
      filename: track.filename,
      download: false,
    });
  }

  router.on(['GET', 'HEAD'], '/public/session/:sessionId/track/:index', (c) =>
    handleAbsSessionTrack(c)
  );

  // --- Playback Session Sync (Online & Offline) ---

  async function handleSessionSync(c: Context<AbsEnv>) {
    const auth = c.get('auth');
    const sessionId = c.req.param('id');
    const active = sessionId ? activePlaybackSessions.get(sessionId) : undefined;
    if (!active || active.userId !== auth.userId) {
      return c.json({ error: 'Playback session not found' }, 404);
    }
    const nowMs = Date.now();
    const access = resolveActivePlaybackAccess(deps, active, nowMs);
    if (!access) {
      activePlaybackSessions.delete(active.id);
      return c.json({ error: 'Playback session not found' }, 404);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const body = rawBody as { currentTime?: unknown; timeListened?: unknown; duration?: unknown };

    active.lastUpdatedAtMs = nowMs;
    activePlaybackSessions.delete(active.id);
    activePlaybackSessions.set(active.id, active);
    upsertBookProgress(deps, auth.userId, active.bookId, {
      currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
      timeListened: typeof body.timeListened === 'number' ? body.timeListened : undefined,
    });

    return c.json({});
  }

  async function handleSessionClose(c: Context<AbsEnv>) {
    const auth = c.get('auth');
    const sessionId = c.req.param('id');
    const active = sessionId ? activePlaybackSessions.get(sessionId) : undefined;
    if (!active || active.userId !== auth.userId) {
      return c.body(null, 200);
    }

    const access = resolveActivePlaybackAccess(deps, active, Date.now());
    if (access) {
      try {
        const rawBody: unknown = await c.req.json();
        if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
          const body = rawBody as { currentTime?: unknown; timeListened?: unknown };
          upsertBookProgress(deps, auth.userId, active.bookId, {
            currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
            timeListened: typeof body.timeListened === 'number' ? body.timeListened : undefined,
          });
        }
      } catch {
        // body is optional on close
      }
    }

    activePlaybackSessions.delete(active.id);
    return c.json({});
  }

  router.post('/api/session/:id/sync', handleSessionSync);
  router.post('/api/sessions/:id/sync', handleSessionSync);
  router.post('/api/session/:id/close', handleSessionClose);
  router.post('/api/sessions/:id/close', handleSessionClose);

  router.post('/api/session/local', async (c) => {
    const auth = c.get('auth');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const body = rawBody as {
      libraryItemId?: unknown;
      currentTime?: unknown;
      timeListening?: unknown;
      duration?: unknown;
    };

    const bookId = typeof body.libraryItemId === 'string' ? body.libraryItemId : '';
    if (!bookId) return c.json({ error: 'libraryItemId is required' }, 400);

    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), isNull(books.trashedAt), isNull(books.missingAt)))
      .get();
    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Item not found' }, 404);
    }

    upsertBookProgress(deps, auth.userId, bookId, {
      currentTime: typeof body.currentTime === 'number' ? body.currentTime : undefined,
      timeListened: typeof body.timeListening === 'number' ? body.timeListening : undefined,
    });

    return c.json({});
  });

  router.post('/api/session/local-all', async (c) => {
    const auth = c.get('auth');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const body = rawBody as {
      sessions?: unknown;
    };

    if (body.sessions !== undefined && !Array.isArray(body.sessions)) {
      return c.json({ error: 'sessions must be an array' }, 400);
    }
    const list = Array.isArray(body.sessions) ? body.sessions : [];
    if (list.length > MAX_ABS_LOCAL_SESSIONS) {
      return c.json({ error: `Too many sessions in batch (max ${MAX_ABS_LOCAL_SESSIONS})` }, 400);
    }

    const results: Array<{
      id: string;
      success: boolean;
      progressSynced?: boolean;
      error?: string;
    }> = [];
    deps.sqlite.transaction(() => {
      for (const rawItem of list) {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          results.push({ id: '', success: false, error: 'Invalid session entry' });
          continue;
        }
        const s = rawItem as {
          id?: unknown;
          libraryItemId?: unknown;
          currentTime?: unknown;
          timeListening?: unknown;
        };
        const sessionId = typeof s.id === 'string' ? s.id : '';
        const bookId = typeof s.libraryItemId === 'string' ? s.libraryItemId : '';
        const book = bookId
          ? deps.db
              .select()
              .from(books)
              .where(and(eq(books.id, bookId), isNull(books.trashedAt)))
              .get()
          : null;
        if (!book || !canAccessBook(auth, book)) {
          results.push({ id: sessionId, success: false, error: 'Item not found' });
          continue;
        }
        upsertBookProgress(deps, auth.userId, bookId, {
          currentTime: typeof s.currentTime === 'number' ? s.currentTime : undefined,
          timeListened: typeof s.timeListening === 'number' ? s.timeListening : undefined,
        });
        results.push({ id: sessionId, success: true, progressSynced: true });
      }
    })();

    return c.json({ results });
  });
}
