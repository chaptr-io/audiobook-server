import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import type { Context } from 'hono';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { bookEbooks, books, bookVersions, progress, tracks } from '../../db/schema';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { resolveBookEbookAbsPath } from '../../lib/ebook-files';
import { isRealPathInsideAnyRoot, resolvePathInsideRoot } from '../../lib/path-safety';
import { canAccessBook, canUserDownload } from '../../lib/permissions';
import { buildAttachmentDisposition } from '../../lib/range';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  createStoreZipStream,
  sanitizeZipSegment,
  type ZipStreamEntry,
} from '../../lib/zip-stream';
import { pickBookVersion } from '../../services/book-versions';
import { loadLibraryFolderRootMap, resolveTrackRootDirFromMap } from '../../services/libraries';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchBookIdsSchema } from './schemas';
import { ErrorSchema } from '../schemas';

const batchDownloadRoute = createRoute({
  method: 'post',
  path: '/download',
  tags: ['Batch Operations'],
  summary: 'Stream a ZIP archive containing multiple audiobooks (JSON or form POST)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: { description: 'Streaming ZIP archive' },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Download permission required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No downloadable books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchDownloadTicketRoute = createRoute({
  method: 'post',
  path: '/download/ticket',
  tags: ['Batch Operations'],
  summary: 'Create a short-lived download ticket for streaming a batch ZIP via GET',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({ bookIds: BatchBookIdsSchema }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Short-lived user-bound download ticket',
      content: {
        'application/json': {
          schema: z.object({
            ticket: z.string(),
            expiresInSec: z.number().int().positive(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Download permission required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const batchDownloadGetRoute = createRoute({
  method: 'get',
  path: '/download',
  tags: ['Batch Operations'],
  summary: 'Stream a ZIP archive containing multiple audiobooks using a short-lived ticket',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      ticket: z.string().min(1).max(128),
    }),
  },
  responses: {
    200: { description: 'Streaming ZIP archive' },
    400: {
      description: 'Invalid or expired download ticket',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Download permission required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No downloadable books found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const MAX_CONCURRENT_ZIP_PER_USER = 2;
const MAX_CONCURRENT_ZIP_GLOBAL = 4;
const DOWNLOAD_TICKET_TTL_MS = 2 * 60 * 1000;
const MAX_DOWNLOAD_TICKETS = 256;

interface BatchDownloadTicket {
  userId: string;
  bookIds: string[];
  expiresAt: number;
}

export function registerBatchDownloadRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  const activeDownloadsByUser = new Map<string, number>();
  let totalActiveDownloads = 0;
  const downloadTickets = new Map<string, BatchDownloadTicket>();

  const pruneExpiredTickets = (now: number) => {
    for (const [key, entry] of downloadTickets) {
      if (entry.expiresAt <= now) {
        downloadTickets.delete(key);
      }
    }
  };

  const acquireDownloadSlot = (userId: string): (() => void) | null => {
    const userCount = activeDownloadsByUser.get(userId) ?? 0;
    if (
      userCount >= MAX_CONCURRENT_ZIP_PER_USER ||
      totalActiveDownloads >= MAX_CONCURRENT_ZIP_GLOBAL
    ) {
      return null;
    }
    activeDownloadsByUser.set(userId, userCount + 1);
    totalActiveDownloads++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (activeDownloadsByUser.get(userId) ?? 1) - 1;
      if (next <= 0) activeDownloadsByUser.delete(userId);
      else activeDownloadsByUser.set(userId, next);
      totalActiveDownloads = Math.max(0, totalActiveDownloads - 1);
    };
  };

  const streamBatchZipForBookIds = async (c: Context<HonoEnv>, rawBookIds: string[]) => {
    const auth = c.get('auth');
    const uniqueIds = Array.from(new Set(rawBookIds));
    const foundBooks = queryInChunks(uniqueIds, (chunk) =>
      deps.db
        .select()
        .from(books)
        .where(and(inArray(books.id, chunk), isNull(books.missingAt), isNull(books.trashedAt)))
        .all()
    ).filter((b) => canAccessBook(auth, b));

    if (foundBooks.length === 0) {
      return c.json({ error: 'No matching audiobooks found' }, 404);
    }

    // Preserve requested order
    const bookById = new Map(foundBooks.map((b) => [b.id, b]));
    const orderedBooks = uniqueIds
      .map((id) => bookById.get(id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b));

    const foundIds = orderedBooks.map((b) => b.id);
    const activeVersionsRows = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select()
        .from(bookVersions)
        .where(and(inArray(bookVersions.bookId, chunk), isNull(bookVersions.trashedAt)))
        .all()
    );
    const versionsByBook = new Map<string, typeof activeVersionsRows>();
    for (const v of activeVersionsRows) {
      const list = versionsByBook.get(v.bookId) ?? [];
      list.push(v);
      versionsByBook.set(v.bookId, list);
    }
    const preferredVersionByBook = new Map<string, string | null>(
      queryInChunks(foundIds, (chunk) =>
        deps.db
          .select({ bookId: progress.bookId, preferredVersionId: progress.preferredVersionId })
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, chunk)))
          .all()
      ).map((row) => [row.bookId, row.preferredVersionId])
    );
    const activeVersionIdByBook = new Map<string, string>();
    for (const bookId of foundIds) {
      const picked = pickBookVersion(versionsByBook.get(bookId) ?? [], {
        userPreferredVersionId: preferredVersionByBook.get(bookId) ?? null,
      });
      if (picked) {
        activeVersionIdByBook.set(bookId, picked.id);
      }
    }
    const activeTracks = queryInChunks(foundIds, (chunk) =>
      deps.db
        .select()
        .from(tracks)
        .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
        .orderBy(asc(tracks.trackIndex))
        .all()
    ).filter((t) => {
      if (!t.versionId) return true;
      const selectedVersionId = activeVersionIdByBook.get(t.bookId);
      return selectedVersionId !== undefined && t.versionId === selectedVersionId;
    });

    const tracksByBook = new Map<string, typeof activeTracks>();
    for (const t of activeTracks) {
      const list = tracksByBook.get(t.bookId) ?? [];
      list.push(t);
      tracksByBook.set(t.bookId, list);
    }

    const activeEbooks = queryInChunks(foundIds, (chunk) =>
      deps.db.select().from(bookEbooks).where(inArray(bookEbooks.bookId, chunk)).all()
    ).sort(
      (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt)
    );
    const ebooksByBook = new Map<string, typeof activeEbooks>();
    for (const eb of activeEbooks) {
      const list = ebooksByBook.get(eb.bookId) ?? [];
      list.push(eb);
      ebooksByBook.set(eb.bookId, list);
    }

    const entries: ZipStreamEntry[] = [];
    const folderRootMap = loadLibraryFolderRootMap(deps.db);
    const bookFolderIdByBookId = new Map<string, string | null>(
      orderedBooks.map((b) => [b.id, b.folderId])
    );

    const candidates: Array<{
      folderName: string;
      safeName: string;
      absPath: string;
    }> = [];
    const usedFolderNames = new Map<string, number>();

    for (const book of orderedBooks) {
      const bookTracks = tracksByBook.get(book.id) ?? [];
      const bookEbookList = ebooksByBook.get(book.id) ?? [];
      const baseFolder = sanitizeZipSegment(book.title, 'audiobook');
      const count = (usedFolderNames.get(baseFolder.toLowerCase()) ?? 0) + 1;
      usedFolderNames.set(baseFolder.toLowerCase(), count);
      const folderName = count === 1 ? baseFolder : `${baseFolder} (${count})`;

      for (const track of bookTracks) {
        const trackRoot = resolve(
          resolveTrackRootDirFromMap(folderRootMap, bookFolderIdByBookId, deps.config, track)
        );
        const absPath = resolvePathInsideRoot(trackRoot, track.relativePath, { strict: true });
        if (!absPath || !isRealPathInsideAnyRoot([trackRoot], absPath)) continue;
        candidates.push({
          folderName,
          safeName: sanitizeZipSegment(track.filename, `track-${track.trackIndex + 1}`),
          absPath,
        });
      }

      for (const bookEbook of bookEbookList) {
        const ebookAbsPath = resolveBookEbookAbsPath(deps.db, deps.config, book, bookEbook);
        if (ebookAbsPath) {
          const fallbackExt = bookEbook.filename.toLowerCase().endsWith('.fb2.zip')
            ? '.fb2.zip'
            : extname(bookEbook.filename) || '.epub';
          candidates.push({
            folderName,
            safeName: sanitizeZipSegment(bookEbook.filename, `${baseFolder}${fallbackExt}`),
            absPath: ebookAbsPath,
          });
        }
      }
    }

    const statLimiter = createConcurrencyLimiter(16);
    const statResults = await Promise.all(
      candidates.map((cand) =>
        statLimiter.run(async () => {
          try {
            const st = await stat(cand.absPath);
            if (!st.isFile()) return null;
            return { sizeBytes: st.size, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
      )
    );

    const usedFileNamesByFolder = new Map<string, Map<string, number>>();
    for (let i = 0; i < candidates.length; i++) {
      const st = statResults[i];
      if (!st) continue;
      const cand = candidates[i]!;
      let usedFileNames = usedFileNamesByFolder.get(cand.folderName);
      if (!usedFileNames) {
        usedFileNames = new Map<string, number>();
        usedFileNamesByFolder.set(cand.folderName, usedFileNames);
      }
      const nameCount = (usedFileNames.get(cand.safeName.toLowerCase()) ?? 0) + 1;
      usedFileNames.set(cand.safeName.toLowerCase(), nameCount);
      let finalFileName = cand.safeName;
      if (nameCount > 1) {
        const ext = extname(cand.safeName);
        const stem = ext ? cand.safeName.slice(0, -ext.length) : cand.safeName;
        finalFileName = `${stem} (${nameCount})${ext}`;
      }

      entries.push({
        archivePath: `${cand.folderName}/${finalFileName}`,
        absPath: cand.absPath,
        sizeBytes: st.sizeBytes,
        mtimeMs: st.mtimeMs,
      });
    }

    if (entries.length === 0) {
      return c.json(
        { error: 'No downloadable audio files found for the selected audiobooks' },
        404
      );
    }

    const releaseSlotRaw = acquireDownloadSlot(auth.userId);
    if (!releaseSlotRaw) {
      c.header('Retry-After', '10');
      return c.json(
        { error: 'Too many concurrent batch downloads in progress. Please wait and retry.' },
        429 as never
      );
    }

    const reqSignal = c.req.raw.signal;
    let slotReleased = false;
    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      reqSignal?.removeEventListener('abort', releaseSlot);
      releaseSlotRaw();
    };
    if (reqSignal?.aborted) {
      releaseSlot();
      return c.body(null, 499 as never);
    }
    reqSignal?.addEventListener('abort', releaseSlot, { once: true });

    const zipFilename =
      orderedBooks.length === 1
        ? `${sanitizeZipSegment(orderedBooks[0]!.title, 'audiobook')}.zip`
        : `audiobooks-${orderedBooks.length}-items.zip`;

    const rawStream = createStoreZipStream(entries, { signal: c.req.raw.signal });
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const trackedStream = new ReadableStream<Uint8Array>({
      start() {
        reader = rawStream.getReader();
      },
      async pull(controller) {
        if (!reader) {
          releaseSlot();
          controller.close();
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            releaseSlot();
            controller.close();
            return;
          }
          if (value) controller.enqueue(value);
        } catch (err) {
          releaseSlot();
          controller.error(err);
        }
      },
      cancel(reason) {
        releaseSlot();
        return reader ? reader.cancel(reason) : rawStream.cancel(reason);
      },
    });
    return new Response(trackedStream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': buildAttachmentDisposition(zipFilename),
        'Cache-Control': 'no-store',
      },
    });
  };

  // 8a. Create short-lived user-bound ticket for GET batch ZIP downloads (enables Android WebView DownloadManager)
  router.openapi(batchDownloadTicketRoute, async (c) => {
    const auth = c.get('auth');
    if (!canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }
    const { bookIds } = c.req.valid('json');
    const uniqueIds = Array.from(new Set(bookIds));
    const now = Date.now();
    pruneExpiredTickets(now);
    if (downloadTickets.size >= MAX_DOWNLOAD_TICKETS) {
      const oldestKey = downloadTickets.keys().next().value;
      if (oldestKey) downloadTickets.delete(oldestKey);
    }
    const ticket = randomBytes(24).toString('base64url');
    downloadTickets.set(ticket, {
      userId: auth.userId,
      bookIds: uniqueIds,
      expiresAt: now + DOWNLOAD_TICKET_TTL_MS,
    });
    return c.json(
      {
        ticket,
        expiresInSec: Math.floor(DOWNLOAD_TICKET_TTL_MS / 1000),
      },
      200
    );
  });

  // 8b. Stream Batch Download ZIP via GET + short-lived user-bound ticket
  router.openapi(batchDownloadGetRoute, async (c) => {
    const auth = c.get('auth');
    if (!canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }
    const { ticket } = c.req.valid('query');
    const now = Date.now();
    pruneExpiredTickets(now);
    const entry = downloadTickets.get(ticket);
    if (!entry || entry.expiresAt <= now || entry.userId !== auth.userId) {
      return c.json({ error: 'Invalid or expired download ticket' }, 400);
    }
    return streamBatchZipForBookIds(c, entry.bookIds);
  });

  // 8c. Batch Download ZIP (Any authenticated user with download permission; supports JSON or native form POST)
  router.openapi(batchDownloadRoute, async (c) => {
    const auth = c.get('auth');
    if (!canUserDownload(auth)) {
      return c.json({ error: 'Download permission required' }, 403);
    }
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let rawBookIds: unknown = null;

    if (contentType.includes('application/json')) {
      try {
        const parsed = z
          .object({ bookIds: z.array(z.string()).optional() })
          .safeParse(await c.req.json());
        if (!parsed.success) {
          return c.json({ error: 'Invalid JSON body' }, 400);
        }
        rawBookIds = parsed.data.bookIds;
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    } else if (
      contentType.includes('application/x-www-form-urlencoded') ||
      contentType.includes('multipart/form-data')
    ) {
      const form = await c.req.parseBody();
      const field = form['bookIds'];
      if (typeof field === 'string') {
        const trimmed = field.trim();
        if (trimmed.startsWith('[')) {
          try {
            rawBookIds = JSON.parse(trimmed);
          } catch {
            return c.json({ error: 'Invalid bookIds JSON' }, 400);
          }
        } else {
          rawBookIds = trimmed
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
      } else if (Array.isArray(field)) {
        rawBookIds = field.filter((v): v is string => typeof v === 'string');
      }
    } else {
      return c.json({ error: 'Unsupported Content-Type' }, 400);
    }

    const parsedIds = BatchBookIdsSchema.safeParse(rawBookIds);
    if (!parsedIds.success) {
      return c.json({ error: 'Provide between 1 and 5000 valid book IDs' }, 400);
    }

    return streamBatchZipForBookIds(c, parsedIds.data);
  });
}
