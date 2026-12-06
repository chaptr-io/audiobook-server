import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  like,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { searchBookIdsFts } from '../db/fts';
import {
  bookAuthors,
  bookmarks,
  bookNarrators,
  bookSeries,
  books,
  chapters,
  libraries,
  type Progress,
  progress,
  tracks,
} from '../db/schema';
import {
  type AudibleBookMatch,
  type AudibleSearchAttemptInfo,
  enrichAudibleCandidates,
  fetchAudibleCoverImage,
  fetchRemoteImage,
  searchAudibleBooksWithMeta,
  searchAudibleCatalog,
} from '../lib/audible';
import {
  type AudibleMatchConfidenceDTO,
  type AudibleSearchQuery,
  buildQuickMatchSearchQueries,
  buildSuggestedSearchQueries,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
  toConfidenceDTO,
} from '../lib/audible-match';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { computeWeakEtag, isNotModified } from '../lib/etag';
import { extractAndResizeCover } from '../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshot,
  evaluateBookFileMetadataStatus,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
  inspectImageFile,
} from '../lib/image-info';
import { isBookMatched } from '../lib/match-status';
import { getMatchKey, searchExternalMetadataProvider } from '../lib/metadata-providers';
import { inspectBookMetadataSources } from '../lib/metadata-sources';
import {
  filterTranslatorAuthors,
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { naturalCompare } from '../lib/natural-sort';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  getAccessScopeEtagKey,
} from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import {
  buildBookCoverUrl,
  serializeBookSummary,
  serializeProgress,
  toCoverHashToken,
} from '../lib/serializers';
import { isStandaloneFileBook } from '../lib/series-folder';
import {
  readSidecarMetadata,
  resolveSidecarMetadataPath,
  syncCachedCoverMtime,
  writeSidecarCover,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { recordBookDiff } from '../services/book-history';
import { importFileMetadataForBook } from '../services/file-metadata-import';
import { getBookRootDir, getTrackRootDir } from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import {
  cleanupOrphanedEntities,
  compareSeriesSequence,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { registerBookChapterRoutes } from './book-chapters';
import { registerBookCoverRoutes } from './book-covers';
import { registerBookEmbedRoutes } from './book-embed';
import { registerBookFileRoutes } from './book-files';
import { registerBookHistoryRoutes } from './book-history';
import {
  AudibleBookMatchSchema,
  AudibleMatchConfidenceSchema,
  AudibleRegionSchema,
  AudibleSearchInfoSchema,
  BookDetailSchema,
  BookSummarySchema,
  DownloadCheckRequestSchema,
  DownloadCheckResponseSchema,
  EmbedJobSchema,
  ErrorSchema,
  MetadataProviderSchema,
  MetadataSourcesResponseSchema,
  SuggestedAudibleQuerySchema,
} from './schemas';

export { serializeBookSummary, serializeProgress };

const UpdateBookMetadataSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    subtitle: z.string().trim().max(500).nullable().optional(),
    author: z.string().trim().max(500).nullable().optional(),
    authors: z.array(z.string().trim().min(1).max(200)).optional(),
    narrator: z.string().trim().max(500).nullable().optional(),
    narrators: z.array(z.string().trim().min(1).max(200)).optional(),
    series: z.string().trim().max(500).nullable().optional(),
    seriesIndex: z.string().trim().max(64).nullable().optional(),
    seriesList: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(300),
          sequence: z.string().trim().max(64).nullable().optional(),
        })
      )
      .optional(),
    publisher: z.string().trim().max(300).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    publishedYear: z.number().int().min(1000).max(2999).nullable().optional(),
    publishedDate: z
      .string()
      .trim()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY-MM-DD or YYYY-MM format')
      .nullable()
      .optional(),
    genres: z.array(z.string().trim().min(1).max(120)).optional(),
    tags: z.array(z.string().trim().min(1).max(120)).optional(),
    language: z.string().trim().max(100).nullable().optional(),
    asin: z.string().trim().max(64).nullable().optional(),
    isbn: z.string().trim().max(64).nullable().optional(),
    explicit: z.boolean().optional(),
    abridged: z.boolean().optional(),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('UpdateBookMetadataRequest');

const ApplyAudibleMatchSchema = UpdateBookMetadataSchema.extend({
  coverUrl: z.string().url().max(2000).nullable().optional(),
  embedAudio: z.boolean().optional().default(false),
  excludeTranslators: z.boolean().optional(),
  source: MetadataProviderSchema.optional().default('audible'),
}).openapi('ApplyAudibleMatchRequest');

const audibleSearchRoute = createRoute({
  method: 'get',
  path: '/audible/search',
  tags: ['Books'],
  summary: 'Search Audible & Audnexus for audiobook metadata matches (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
    }),
  },
  responses: {
    200: {
      description: 'Audible match candidates',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(AudibleBookMatchSchema),
            searchInfo: AudibleSearchInfoSchema.optional(),
          }),
        },
      },
    },
    400: {
      description: 'Provide at least a title, author, or ASIN',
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
  },
});

