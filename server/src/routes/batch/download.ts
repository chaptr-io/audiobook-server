import { existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, inArray, isNull } from 'drizzle-orm';
import { books, tracks } from '../../db/schema';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import { canAccessBook, canUserDownload } from '../../lib/permissions';
import {
  createStoreZipStream,
  sanitizeZipSegment,
  type ZipStreamEntry,
} from '../../lib/zip-stream';
import { getTrackRootDir } from '../../services/libraries';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchBookIdsSchema } from './schemas';

export function registerBatchDownloadRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // 8. Batch Download ZIP (Any authenticated user with download permission; supports JSON or native form POST)
  router.post('/download', async (c) => {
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

    const uniqueIds = Array.from(new Set(parsedIds.data));
    const foundBooks = deps.db
      .select()
      .from(books)
      .where(and(inArray(books.id, uniqueIds), isNull(books.missingAt)))
      .all()
      .filter((b) => canAccessBook(auth, b));

    if (foundBooks.length === 0) {
      return c.json({ error: 'No matching audiobooks found' }, 404);
    }

    // Preserve requested order
    const bookById = new Map(foundBooks.map((b) => [b.id, b]));
    const orderedBooks = uniqueIds
      .map((id) => bookById.get(id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b));

    const foundIds = orderedBooks.map((b) => b.id);
    const activeTracks = deps.db
      .select()
      .from(tracks)
      .where(and(inArray(tracks.bookId, foundIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const tracksByBook = new Map<string, typeof activeTracks>();
    for (const t of activeTracks) {
      const list = tracksByBook.get(t.bookId) ?? [];
      list.push(t);
      tracksByBook.set(t.bookId, list);
    }

    const entries: ZipStreamEntry[] = [];
    const usedFolderNames = new Map<string, number>();

    for (const book of orderedBooks) {
      const bookTracks = tracksByBook.get(book.id) ?? [];
      const baseFolder = sanitizeZipSegment(book.title, 'audiobook');
      const count = (usedFolderNames.get(baseFolder.toLowerCase()) ?? 0) + 1;
      usedFolderNames.set(baseFolder.toLowerCase(), count);
      const folderName = count === 1 ? baseFolder : `${baseFolder} (${count})`;

      const usedFileNames = new Map<string, number>();

      for (const track of bookTracks) {
        const trackRoot = resolve(getTrackRootDir(deps.db, deps.config, track));
        const absPath = resolvePathInsideRoot(trackRoot, track.relativePath, { strict: true });
        if (!absPath || !existsSync(absPath)) continue;

        let stat;
        try {
          stat = statSync(absPath);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }

        const safeName = sanitizeZipSegment(track.filename, `track-${track.trackIndex + 1}`);
        const nameCount = (usedFileNames.get(safeName.toLowerCase()) ?? 0) + 1;
        usedFileNames.set(safeName.toLowerCase(), nameCount);
        let finalFileName = safeName;
        if (nameCount > 1) {
          const ext = extname(safeName);
          const stem = ext ? safeName.slice(0, -ext.length) : safeName;
          finalFileName = `${stem} (${nameCount})${ext}`;
        }

        entries.push({
          archivePath: `${folderName}/${finalFileName}`,
          absPath,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }

    if (entries.length === 0) {
      return c.json(
        { error: 'No downloadable audio files found for the selected audiobooks' },
        404
      );
    }

    const zipFilename =
      orderedBooks.length === 1
        ? `${sanitizeZipSegment(orderedBooks[0]!.title, 'audiobook')}.zip`
        : `audiobooks-${orderedBooks.length}-items.zip`;

    const stream = createStoreZipStream(entries, { signal: c.req.raw.signal });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(zipFilename)}`,
        'Cache-Control': 'no-store',
      },
    });
  });
}
