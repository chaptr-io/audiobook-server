import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { getAudioIdentifyResolvedConfig, getInboxConfig } from '../../lib/app-settings';
import { findEbooksInBookDir } from '../../lib/ebook-files';
import {
  detectEbookFormat,
  getEbookMimeType,
  isEbookFilename,
  stripBookFileExtension,
} from '../../lib/ebook-formats';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { safeClientError } from '../../lib/error-response';
import { probeAudioFileFast } from '../../lib/fast-probe';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
} from '../../lib/image-info';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolvePathInsideRoot,
} from '../../lib/path-safety';
import { buildContentDisposition, serveAudioFile } from '../../lib/range';
import { requireAdmin } from '../../middleware/auth';
import { validateInboxPathAsync } from '../../services/inbox';
import type { AppDependencies, HonoEnv } from '../../types';
import { BatchJobSchema, ErrorSchema, InboxFileMetadataResponseSchema } from './schemas';

export function registerInboxMediaAndMetadataRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies,
  protectedInboxDirs: string[]
): void {
  const INBOX_AUDIO_MIME_TYPES: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.m4b': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.mp4': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.aac': 'audio/aac',
    '.wma': 'audio/x-ms-wma',
  };
  const streamInboxQuery = z.object({
    path: z.string().min(1).max(2000),
  });

  const streamInboxResponses = {
    200: { description: 'Full audio stream' },
    206: { description: 'Partial audio stream (Range request)' },
    304: { description: 'Not Modified' },
    400: {
      description: 'Invalid path or inbox not configured',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Audio file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    416: { description: 'Range Not Satisfiable' },
  };

  const streamInboxGetRoute = createRoute({
    method: 'get',
    path: '/stream',
    tags: ['Inbox'],
    summary: 'Stream a staged inbox audio file for preview (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: streamInboxResponses,
  });

  const streamInboxHeadRoute = createRoute({
    method: 'head',
    path: '/stream',
    tags: ['Inbox'],
    summary: 'Probe staged inbox audio file headers (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: streamInboxResponses,
  });

  async function handleInboxStream(c: Context<HonoEnv>, relativePath: string) {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const cleanedRel = relativePath.replace(/^\/+/, '');
    if (!cleanedRel || cleanedRel.includes('\0')) {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }
    const firstSegment = cleanedRel.split(/[\\/]/)[0]?.toLowerCase();
    if (firstSegment === '.recycle-bin') {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }

    const fullPath = resolvePathInsideRoot(inboxConfig.inboxPath, cleanedRel, { strict: true });
    if (!fullPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], fullPath)) {
      return c.json({ error: 'Invalid audio file path' }, 400);
    }

    const ext = extname(fullPath).toLowerCase();
    const mimeType = INBOX_AUDIO_MIME_TYPES[ext];
    if (!mimeType) {
      return c.json({ error: 'Unsupported audio file format' }, 400);
    }

    let st;
    try {
      st = statSync(fullPath);
    } catch {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    if (!st.isFile()) {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    const etag = `"inbox-${st.size}-${Math.floor(st.mtimeMs)}"`;
    return serveAudioFile(c, {
      filePath: fullPath,
      mimeType,
      etag,
      lastModifiedMs: st.mtimeMs,
      filename: basename(fullPath),
      download: false,
    });
  }

  router.openapi(streamInboxGetRoute, async (c) => {
    const { path } = c.req.valid('query');
    return handleInboxStream(c, path);
  });

  router.openapi(streamInboxHeadRoute, async (c) => {
    const { path } = c.req.valid('query');
    return handleInboxStream(c, path);
  });

  const getInboxEbookRoute = createRoute({
    method: 'get',
    path: '/ebook',
    tags: ['Inbox'],
    summary: 'Serve a staged inbox EPUB file for in-browser preview (admin only)',
    security: [{ BearerAuth: [] }],
    request: { query: streamInboxQuery },
    responses: {
      200: { description: 'EPUB file bytes' },
      304: { description: 'Not Modified' },
      400: {
        description: 'Invalid path, unsupported format, or inbox not configured',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      404: {
        description: 'EPUB file not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxEbookRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { path: relativePath } = c.req.valid('query');
    const cleanedRel = relativePath.replace(/^\/+/, '');
    if (!cleanedRel || cleanedRel.includes('\0')) {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }
    const firstSegment = cleanedRel.split(/[\\/]/)[0]?.toLowerCase();
    if (firstSegment === '.recycle-bin') {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }

    const fullPath = resolvePathInsideRoot(inboxConfig.inboxPath, cleanedRel, { strict: true });
    if (!fullPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], fullPath)) {
      return c.json({ error: 'Invalid ebook file path' }, 400);
    }

    if (!isEbookFilename(fullPath)) {
      return c.json({ error: 'Unsupported ebook file format' }, 400);
    }

    let st;
    try {
      st = statSync(fullPath);
    } catch {
      return c.json({ error: 'Ebook file not found' }, 404);
    }

    if (!st.isFile()) {
      return c.json({ error: 'Ebook file not found' }, 404);
    }

    const etag = `"inbox-ebook-${st.size}-${Math.floor(st.mtimeMs)}"`;
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'private, no-cache',
        },
      });
    }

    const ebookMime = getEbookMimeType(fullPath);
    const isFb2 =
      detectEbookFormat({ filename: basename(fullPath), mimeType: ebookMime }) === 'fb2' ||
      ebookMime.toLowerCase().includes('fictionbook');
    const file = Bun.file(fullPath);
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': ebookMime,
        'Content-Length': String(st.size),
        ETag: etag,
        'Cache-Control': 'private, no-cache',
        'Content-Disposition': buildContentDisposition(
          isFb2 ? 'attachment' : 'inline',
          basename(fullPath)
        ),
        'Content-Security-Policy': 'sandbox',
      },
    });
  });

  const resolveFirstAndLastInboxAudioTrack = (
    inboxPath: string,
    trackRelativePaths: string[]
  ): [string, string] | null => {
    const resolveValidTrack = (rawRel: string): string | null => {
      const cleanedRel = rawRel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!cleanedRel || cleanedRel.includes('\0')) return null;
      if (cleanedRel.split('/')[0]?.toLowerCase() === '.recycle-bin') return null;
      const fullPath = resolvePathInsideRoot(inboxPath, cleanedRel, { strict: true });
      if (!fullPath || !isRealPathInsideAnyRoot([inboxPath], fullPath)) return null;
      const ext = extname(fullPath).toLowerCase();
      if (!INBOX_AUDIO_MIME_TYPES[ext]) return null;
      try {
        if (statSync(fullPath).isFile()) return fullPath;
      } catch {
        // skip unreadable track
      }
      return null;
    };
    let firstTrackPath: string | null = null;
    let firstIdx = -1;
    for (let i = 0; i < trackRelativePaths.length; i++) {
      const resolved = resolveValidTrack(trackRelativePaths[i]!);
      if (resolved) {
        firstTrackPath = resolved;
        firstIdx = i;
        break;
      }
    }
    if (!firstTrackPath) return null;
    let lastTrackPath = firstTrackPath;
    for (let i = trackRelativePaths.length - 1; i > firstIdx; i--) {
      const resolved = resolveValidTrack(trackRelativePaths[i]!);
      if (resolved) {
        lastTrackPath = resolved;
        break;
      }
    }
    return [firstTrackPath, lastTrackPath];
  };

  const startIdentifyInboxAudioRoute = createRoute({
    method: 'post',
    path: '/identify-audio/start',
    tags: ['Inbox'],
    summary:
      'Start a background job to identify an inbox item from intro/outro audio clips with live progress (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              trackRelativePaths: z.array(z.string().min(1)).min(1).max(200),
              durationSec: z.number().nonnegative().nullable().optional(),
              title: z.string().trim().max(300).optional(),
              itemKey: z.string().trim().max(300).optional(),
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      202: {
        description: 'Audio identification job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      400: {
        description: 'Invalid request or audio identification disabled',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startIdentifyInboxAudioRoute, async (c) => {
    const audioSettings = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    if (!audioSettings.enabled || !audioSettings.configured) {
      return c.json(
        {
          error:
            'Audio intro identification is not enabled or configured. Configure it in Admin → Integrations.',
        },
        400
      );
    }

    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { trackRelativePaths, durationSec, title, itemKey } = c.req.valid('json');
    const resolvedTracks = resolveFirstAndLastInboxAudioTrack(
      inboxConfig.inboxPath,
      trackRelativePaths
    );
    if (!resolvedTracks) {
      return c.json({ error: 'No readable inbox audio tracks found for identification' }, 400);
    }

    const fallbackName = basename(resolvedTracks[0]).replace(/\.[^.]+$/, '') || 'Inbox audiobook';
    const targetId = `inbox:${itemKey?.trim() || trackRelativePaths[0]}`;
    const job = deps.batchJobs.startIdentifyAudioJob({
      targetId,
      bookId: null,
      title: title?.trim() || fallbackName,
      trackPaths: resolvedTracks,
      totalDurationSec: durationSec ?? null,
      settings: audioSettings,
    });
    return c.json(job, 202);
  });

  const getInboxCoverRoute = createRoute({
    method: 'get',
    path: '/cover',
    tags: ['Inbox'],
    summary: 'Get local cover art for a staged inbox item (sidecar or embedded, admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        sourceRelativePath: z.string().optional(),
        trackRelativePath: z.string().optional(),
      }),
    },
    responses: {
      200: { description: 'Cover image bytes' },
      400: {
        description: 'Inbox not configured or invalid path',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Inbox item or local cover not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxCoverRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { sourceRelativePath, trackRelativePath } = c.req.valid('query');
    const rawSourceRel = (sourceRelativePath ?? '').replace(/^\/+/, '');
    if (
      !rawSourceRel ||
      rawSourceRel.includes('\0') ||
      rawSourceRel.split(/[\\/]/)[0]?.toLowerCase() === '.recycle-bin'
    ) {
      return c.json({ error: 'Invalid sourceRelativePath' }, 400);
    }

    const sourceAbsPath = resolvePathInsideRoot(inboxConfig.inboxPath, rawSourceRel, {
      strict: true,
    });
    if (!sourceAbsPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], sourceAbsPath)) {
      return c.json({ error: 'Path is outside inbox' }, 400);
    }

    let sourceStat: ReturnType<typeof statSync> | null = null;
    try {
      sourceStat = statSync(sourceAbsPath);
    } catch {
      return c.json({ error: 'Inbox item not found' }, 404);
    }

    const sendImageBytes = (bytes: Uint8Array) => {
      const info = inspectImageBytes(bytes);
      const contentType = info?.mimeType ?? 'image/jpeg';
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=300',
        },
      });
    };

    if (sourceStat.isDirectory()) {
      const sidecarCover = findExistingSidecarCoverPath(inboxConfig.inboxPath, rawSourceRel);
      if (sidecarCover && isRealPathInsideAnyRoot([inboxConfig.inboxPath], sidecarCover)) {
        try {
          const bytes = new Uint8Array(await readFile(sidecarCover));
          if (bytes.length > 0) return sendImageBytes(bytes);
        } catch {
          // fall through to embedded cover extraction
        }
      }
      // Fallback: check for an EPUB cover inside an ebook-only inbox folder
      if (!trackRelativePath) {
        const folderEpubs = findEbooksInBookDir(sourceAbsPath);
        if (folderEpubs[0] && isRealPathInsideAnyRoot([inboxConfig.inboxPath], folderEpubs[0])) {
          const parsed = await extractEpubMetadataFromFileAsync(folderEpubs[0], {
            includeCover: true,
          });
          if (parsed?.cover && parsed.cover.bytes.byteLength > 0) {
            return sendImageBytes(parsed.cover.bytes);
          }
        }
      }
    } else if (sourceStat.isFile()) {
      const stem = stripBookFileExtension(sourceAbsPath);
      const parentDir = dirname(sourceAbsPath);
      for (const imgExt of ['.jpg', '.jpeg', '.png', '.webp']) {
        const candidate = join(parentDir, `${stem}${imgExt}`);
        if (existsSync(candidate) && isRealPathInsideAnyRoot([inboxConfig.inboxPath], candidate)) {
          try {
            const bytes = new Uint8Array(await readFile(candidate));
            if (bytes.length > 0) return sendImageBytes(bytes);
          } catch {
            // fall through
          }
        }
      }
      if (isEbookFilename(sourceAbsPath)) {
        const parsed = await extractEpubMetadataFromFileAsync(sourceAbsPath, {
          includeCover: true,
        });
        if (parsed?.cover && parsed.cover.bytes.byteLength > 0) {
          return sendImageBytes(parsed.cover.bytes);
        }
        return c.json({ error: 'No local cover found' }, 404);
      }
      if (!INBOX_AUDIO_MIME_TYPES[extname(sourceAbsPath).toLowerCase()]) {
        return c.json({ error: 'No local cover found' }, 404);
      }
      const embedded = await extractEmbeddedCoverBytes(sourceAbsPath, c.req.raw.signal);
      if (embedded && embedded.length > 0) {
        return sendImageBytes(embedded);
      }
      return c.json({ error: 'No local cover found' }, 404);
    }

    const rawTrackRel = (trackRelativePath ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (
      rawTrackRel &&
      !rawTrackRel.includes('\0') &&
      rawTrackRel.split('/')[0]?.toLowerCase() !== '.recycle-bin'
    ) {
      const trackAbsPath = resolvePathInsideRoot(inboxConfig.inboxPath, rawTrackRel, {
        strict: true,
      });
      if (
        trackAbsPath &&
        isRealPathInsideAnyRoot([inboxConfig.inboxPath], trackAbsPath) &&
        (!sourceStat.isDirectory() || isStrictlyInsideRoot(sourceAbsPath, trackAbsPath)) &&
        INBOX_AUDIO_MIME_TYPES[extname(trackAbsPath).toLowerCase()]
      ) {
        try {
          if (statSync(trackAbsPath).isFile()) {
            const embedded = await extractEmbeddedCoverBytes(trackAbsPath, c.req.raw.signal);
            if (embedded && embedded.length > 0) {
              return sendImageBytes(embedded);
            }
          }
        } catch {
          // fall through to 404
        }
      }
    }

    return c.json({ error: 'No local cover found' }, 404);
  });

  const getInboxFileMetadataRoute = createRoute({
    method: 'get',
    path: '/file-metadata',
    tags: ['Inbox'],
    summary:
      'Inspect embedded audio metadata, raw tags, and chapters for an inbox file (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        path: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: 'Embedded audio metadata and raw tags',
        content: { 'application/json': { schema: InboxFileMetadataResponseSchema } },
      },
      400: {
        description: 'Inbox not configured or invalid path',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Inbox file not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      500: {
        description: 'Failed to inspect audio file metadata',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getInboxFileMetadataRoute, async (c) => {
    const inboxConfig = getInboxConfig(deps.db, deps.config);
    const validation = await validateInboxPathAsync(
      deps.db,
      inboxConfig.inboxPath,
      protectedInboxDirs,
      { signal: c.req.raw.signal }
    );
    if (!validation.valid || !inboxConfig.inboxPath) {
      return c.json({ error: validation.error ?? 'Inbox folder is not configured' }, 400);
    }

    const { path: rawPath } = c.req.valid('query');
    const relPath = rawPath.replace(/^\/+/, '');
    if (
      !relPath ||
      relPath.includes('\0') ||
      relPath.split(/[\\/]/)[0]?.toLowerCase() === '.recycle-bin'
    ) {
      return c.json({ error: 'Invalid file path' }, 400);
    }

    const absPath = resolvePathInsideRoot(inboxConfig.inboxPath, relPath, { strict: true });
    if (!absPath || !isRealPathInsideAnyRoot([inboxConfig.inboxPath], absPath)) {
      return c.json({ error: 'Path is outside inbox' }, 400);
    }

    const ext = extname(absPath).toLowerCase();
    const isEbook = isEbookFilename(absPath);
    if (!INBOX_AUDIO_MIME_TYPES[ext] && !isEbook) {
      return c.json({ error: 'Unsupported audio or ebook file type' }, 400);
    }

    let fileStat: ReturnType<typeof statSync>;
    try {
      fileStat = statSync(absPath);
      if (!fileStat.isFile()) {
        return c.json({ error: 'Inbox file not found' }, 404);
      }
    } catch {
      return c.json({ error: 'Inbox file not found' }, 404);
    }

    if (isEbook) {
      const ebookFormat = detectEbookFormat({ filename: absPath });
      const parsed = await extractEpubMetadataFromFileAsync(absPath);
      if (!parsed) {
        return c.json(
          { error: `Failed to parse embedded ${ebookFormat.toUpperCase()} metadata` },
          500
        );
      }
      const sortedRawTags: Record<string, string> = {};
      if (parsed.rawTags) {
        for (const key of Object.keys(parsed.rawTags).sort((a, b) => a.localeCompare(b))) {
          const val = parsed.rawTags[key];
          if (val !== undefined) sortedRawTags[key] = val;
        }
      }
      return c.json(
        {
          relativePath: relPath,
          filename: basename(absPath),
          sizeBytes: fileStat.size,
          durationSec: 0,
          codec: ebookFormat,
          bitrate: null,
          channels: null,
          channelLayout: null,
          sampleRate: null,
          hasEmbeddedCover: Boolean(parsed.coverZipPath || parsed.coverHref),
          parsed: {
            title: parsed.title,
            subtitle: parsed.subtitle,
            album: parsed.title,
            artist: parsed.authors.join(', ') || null,
            albumArtist: parsed.authors.join(', ') || null,
            authors: parsed.authors,
            narrator: null,
            series: parsed.series,
            seriesIndex: parsed.seriesIndex,
            publisher: parsed.publisher,
            publishedYear: parsed.publishedYear,
            publishedDate: parsed.publishedDate,
            language: parsed.language,
            asin: parsed.asin,
            isbn: parsed.isbn,
            genres: parsed.genres,
            tags: [],
            description: parsed.description,
            trackNumber: null,
            discNumber: null,
            explicit: false,
            abridged: false,
          },
          chapters: [],
          rawTags: sortedRawTags,
        },
        200
      );
    }

    try {
      const probe = await probeAudioFileFast(absPath, c.req.raw.signal);
      const sortedRawTags: Record<string, string> = {};
      for (const key of Object.keys(probe.rawTags).sort((a, b) => a.localeCompare(b))) {
        const val = probe.rawTags[key];
        if (val !== undefined) sortedRawTags[key] = val;
      }

      return c.json(
        {
          relativePath: relPath,
          filename: basename(absPath),
          sizeBytes: fileStat.size,
          durationSec: probe.durationSec,
          codec: probe.codec,
          bitrate: probe.bitrate,
          channels: probe.channels ?? null,
          channelLayout: probe.channelLayout ?? null,
          sampleRate: probe.sampleRate ?? null,
          hasEmbeddedCover: probe.hasEmbeddedCover,
          parsed: {
            title: probe.title,
            subtitle: probe.subtitle,
            album: probe.album,
            artist: probe.artist,
            albumArtist: probe.albumArtist,
            narrator: probe.narrator,
            series: probe.series,
            seriesIndex: probe.seriesIndex,
            publisher: probe.publisher,
            publishedYear: probe.publishedYear,
            publishedDate: probe.publishedDate,
            language: probe.language,
            asin: probe.asin,
            isbn: probe.isbn,
            genres: probe.genres,
            tags: probe.tags,
            description: probe.description,
            trackNumber: probe.trackNumber,
            discNumber: probe.discNumber,
            explicit: probe.explicit,
            abridged: probe.abridged,
          },
          chapters: probe.chapters.map((ch) => ({
            index: ch.index,
            title: ch.title,
            startSec: ch.startSec,
            endSec: ch.endSec,
          })),
          rawTags: sortedRawTags,
        },
        200
      );
    } catch (err) {
      return c.json({ error: safeClientError(err, 'Failed to read embedded metadata') }, 500);
    }
  });
}