const bookAudibleSearchRoute = createRoute({
  method: 'get',
  path: '/{id}/audible/search',
  tags: ['Books'],
  summary:
    'Book-aware Audible & Audnexus search with filename/folder cues, fallbacks, and unified confidence scoring (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      isbn: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
      provider: MetadataProviderSchema.optional().default('audible'),
      mode: z.enum(['auto', 'manual']).optional().default('auto'),
    }),
  },
  responses: {
    200: {
      description: 'Scored Audible match candidates and suggested search queries',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(AudibleBookMatchSchema),
            confidences: z.record(z.string(), AudibleMatchConfidenceSchema),
            suggestedQueries: z.array(SuggestedAudibleQuerySchema),
            searchInfo: AudibleSearchInfoSchema,
          }),
        },
      },
    },
    400: {
      description: 'Provide at least a title, author, or ASIN for manual search',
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const applyAudibleMatchRoute = createRoute({
  method: 'post',
  path: '/{id}/audible/apply',
  tags: ['Books'],
  summary:
    'Apply selected Audible metadata fields (and optional cover/sidecar/embed) to a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: ApplyAudibleMatchSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Applied Audible metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
            coverUpdated: z.boolean(),
            coverError: z.string().nullable(),
            embedJob: EmbedJobSchema.nullable(),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearBookMatchRoute = createRoute({
  method: 'delete',
  path: '/{id}/match',
  tags: ['Books'],
  summary: 'Clear match tracking status for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Cleared book match status',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listBooksRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Books'],
  summary: 'List audiobooks in the library',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      search: z.string().trim().optional(),
      author: z.string().trim().optional(),
      authorId: z.string().uuid().optional(),
      narratorId: z.string().uuid().optional(),
      seriesId: z.string().uuid().optional(),
      tag: z.string().trim().optional(),
      genre: z.string().trim().optional(),
      matched: z.enum(['true', 'false']).optional(),
      organized: z.enum(['true', 'false']).optional(),
      fileMetadataSync: z.enum(['synced', 'out_of_sync', 'unchecked']).optional(),
      sort: z
        .enum(['title', 'author', 'series', 'recent', 'duration', 'duration_asc', 'relevance'])
        .optional(),
      includeMissing: z.enum(['true', 'false']).optional().default('false'),
      compact: z.enum(['true', 'false']).optional().default('false'),
      includeOrgStatus: z.enum(['true', 'false']).optional().default('true'),
      limit: z.coerce.number().int().min(1).max(5000).optional().default(50),
      offset: z.coerce.number().int().min(0).optional().default(0),
    }),
  },
  responses: {
    200: {
      description: 'Paginated list of books with current user progress',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int(),
            limit: z.number().int(),
            offset: z.number().int(),
            items: z.array(BookSummarySchema),
          }),
        },
      },
    },
    304: { description: 'Not Modified' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const orgStatusRoute = createRoute({
  method: 'get',
  path: '/org-status',
  tags: ['Books'],
  summary: 'Get organization status map for books in a library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      includeMissing: z.enum(['true', 'false']).optional().default('false'),
    }),
  },
  responses: {
    200: {
      description: 'Map of book ID to organization status',
      content: {
        'application/json': {
          schema: z.object({
            statuses: z.record(z.string(), z.boolean()),
          }),
        },
      },
    },
    304: { description: 'Not Modified' },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Forbidden',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const downloadCheckRoute = createRoute({
  method: 'post',
  path: '/download-check',
  tags: ['Books'],
  summary: 'Batch check status and track fingerprints for locally downloaded audiobooks',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: DownloadCheckRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Status and track digests keyed by bookId',
      content: { 'application/json': { schema: DownloadCheckResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Get audiobook details including tracks, chapters, and user progress',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Book detail',
      content: { 'application/json': { schema: BookDetailSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateBookRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Update book metadata and optionally write sidecar metadata.json (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpdateBookMetadataSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated book metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getMetadataSourcesRoute = createRoute({
  method: 'get',
  path: '/{id}/metadata-sources',
  tags: ['Books'],
  summary:
    'Inspect live metadata across Database, metadata.json sidecar, and embedded audio file tags (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      trackId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Metadata snapshots from database, metadata.json, and audio file',
      content: {
        'application/json': {
          schema: MetadataSourcesResponseSchema,
        },
      },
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getMetadataSourceCoverRoute = createRoute({
  method: 'get',
  path: '/{id}/metadata-sources/cover',
  tags: ['Books'],
  summary:
    'Stream the raw cover image directly from database cache, sidecar cover file, or embedded audio file (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      source: z.enum(['database', 'sidecar', 'file']),
      trackId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Cover image bytes',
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
      description: 'Book or cover not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importMetadataSourceRoute = createRoute({
  method: 'post',
  path: '/{id}/metadata-sources/import',
  tags: ['Books'],
  summary:
    'Overwrite database metadata (and optionally cached cover / sidecar metadata.json) from metadata.json or embedded audio file tags (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              source: z.enum(['sidecar', 'file']),
              trackId: z.string().uuid().optional(),
              importCover: z.boolean().optional().default(true),
              writeSidecar: z.boolean().optional().default(false),
            })
            .openapi('ImportMetadataSourceRequest'),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Database metadata overwritten from selected source',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            coverUpdated: z.boolean(),
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Selected metadata source is missing or unreadable',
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
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createBookRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(listBooksRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const includeMissing = query.includeMissing === 'true' && auth.role === 'admin';
    const omitDescription = query.compact === 'true';
    const scope = buildAccessibleBooksConditions(auth, query.libraryId);

    const bookStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '', maxCreatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${books.updatedAt}), '')`,
            maxCreatedAt: sql<string>`coalesce(max(${books.createdAt}), '')`,
          })
          .from(books)
          .where(scope.conditions.length > 0 ? and(...scope.conditions) : undefined)
          .get();

    const progressStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .get();

    const libStamp =
      auth.role === 'admin'
        ? deps.db
            .select({
              count: sql<number>`count(*)`,
              maxUpdatedAt: sql<string>`coalesce(max(${libraries.updatedAt}), '')`,
            })
            .from(libraries)
            .get()
        : null;

    const etag = computeWeakEtag([
      'books-v1',
      auth.userId,
      getAccessScopeEtagKey(auth),
      query.libraryId,
      query.search,
      query.author,
      query.authorId,
      query.narratorId,
      query.seriesId,
      query.tag,
      query.genre,
      query.matched,
      query.organized,
      query.fileMetadataSync,
      query.sort,
      includeMissing,
      omitDescription,
      query.includeOrgStatus,
      query.limit,
      query.offset,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      bookStamp?.maxCreatedAt ?? '',
      progressStamp?.count ?? 0,
      progressStamp?.maxUpdatedAt ?? '',
      libStamp?.count ?? 0,
      libStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
    }

    // Apply relational entity filters (authorId / narratorId / seriesId)
    let allowedBookIds: Set<string> | null = null;
    const intersectIds = (ids: string[]) => {
      if (allowedBookIds === null) {
        allowedBookIds = new Set(ids);
      } else {
        const next = new Set<string>();
        for (const id of ids) {
          if (allowedBookIds.has(id)) next.add(id);
        }
        allowedBookIds = next;
      }
    };

    if (query.authorId) {
      const rows = deps.db
        .select({ bookId: bookAuthors.bookId })
        .from(bookAuthors)
        .where(eq(bookAuthors.authorId, query.authorId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }
    if (query.narratorId) {
      const rows = deps.db
        .select({ bookId: bookNarrators.bookId })
        .from(bookNarrators)
        .where(eq(bookNarrators.narratorId, query.narratorId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }
    if (query.seriesId) {
      const rows = deps.db
        .select({ bookId: bookSeries.bookId })
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, query.seriesId))
        .all();
      intersectIds(rows.map((r) => r.bookId));
    }

    if (allowedBookIds !== null && (allowedBookIds as Set<string>).size === 0) {
      return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
    }

    const conditions: Array<SQL<unknown> | undefined> = [...scope.conditions];
    if (!includeMissing) {
      conditions.push(isNull(books.missingAt));
    }
    if (allowedBookIds !== null) {
      conditions.push(inArray(books.id, Array.from(allowedBookIds)));
    }
    let ftsRankMap: Map<string, number> | null = null;
    if (query.search) {
      const ftsIds = searchBookIdsFts(deps.sqlite, query.search, {
        libraryId: query.libraryId,
        includeMissing,
      });
      if (ftsIds !== null) {
        if (ftsIds.length === 0) {
          return c.json({ total: 0, limit: query.limit, offset: query.offset, items: [] }, 200);
        }
        ftsRankMap = new Map(ftsIds.map((id, idx) => [id, idx]));
        conditions.push(inArray(books.id, ftsIds));
      } else {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            like(books.title, pattern),
            like(books.subtitle, pattern),
            like(books.author, pattern),
            like(books.narrator, pattern),
            like(books.series, pattern),
            like(books.publisher, pattern),
            like(books.description, pattern),
            like(books.genresJson, pattern),
            like(books.tagsJson, pattern),
            like(books.asin, pattern),
            like(books.isbn, pattern)
          )
        );
      }
    }
    if (query.author) {
      conditions.push(like(books.author, `%${query.author}%`));
    }

    const effectiveSort = query.sort ?? (query.search ? 'relevance' : 'title');
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const orderBy =
      effectiveSort === 'recent'
        ? desc(books.createdAt)
        : effectiveSort === 'duration'
          ? desc(books.durationSec)
          : effectiveSort === 'duration_asc'
            ? asc(books.durationSec)
            : effectiveSort === 'author'
              ? asc(books.author)
              : asc(books.title);

    const selectCompactColumns = omitDescription && query.fileMetadataSync === undefined;
    const { description: _omitDescriptionCol, ...compactBookColumns } = getTableColumns(books);
    const canPaginateInSql =
      effectiveSort !== 'relevance' &&
      effectiveSort !== 'series' &&
      !query.tag &&
      !query.genre &&
      query.matched === undefined &&
      query.organized === undefined &&
      query.fileMetadataSync === undefined;

    let total: number;
    let paged: Array<typeof books.$inferSelect>;
    let orgStatusMap: Map<string, boolean> | null = null;
    let preloadedRelMap: ReturnType<typeof loadBookRelationsMap> | null = null;

    if (canPaginateInSql) {
      total =
        deps.db.select({ count: sql<number>`count(*)` }).from(books).where(whereClause).get()
          ?.count ?? 0;
      if (total === 0 || query.offset >= total) {
        return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
      }
      paged = selectCompactColumns
        ? deps.db
            .select({ ...compactBookColumns, description: sql<string | null>`null` })
            .from(books)
            .where(whereClause)
            .orderBy(orderBy, asc(books.title))
            .limit(query.limit)
            .offset(query.offset)
            .all()
        : deps.db
            .select()
            .from(books)
            .where(whereClause)
            .orderBy(orderBy, asc(books.title))
            .limit(query.limit)
            .offset(query.offset)
            .all();
    } else {
      let allMatched = selectCompactColumns
        ? deps.db
            .select({ ...compactBookColumns, description: sql<string | null>`null` })
            .from(books)
            .where(whereClause)
            .orderBy(orderBy, asc(books.title))
            .all()
        : deps.db.select().from(books).where(whereClause).orderBy(orderBy, asc(books.title)).all();

      if (effectiveSort === 'relevance' && ftsRankMap) {
        allMatched.sort(
          (a, b) =>
            (ftsRankMap!.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (ftsRankMap!.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        );
      } else if (effectiveSort === 'series') {
        allMatched.sort((a, b) => {
          const seriesA = a.series?.trim() || null;
          const seriesB = b.series?.trim() || null;
          if (!seriesA && !seriesB) return naturalCompare(a.title, b.title);
          if (!seriesA) return 1;
          if (!seriesB) return -1;

          const seriesCmp = naturalCompare(seriesA, seriesB);
          if (seriesCmp !== 0) return seriesCmp;

          return compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
        });
      }

      if (query.tag) {
        const targetTag = query.tag.toLowerCase();
        allMatched = allMatched.filter((b) =>
          parseStringListJson(b.tagsJson).some((t) => t.toLowerCase() === targetTag)
        );
      }
      if (query.genre) {
        const targetGenre = query.genre.toLowerCase();
        allMatched = allMatched.filter((b) =>
          parseStringListJson(b.genresJson).some((g) => g.toLowerCase() === targetGenre)
        );
      }
      if (query.matched !== undefined) {
        const wantMatched = query.matched === 'true';
        allMatched = allMatched.filter((b) => isBookMatched(b) === wantMatched);
      }

      if (query.organized !== undefined) {
        const wantOrganized = query.organized === 'true';
        orgStatusMap = evaluateBooksOrganizationStatus(deps.db, allMatched);
        allMatched = allMatched.filter((b) => (orgStatusMap!.get(b.id) ?? false) === wantOrganized);
      }

      if (query.fileMetadataSync !== undefined) {
        preloadedRelMap = loadBookRelationsMap(
          deps.db,
          allMatched.map((b) => b.id)
        );
        allMatched = allMatched.filter((b) => {
          const status = evaluateBookFileMetadataStatus(b, preloadedRelMap!.get(b.id));
          if (query.fileMetadataSync === 'synced') return status.synced === true;
          if (query.fileMetadataSync === 'out_of_sync') return status.synced === false;
          return status.synced === null;
        });
      }

      total = allMatched.length;
      paged = allMatched.slice(query.offset, query.offset + query.limit);
    }
    if (paged.length === 0) {
      return c.json({ total, limit: query.limit, offset: query.offset, items: [] }, 200);
    }
    const pagedIds = paged.map((b) => b.id);

    const relMap = preloadedRelMap ?? loadBookRelationsMap(deps.db, pagedIds);
    const shouldIncludeOrgStatus = query.includeOrgStatus !== 'false';
    if (orgStatusMap === null && auth.role === 'admin' && shouldIncludeOrgStatus) {
      orgStatusMap = evaluateBooksOrganizationStatus(deps.db, paged, relMap);
    }
    const userProgressRows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, pagedIds)))
      .all();
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) {
      progressByBook.set(p.bookId, p);
    }
    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      paged.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        total,
        limit: query.limit,
        offset: query.offset,
        items: paged.map((b) =>
          serializeBookSummary(
            b,
            progressByBook.get(b.id),
            relMap.get(b.id),
            orgStatusMap?.get(b.id) ?? null,
            undefined,
            {
              ...(omitDescription ? { omitDescription: true } : {}),
              trackOffsetSec: trackOffsets.get(b.id) ?? 0,
            }
          )
        ),
      },
      200
    );
  });

  router.use('/org-status', requireAdmin);

  router.openapi(orgStatusRoute, (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const includeMissing = query.includeMissing === 'true';
    const scope = buildAccessibleBooksConditions(auth, query.libraryId);

    const bookStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '', maxCreatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${books.updatedAt}), '')`,
            maxCreatedAt: sql<string>`coalesce(max(${books.createdAt}), '')`,
          })
          .from(books)
          .where(scope.conditions.length > 0 ? and(...scope.conditions) : undefined)
          .get();

    const libStamp = deps.db
      .select({
        count: sql<number>`count(*)`,
        maxUpdatedAt: sql<string>`coalesce(max(${libraries.updatedAt}), '')`,
      })
      .from(libraries)
      .get();

    const etag = computeWeakEtag([
      'books-org-status-v1',
      getAccessScopeEtagKey(auth),
      query.libraryId,
      includeMissing,
      bookStamp?.count ?? 0,
      bookStamp?.maxUpdatedAt ?? '',
      bookStamp?.maxCreatedAt ?? '',
      libStamp?.count ?? 0,
      libStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    if (scope.impossible) {
      return c.json({ statuses: {} }, 200);
    }

    const conditions: Array<SQL<unknown> | undefined> = [...scope.conditions];
    if (!includeMissing) {
      conditions.push(isNull(books.missingAt));
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const { description: _omitDescriptionCol, ...compactBookColumns } = getTableColumns(books);
    const targetBooks = deps.db
      .select({ ...compactBookColumns, description: sql<string | null>`null` })
      .from(books)
      .where(whereClause)
      .all();

    const statusMap = evaluateBooksOrganizationStatus(deps.db, targetBooks);
    const statuses: Record<string, boolean> = {};
    for (const [bookId, isOrg] of statusMap.entries()) {
      statuses[bookId] = isOrg;
    }
    return c.json({ statuses }, 200);
  });

  router.use('/audible/*', requireAdmin);

  router.openapi(audibleSearchRoute, async (c) => {
    const query = c.req.valid('query');
    if (!query.title && !query.author && !query.asin) {
      return c.json({ error: 'Provide at least a title, author, or ASIN to search Audible' }, 400);
    }

    const res = await searchAudibleBooksWithMeta(
      {
        title: query.title,
        author: query.author,
        asin: query.asin,
        region: query.region,
      },
      deps.fetchFn ?? fetch
    );

    return c.json(
      {
        items: res.items,
        searchInfo: {
          appliedTitle: res.info.appliedTitle,
          appliedAuthor: res.info.appliedAuthor,
          mode: res.info.mode,
          fallbackUsed: res.info.fallbackUsed,
          note: res.info.note,
          attempts: res.info.attempts,
        },
      },
      200
    );
  });

  router.openapi(downloadCheckRoute, (c) => {
    const auth = c.get('auth');
    const { bookIds } = c.req.valid('json');
    const uniqueIds = Array.from(new Set(bookIds));
    if (uniqueIds.length === 0) {
      return c.json({ items: {} }, 200);
    }

    const bookRows = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();
    const bookById = new Map(bookRows.map((b) => [b.id, b]));

    const activeTrackRows = deps.db
      .select({
        id: tracks.id,
        bookId: tracks.bookId,
        fingerprint: tracks.fingerprint,
        sizeBytes: tracks.sizeBytes,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(inArray(tracks.bookId, uniqueIds), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const tracksByBookId = new Map<
      string,
      Array<{
        id: string;
        fingerprint: string;
        sizeBytes: number;
        durationSec: number;
      }>
    >();
    for (const t of activeTrackRows) {
      const list = tracksByBookId.get(t.bookId) ?? [];
      list.push({
        id: t.id,
        fingerprint: t.fingerprint,
        sizeBytes: t.sizeBytes,
        durationSec: t.durationSec,
      });
      tracksByBookId.set(t.bookId, list);
    }

    const items: Record<
      string,
      {
        status: 'ok' | 'missing';
        updatedAt: string | null;
        coverUrl: string | null;
        title: string | null;
        author: string | null;
        durationSec: number;
        tracks: Array<{
          id: string;
          fingerprint: string;
          sizeBytes: number;
          durationSec: number;
        }>;
      }
    > = {};

    for (const id of uniqueIds) {
      const book = bookById.get(id);
      const bookTracks = tracksByBookId.get(id) ?? [];
      if (
        !book ||
        book.missingAt !== null ||
        !canAccessBook(auth, book) ||
        bookTracks.length === 0
      ) {
        items[id] = {
          status: 'missing',
          updatedAt: null,
          coverUrl: null,
          title: null,
          author: null,
          durationSec: 0,
          tracks: [],
        };
      } else {
        items[id] = {
          status: 'ok',
          updatedAt: book.updatedAt,
          coverUrl: buildBookCoverUrl(book.id, book.coverPath, book.coverHash, book.updatedAt),
          title: book.title,
          author: book.author,
          durationSec: book.durationSec,
          tracks: bookTracks,
        };
      }
    }

    return c.json({ items }, 200);
  });

  // Register cover routes before parameterized `/{id}` so static `/series-collage`
  // is not captured by `GET /{id}` UUID validation.
  registerBookCoverRoutes(router, deps);

  router.openapi(getBookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');

    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && !isAdmin)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allowTrashedTracks = book.trashedAt !== null && book.trashedFilesMoved && isAdmin;
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(
        allowTrashedTracks
          ? eq(tracks.bookId, book.id)
          : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
      )
      .orderBy(asc(tracks.trackIndex))
      .all();

    const trackOrderById = new Map(bookTracks.map((t) => [t.id, t.trackIndex]));
    const bookChapters = deps.db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, book.id))
      .orderBy(asc(chapters.chapterIndex))
      .all()
      .sort((a, b) => {
        const trackDiff =
          (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
          (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
        return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
      });

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
      .get();

    const userBookmarks = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, book.id)))
      .orderBy(asc(bookmarks.timeSec), asc(bookmarks.createdAt))
      .all();

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const orgStatusMap = evaluateBooksOrganizationStatus(deps.db, [book], relMap);
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const baseAudiobooksDir = bookRootDir === '/' ? '/' : bookRootDir.replace(/\/+$/, '');
    const cleanedBookRelPath = book.relativePath.replace(/^\/+/, '');
    const bookFullPath = cleanedBookRelPath
      ? baseAudiobooksDir === '/'
        ? `/${cleanedBookRelPath}`
        : `${baseAudiobooksDir}/${cleanedBookRelPath}`
      : baseAudiobooksDir;
    const pathKind: 'folder' | 'file' = isStandaloneFileBook(book.relativePath, {
      trackRelativePaths: bookTracks.map((t) => t.relativePath),
      ...(bookTracks.length === 0 ? { absBookPath: resolve(bookRootDir, book.relativePath) } : {}),
    })
      ? 'file'
      : 'folder';

    let detailTrackOffsetSec = 0;
    if (userProgress?.trackId) {
      for (const t of bookTracks) {
        if (t.id === userProgress.trackId) break;
        detailTrackOffsetSec += Math.max(0, t.durationSec || 0);
      }
    }

    return c.json(
      {
        ...serializeBookSummary(
          book,
          userProgress,
          relMap.get(book.id),
          orgStatusMap.get(book.id) ?? null,
          undefined,
          { trackOffsetSec: detailTrackOffsetSec }
        ),
        folderId: book.folderId,
        folderFullPath: baseAudiobooksDir,
        relativePath: book.relativePath,
        fullPath: bookFullPath,
        pathKind,
        tracks: bookTracks.map((t) => ({
          id: t.id,
          bookId: t.bookId,
          filename: t.filename,
          relativePath: t.relativePath,
          fullPath: `${baseAudiobooksDir}/${t.relativePath.replace(/^\/+/, '')}`,
          title: t.title,
          trackIndex: t.trackIndex,
          discNumber: t.discNumber,
          trackNumber: t.trackNumber,
          durationSec: t.durationSec,
          sizeBytes: t.sizeBytes,
          mimeType: t.mimeType,
          codec: t.codec,
          bitrate: t.bitrate,
          fingerprint: t.fingerprint,
          streamUrl: `/api/tracks/${t.id}/stream`,
          downloadUrl: `/api/tracks/${t.id}/download`,
        })),
        chapters: bookChapters.map((ch) => ({
          id: ch.id,
          bookId: ch.bookId,
          trackId: ch.trackId,
          chapterIndex: ch.chapterIndex,
          title: ch.title,
          startSec: ch.startSec,
          endSec: ch.endSec,
        })),
        bookmarks: userBookmarks.map((bm) => ({
          id: bm.id,
          bookId: bm.bookId,
          trackId: bm.trackId,
          positionSec: bm.positionSec,
          timeSec: bm.timeSec,
          title: bm.title,
          createdAt: bm.createdAt,
          updatedAt: bm.updatedAt,
        })),
      },
      200
    );
  });

  router.use('/:id', async (c, next) => {
    if (c.req.method === 'PATCH') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(updateBookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const nextAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : existingRel && existingRel.authors.length > 0
            ? existingRel.authors.map((a) => a.name)
            : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let summaries = {
      authorSummary: existing.author,
      narratorSummary: existing.narrator,
      seriesSummary: existing.series,
      seriesIndexSummary: existing.seriesIndex,
    };

    // Normalize publishedDate / publishedYear together
    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    const tx = deps.sqlite.transaction(() => {
      summaries = syncBookRelations(
        deps.db,
        id,
        {
          authors: nextAuthors,
          narrators: nextNarrators,
          series: nextSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (body.title !== undefined || body.asin !== undefined) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: updatedBook.matchedSource,
          matchedMethod: updatedBook.matchedMethod,
          matchedAt: updatedBook.matchedAt,
        });
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });

  router.use('/:id/match', requireAdmin);

  router.openapi(clearBookMatchRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { writeSidecar } = c.req.valid('query');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        matchedSource: null,
        matchedMethod: null,
        matchedAt: null,
        updatedAt: nowIso,
      })
      .where(eq(books.id, id))
      .run();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      summary: 'Cleared metadata match',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (writeSidecar === 'true') {
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath && existsSync(sidecarPath)) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: null,
          matchedMethod: null,
          matchedAt: null,
        });
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });

  registerBookEmbedRoutes(router, deps);
  registerBookChapterRoutes(router, deps);
  registerBookFileRoutes(router, deps);

  router.use('/:id/metadata-sources', requireAdmin);
  router.use('/:id/metadata-sources/*', requireAdmin);

  router.openapi(getMetadataSourcesRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { trackId } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();

    const selectedTrack =
      (trackId ? bookTracks.find((t) => t.id === trackId) : undefined) ?? bookTracks[0] ?? null;

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);

    const sources = await inspectBookMetadataSources({
      audiobooksDir: bookRootDir,
      coversDir: deps.config.coversDir,
      book,
      relations: relMap.get(book.id),
      track: selectedTrack,
    });

    // Transparently refresh cached primary-track file metadata snapshot & backfill missing coverHash
    const isPrimaryTrack =
      selectedTrack !== null &&
      bookTracks[0] !== undefined &&
      selectedTrack.id === bookTracks[0].id;
    if (isPrimaryTrack && sources.file.exists && sources.file.metadata) {
      const snapshot = buildCachedFileMetadataSnapshot({
        track: selectedTrack,
        metadata: sources.file.metadata,
        cover: sources.file.cover,
      });
      const patch: Partial<typeof books.$inferInsert> = {
        fileMetadataJson: serializeCachedFileMetadataSnapshot(snapshot),
      };
      if (book.coverPath && !book.coverHash && sources.databaseCover?.sha256) {
        patch.coverHash = toCoverHashToken(sources.databaseCover.sha256);
      }
      deps.db.update(books).set(patch).where(eq(books.id, book.id)).run();
    }

    return c.json(sources, 200);
  });

  router.openapi(getMetadataSourceCoverRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { source, trackId } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (source === 'database') {
      if (!book.coverPath) return c.json({ error: 'Database cover not found' }, 404);
      const absPath = join(deps.config.coversDir, book.coverPath);
      if (!existsSync(absPath)) return c.json({ error: 'Database cover missing on disk' }, 404);
      const file = Bun.file(absPath);
      const meta = inspectImageFile(absPath);
      return new Response(file, {
        status: 200,
        headers: {
          'Content-Type': meta?.mimeType ?? book.coverMime ?? 'image/jpeg',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (source === 'sidecar') {
      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      const sidecarAbs = findExistingSidecarCoverPath(bookRootDir, book.relativePath);
      if (!sidecarAbs || !existsSync(sidecarAbs)) {
        return c.json({ error: 'Sidecar cover not found' }, 404);
      }
      const file = Bun.file(sidecarAbs);
      const meta = inspectImageFile(sidecarAbs);
      return new Response(file, {
        status: 200,
        headers: {
          'Content-Type': meta?.mimeType ?? 'image/jpeg',
          'Cache-Control': 'no-store',
        },
      });
    }

    // source === 'file'
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const selectedTrack =
      (trackId ? bookTracks.find((t) => t.id === trackId) : undefined) ?? bookTracks[0] ?? null;
    if (!selectedTrack) {
      return c.json({ error: 'Audio track not found' }, 404);
    }

    const root = resolve(getTrackRootDir(deps.db, deps.config, selectedTrack));
    const absTrackPath = resolve(root, selectedTrack.relativePath);
    if (
      (absTrackPath !== root && !absTrackPath.startsWith(root + sep)) ||
      !existsSync(absTrackPath)
    ) {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    const bytes = await extractEmbeddedCoverBytes(absTrackPath);
    if (!bytes || bytes.byteLength === 0) {
      return c.json({ error: 'No embedded cover found in audio file' }, 404);
    }
    const meta = inspectImageBytes(bytes);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': meta.mimeType ?? 'image/jpeg',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  });

  router.openapi(importMetadataSourceRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (body.source === 'file') {
      const result = await importFileMetadataForBook({
        db: deps.db,
        sqlite: deps.sqlite,
        config: deps.config,
        book,
        options: {
          trackId: body.trackId,
          importCover: body.importCover,
          writeSidecar: body.writeSidecar,
        },
      });

      if (!result.ok) {
        return c.json(
          { error: result.error ?? 'Failed to import embedded audio file metadata' },
          400
        );
      }

      const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
      const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);
      const userProgress = deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
        .get();

      deps.events.emitLibraryUpdated(result.coverUpdated ? 'cover_updated' : 'book_updated', id);

      const orgStatusMap = evaluateBooksOrganizationStatus(
        deps.db,
        [updatedBook],
        updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
      );

      return c.json(
        {
          book: serializeBookSummary(
            updatedBook,
            userProgress,
            updatedRel,
            orgStatusMap.get(updatedBook.id) ?? null
          ),
          coverUpdated: result.coverUpdated,
          sidecarWritten: result.sidecarWritten,
        },
        200
      );
    }

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const sources = await inspectBookMetadataSources({
      audiobooksDir: bookRootDir,
      coversDir: deps.config.coversDir,
      book,
      relations: relMap.get(book.id),
      track: null,
    });

    const targetSnapshot = sources.sidecar.metadata;
    if (!targetSnapshot) {
      const reason = sources.sidecar.error ?? 'metadata.json not found for this book';
      return c.json({ error: reason }, 400);
    }

    const parsedSeries: SeriesEntryInput[] = targetSnapshot.series.map((raw) => {
      const m = raw.match(/^(.+?)\s+#([^#\s]+)$/);
      if (m?.[1] && m[2]) {
        return { name: m[1].trim(), sequence: m[2].trim() };
      }
      return { name: raw.trim(), sequence: null };
    });

    const sidecarPathForImport = resolveSidecarMetadataPath(bookRootDir, book.relativePath);
    const rawSidecarForImport = sidecarPathForImport
      ? readSidecarMetadata(sidecarPathForImport)
      : null;
    const hasSidecarMatch = Boolean(
      rawSidecarForImport &&
        (rawSidecarForImport.matchedSource !== undefined ||
          rawSidecarForImport.matchedAt !== undefined)
    );

    const nowIso = new Date().toISOString();
    const tx = deps.sqlite.transaction(() => {
      const summaries = syncBookRelations(
        deps.db,
        id,
        {
          authors: targetSnapshot.authors,
          narrators: targetSnapshot.narrators,
          series: parsedSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );

      deps.db
        .update(books)
        .set({
          title: targetSnapshot.title || book.title,
          subtitle: targetSnapshot.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: targetSnapshot.publisher,
          description: targetSnapshot.description,
          publishedYear: targetSnapshot.publishedYear,
          publishedDate: targetSnapshot.publishedDate,
          genresJson: serializeStringListJson(normalizeStringList(targetSnapshot.genres)),
          tagsJson: serializeStringListJson(normalizeStringList(targetSnapshot.tags)),
          language: targetSnapshot.language,
          asin: targetSnapshot.asin,
          isbn: targetSnapshot.isbn,
          explicit: Boolean(targetSnapshot.explicit),
          abridged: Boolean(targetSnapshot.abridged),
          matchedSource: hasSidecarMatch
            ? (rawSidecarForImport?.matchedSource ?? null)
            : book.matchedSource,
          matchedMethod: hasSidecarMatch
            ? (rawSidecarForImport?.matchedMethod ?? null)
            : book.matchedMethod,
          matchedAt: hasSidecarMatch ? (rawSidecarForImport?.matchedAt ?? null) : book.matchedAt,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      reconcileBookSeriesAudibleMissing(deps.db, id);

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    let coverUpdated = false;
    if (body.importCover) {
      const coverFilename = `${id}.jpg`;
      const cachedCoverPath = join(deps.config.coversDir, coverFilename);
      let sourceCoverInput: string | null = null;

      const sidecarCover = findExistingSidecarCoverPath(bookRootDir, book.relativePath);
      if (sidecarCover && existsSync(sidecarCover)) {
        sourceCoverInput = sidecarCover;
      }

      if (sourceCoverInput) {
        const ok = await extractAndResizeCover(sourceCoverInput, cachedCoverPath);
        if (ok) {
          syncCachedCoverMtime(cachedCoverPath, sourceCoverInput);
          invalidateCoverThumbnail(deps.config.coversDir, id);
          const cachedMeta = inspectImageFile(cachedCoverPath);
          const coverHash = toCoverHashToken(cachedMeta?.sha256);
          deps.db
            .update(books)
            .set({
              coverPath: coverFilename,
              coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
              coverHash,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(books.id, id))
            .run();
          coverUpdated = true;
        }
      }
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: book,
      after: updatedBook,
      action: 'import_file_metadata',
      source: 'file_import',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated(coverUpdated ? 'cover_updated' : 'book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        coverUpdated,
        sidecarWritten: false,
      },
      200
    );
  });

  router.use('/:id/audible/*', requireAdmin);

  router.openapi(bookAudibleSearchRoute, async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const existingAuthors =
      existingRel && existingRel.authors.length > 0
        ? existingRel.authors.map((a) => a.name)
        : splitNames(book.author);
    const existingNarrators =
      existingRel && existingRel.narrators.length > 0
        ? existingRel.narrators.map((n) => n.name)
        : splitNames(book.narrator);
    const existingSeries =
      existingRel && existingRel.seriesList.length > 0
        ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
        : book.series
          ? [{ name: book.series, sequence: book.seriesIndex }]
          : [];

    const bookTracks = deps.db
      .select({ filename: tracks.filename })
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const trackFilenames = bookTracks.map((t) => t.filename);

    const matchInput: QuickMatchBookInput = {
      title: book.title,
      subtitle: book.subtitle,
      author: book.author,
      authors: existingAuthors,
      narrator: book.narrator,
      narrators: existingNarrators,
      series: book.series,
      seriesIndex: book.seriesIndex,
      seriesList: existingSeries,
      publishedYear: book.publishedYear,
      durationSec: book.durationSec,
      asin: book.asin,
      relativePath: book.relativePath,
      primaryTrackFilename: trackFilenames[0] ?? null,
      trackFilenames,
    };

    const suggestedQueries = buildSuggestedSearchQueries(matchInput);
    const fetchFn = deps.fetchFn ?? fetch;

    const scoreAndSort = (candidates: AudibleBookMatch[]) => {
      const scored = candidates.map((item) => ({
        item,
        scored: scoreAudibleCandidate(matchInput, item),
      }));
      scored.sort((a, b) => {
        if (b.scored.confidencePercent !== a.scored.confidencePercent) {
          return b.scored.confidencePercent - a.scored.confidencePercent;
        }
        return b.scored.score - a.scored.score;
      });
      const confidences: Record<string, AudibleMatchConfidenceDTO> = {};
      for (const entry of scored) {
        confidences[getMatchKey(entry.item)] = toConfidenceDTO(entry.scored);
      }
      return {
        items: scored.map((s) => s.item),
        confidences,
      };
    };

    if (query.provider !== 'audible') {
      const effectiveTitle =
        query.title ||
        (query.mode === 'auto' ? (suggestedQueries[0]?.title ?? book.title) : undefined);
      const effectiveAuthor =
        query.author ||
        (query.mode === 'auto'
          ? (suggestedQueries[0]?.author ?? existingAuthors[0] ?? book.author ?? undefined)
          : undefined);
      const effectiveIsbn =
        query.isbn || (query.mode === 'auto' ? (book.isbn ?? undefined) : undefined);

      if (!effectiveTitle && !effectiveAuthor && !effectiveIsbn) {
        return c.json({ error: 'Provide at least a title, author, or ISBN to search' }, 400);
      }

      let rawItems: AudibleBookMatch[];
      try {
        rawItems = await searchExternalMetadataProvider(query.provider, {
          title: effectiveTitle,
          author: effectiveAuthor,
          isbn: effectiveIsbn,
          region: query.region,
          limit: 12,
          fetchFn,
        });
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'External metadata search failed' },
          400
        );
      }
      const ranked = scoreAndSort(rawItems);
      return c.json(
        {
          items: ranked.items,
          confidences: ranked.confidences,
          suggestedQueries,
          searchInfo: {
            appliedTitle: effectiveTitle ?? '',
            appliedAuthor: effectiveAuthor ?? '',
            mode: 'title' as const,
            fallbackUsed: false,
            note: null,
            attempts: 1,
          },
        },
        200
      );
    }

    // Manual mode: honor explicit user inputs with query hygiene & fallback cascade
    if (query.mode === 'manual') {
      if (!query.title && !query.author && !query.asin) {
        return c.json(
          { error: 'Provide at least a title, author, or ASIN to search Audible' },
          400
        );
      }
      const res = await searchAudibleBooksWithMeta(
        {
          title: query.title,
          author: query.author,
          asin: query.asin,
          region: query.region,
          numResults: 10,
        },
        fetchFn
      );
      const ranked = scoreAndSort(res.items);
      return c.json(
        {
          items: ranked.items,
          confidences: ranked.confidences,
          suggestedQueries,
          searchInfo: {
            appliedTitle: res.info.appliedTitle,
            appliedAuthor: res.info.appliedAuthor,
            mode: res.info.mode,
            fallbackUsed: res.info.fallbackUsed,
            note: res.info.note,
            attempts: res.info.attempts,
          },
        },
        200
      );
    }

    // Auto mode: smart book-aware search using DB metadata + filename/folder cues
    const directAsin = (query.asin?.trim() || book.asin?.trim() || '').toUpperCase();
    if (directAsin && /^[A-Z0-9]{10}$/.test(directAsin)) {
      const asinRes = await searchAudibleBooksWithMeta(
        { asin: directAsin, region: query.region },
        fetchFn
      );
      if (asinRes.items.length > 0) {
        const ranked = scoreAndSort(asinRes.items);
        return c.json(
          {
            items: ranked.items,
            confidences: ranked.confidences,
            suggestedQueries,
            searchInfo: {
              appliedTitle: directAsin,
              appliedAuthor: '',
              mode: 'asin' as const,
              fallbackUsed: false,
              note: null,
              attempts: asinRes.info.attempts,
            },
          },
          200
        );
      }
    }

    const searchQueries = buildQuickMatchSearchQueries(matchInput);
    const MAX_AUTO_PASSES = 4;
    const plannedQueries = searchQueries.slice(0, MAX_AUTO_PASSES);
    const pooledByAsin = new Map<string, AudibleBookMatch>();
    const passByAsin = new Map<
      string,
      { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo }
    >();
    let totalAttempts = 0;
    let lastInfo: AudibleSearchAttemptInfo | null = null;

    for (let passIdx = 0; passIdx < plannedQueries.length; passIdx++) {
      const q = plannedQueries[passIdx]!;
      const batchRes = await searchAudibleCatalog(
        {
          title: q.title,
          author: q.author,
          asin: q.asin,
          region: query.region,
          numResults: 10,
          preferKeywords: q.preferKeywords,
        },
        fetchFn
      );
      totalAttempts += batchRes.info.attempts;
      lastInfo = batchRes.info;

      for (const item of batchRes.items) {
        const key = item.asin.toUpperCase();
        if (!pooledByAsin.has(key)) {
          pooledByAsin.set(key, item);
          passByAsin.set(key, { query: q, info: batchRes.info });
        }
      }

      // Stop early once we have a high-confidence match (unless a series+number query
      // is still queued and the current top hit hasn't confirmed series/sequence yet)
      let bestConfidence = 0;
      let bestConfirmsSeriesOrSeq = false;
      for (const cand of pooledByAsin.values()) {
        const scored = scoreAudibleCandidate(matchInput, cand);
        if (!scored.disqualified && scored.confidencePercent > bestConfidence) {
          bestConfidence = scored.confidencePercent;
          bestConfirmsSeriesOrSeq =
            scored.sequenceStatus === 'match' ||
            (scored.seriesScore !== null && scored.seriesScore >= 0.7);
        }
      }
      const hasSeriesQueryRemaining = plannedQueries
        .slice(passIdx + 1)
        .some((nq) => nq.preferKeywords);
      if (bestConfidence >= 80 && (bestConfirmsSeriesOrSeq || !hasSeriesQueryRemaining)) {
        break;
      }
    }

    const rawPooled = Array.from(pooledByAsin.values());
    if (rawPooled.length === 0) {
      return c.json(
        {
          items: [],
          confidences: {},
          suggestedQueries,
          searchInfo: {
            appliedTitle: lastInfo?.appliedTitle ?? book.title,
            appliedAuthor: lastInfo?.appliedAuthor ?? book.author ?? '',
            mode: lastInfo?.mode ?? ('title' as const),
            fallbackUsed: totalAttempts > 1 || Boolean(lastInfo?.fallbackUsed),
            note: null,
            attempts: totalAttempts,
          },
        },
        200
      );
    }

    // Pre-rank raw catalog results, enrich top 10 once via Audnexus, then re-score enriched results
    const preRanked = rawPooled
      .map((item) => ({ item, scored: scoreAudibleCandidate(matchInput, item) }))
      .sort((a, b) => b.scored.score - a.scored.score)
      .slice(0, 10)
      .map((x) => x.item);

    const enriched = await enrichAudibleCandidates(preRanked, query.region, fetchFn, undefined, 10);
    const ranked = scoreAndSort(enriched);

    const topAsin = ranked.items[0]?.asin.toUpperCase();
    const winningPass = topAsin ? passByAsin.get(topAsin) : undefined;
    const appliedTitle = winningPass?.info.appliedTitle ?? lastInfo?.appliedTitle ?? book.title;
    const appliedAuthor =
      winningPass?.info.appliedAuthor ?? lastInfo?.appliedAuthor ?? book.author ?? '';
    const appliedMode: 'asin' | 'title' | 'keywords' =
      winningPass?.info.mode ?? lastInfo?.mode ?? 'title';

    const rawDbTitleLower = book.title.trim().toLowerCase();
    const rawDbAuthorLower = (book.author ?? '').trim().toLowerCase();
    const queryDiffersFromDb =
      appliedTitle.trim().toLowerCase() !== rawDbTitleLower ||
      appliedAuthor.trim().toLowerCase() !== rawDbAuthorLower;

    let note: string | null = null;
    if (winningPass) {
      if (winningPass.query.asin) {
        note = `Matched via embedded path ASIN ${winningPass.query.asin}`;
      } else if (queryDiffersFromDb) {
        const matchedSuggestion = suggestedQueries.find(
          (sq) =>
            !sq.asin &&
            sq.title.trim().toLowerCase() === winningPass.query.title.trim().toLowerCase() &&
            (sq.author ?? '').trim().toLowerCase() ===
              (winningPass.query.author ?? '').trim().toLowerCase()
        );
        const queryLabel = [appliedTitle, appliedAuthor].filter(Boolean).join(' · ');
        if (matchedSuggestion?.source === 'filename') {
          note = `Auto-matched using filename cues: "${queryLabel}"`;
        } else if (matchedSuggestion?.source === 'folder') {
          note = `Auto-matched using folder cues: "${queryLabel}"`;
        } else if (matchedSuggestion?.source === 'series' || winningPass.query.preferKeywords) {
          note = `Auto-matched using series folder & book #: "${queryLabel}"`;
        } else if (winningPass.info.note) {
          note = winningPass.info.note;
        } else {
          note = `Auto-searched "${queryLabel}"`;
        }
      } else if (winningPass.info.note) {
        note = winningPass.info.note;
      }
    }

    return c.json(
      {
        items: ranked.items,
        confidences: ranked.confidences,
        suggestedQueries,
        searchInfo: {
          appliedTitle,
          appliedAuthor,
          mode: appliedMode,
          fallbackUsed:
            Boolean(note) || totalAttempts > 1 || Boolean(winningPass?.info.fallbackUsed),
          note,
          attempts: totalAttempts,
        },
      },
      200
    );
  });

  router.openapi(applyAudibleMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const rawIncomingAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : null;
    const nextAuthors =
      rawIncomingAuthors !== null
        ? body.excludeTranslators === true
          ? filterTranslatorAuthors(rawIncomingAuthors)
          : rawIncomingAuthors
        : existingRel && existingRel.authors.length > 0
          ? existingRel.authors.map((a) => a.name)
          : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    const tx = deps.sqlite.transaction(() => {
      const summaries = syncBookRelations(
        deps.db,
        id,
        {
          authors: nextAuthors,
          narrators: nextNarrators,
          series: nextSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          matchedSource: body.source ?? 'audible',
          matchedMethod: 'manual',
          matchedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (body.title !== undefined || body.asin !== undefined) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    // Optionally download & cache remote cover image
    let coverUpdated = false;
    let coverError: string | null = null;
    if (body.coverUrl) {
      let tempPath: string | null = null;
      try {
        const matchSource = body.source ?? 'audible';
        const { bytes, ext } =
          matchSource === 'audible'
            ? await fetchAudibleCoverImage(body.coverUrl, deps.fetchFn ?? fetch)
            : await fetchRemoteImage(body.coverUrl, deps.fetchFn ?? fetch);
        tempPath = join(tmpdir(), `match-cover-${id}-${Date.now()}${ext}`);
        writeFileSync(tempPath, bytes);

        const coverFilename = `${id}.jpg`;
        const cachedCoverPath = join(deps.config.coversDir, coverFilename);
        const ok = await extractAndResizeCover(tempPath, cachedCoverPath);
        if (!ok) {
          throw new Error('Failed to process downloaded cover image.');
        }

        const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
        writeSidecarCover(bookRootDir, existing.relativePath, ext, bytes, cachedCoverPath);

        const cachedMeta = inspectImageFile(cachedCoverPath);
        const coverHash = toCoverHashToken(cachedMeta?.sha256);
        invalidateCoverThumbnail(deps.config.coversDir, id);
        deps.db
          .update(books)
          .set({
            coverPath: coverFilename,
            coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
            coverHash,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(books.id, id))
          .run();

        coverUpdated = true;
      } catch (err) {
        coverError = err instanceof Error ? err.message : 'Failed to download Audible cover';
      } finally {
        if (tempPath) rmSync(tempPath, { force: true });
      }
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'match',
      source: body.source ?? 'audible',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: updatedBook.matchedSource,
          matchedMethod: updatedBook.matchedMethod,
          matchedAt: updatedBook.matchedAt,
        });
      }
    }

    let embedJob = null;
    if (body.embedAudio) {
      const embedResult = deps.embedder.startEmbed(id, { embedCover: true });
      if (embedResult.status === 'started' || embedResult.status === 'already_running') {
        embedJob = embedResult.job;
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated(coverUpdated ? 'cover_updated' : 'book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
        coverUpdated,
        coverError,
        embedJob,
      },
      200
    );
  });

  registerBookHistoryRoutes(router, deps);

  return router;
}
