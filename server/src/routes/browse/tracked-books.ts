import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  bookSeries,
  books,
  libraries,
  series,
  type TrackedBookRow,
  trackedBooks,
} from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import {
  buildAudibleProductUrl,
  isReleasedAudibleBook,
  normalizeSeriesMatchKey,
} from '../../lib/audible';
import {
  BOOK_DISCOVERY_PROVIDERS,
  type BookDiscoveryProvider,
  buildTitleAuthorKey,
  discoverBooksFromProviders,
  normalizeAsinKey,
  normalizeBookTextKey,
  normalizeIsbnKey,
} from '../../lib/book-discovery';
import { generateId } from '../../lib/crypto';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  isContentRestricted,
} from '../../lib/permissions';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import {
  buildLibraryLookupContext,
  suggestLibraryForDiscovery,
} from '../../services/inbox/routing';
import { normalizeEntityTypography } from '../../services/relations';
import type { AppDependencies, AuthContext, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  CreateTrackedBookRequestSchema,
  CreateTrackedBookResponseSchema,
  DiscoverBooksResponseSchema,
  ErrorSchema,
  TrackedBookSummarySchema,
  UpdateTrackedBookRequestSchema,
} from '../schemas';

function parseStringArrayJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function normalizeYearFromDate(
  publishedYear: number | null | undefined,
  publishedDate: string | null | undefined
): number | null {
  if (typeof publishedYear === 'number' && Number.isFinite(publishedYear)) {
    return publishedYear;
  }
  if (!publishedDate) return null;
  const match = publishedDate.trim().match(/^(\d{4})/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function serializeTrackedBook(
  row: TrackedBookRow,
  seriesIdByLower: ReadonlyMap<string, string>,
  todayIso: string
) {
  const authorsList = parseStringArrayJson(row.authorsJson);
  const narratorsList = parseStringArrayJson(row.narratorsJson);
  const parsedRegion = AudibleRegionSchema.safeParse(row.region);
  const region = parsedRegion.success ? parsedRegion.data : 'us';
  const normalizedSeriesName = row.seriesName ? normalizeEntityTypography(row.seriesName) : null;
  const existingSeriesId = normalizedSeriesName
    ? (seriesIdByLower.get(normalizedSeriesName.toLowerCase()) ??
      seriesIdByLower.get(normalizeSeriesMatchKey(normalizedSeriesName)) ??
      null)
    : null;
  const isUpcoming = !isReleasedAudibleBook(row.publishedDate, todayIso);
  const audibleUrl = row.audibleUrl || (row.asin ? buildAudibleProductUrl(row.asin, region) : null);

  return {
    id: row.id,
    libraryId: row.libraryId ?? null,
    title: row.title,
    subtitle: row.subtitle ?? null,
    authors: authorsList,
    narrators: narratorsList,
    seriesName: normalizedSeriesName,
    seriesSequence: row.seriesSequence ?? null,
    existingSeriesId,
    description: row.description ?? null,
    publishedDate: row.publishedDate ?? null,
    publishedYear: normalizeYearFromDate(row.publishedYear, row.publishedDate),
    durationSec: row.durationSec ?? null,
    coverUrl: row.coverUrl ?? null,
    asin: row.asin ?? null,
    isbn: row.isbn ?? null,
    audibleUrl,
    region,
    source: row.source,
    externalId: row.externalId ?? null,
    rating: row.rating ?? null,
    ratingCount: row.ratingCount ?? null,
    isUpcoming,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildOwnedBookLookup(deps: AppDependencies, auth?: AuthContext, libraryId?: string) {
  const access = auth ? buildAccessibleBooksConditions(auth, libraryId) : null;
  const ownedRows = access?.impossible
    ? []
    : deps.db
        .select({
          id: books.id,
          asin: books.asin,
          isbn: books.isbn,
          title: books.title,
          author: books.author,
          seriesIndex: books.seriesIndex,
        })
        .from(books)
        .where(
          access
            ? and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions)
            : and(isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();

  const byAsin = new Map<string, string>();
  const byIsbn = new Map<string, Array<{ id: string; asin: string | null }>>();
  const byTitleAuthor = new Map<
    string,
    Array<{ id: string; asin: string | null; seriesIndex: string | null }>
  >();

  for (const row of ownedRows) {
    const asinKey = normalizeAsinKey(row.asin);
    if (asinKey && !byAsin.has(asinKey)) byAsin.set(asinKey, row.id);
    const isbnKey = normalizeIsbnKey(row.isbn);
    if (isbnKey) {
      const list = byIsbn.get(isbnKey);
      if (list) list.push({ id: row.id, asin: asinKey });
      else byIsbn.set(isbnKey, [{ id: row.id, asin: asinKey }]);
    }
    const firstAuthor = row.author?.split(/[,;]+/)[0]?.trim() || null;
    const taKey = buildTitleAuthorKey(row.title, firstAuthor);
    if (taKey) {
      const list = byTitleAuthor.get(taKey);
      if (list) list.push({ id: row.id, asin: asinKey, seriesIndex: row.seriesIndex });
      else byTitleAuthor.set(taKey, [{ id: row.id, asin: asinKey, seriesIndex: row.seriesIndex }]);
    }
  }

  return {
    findOwnedBookId(input: {
      asin?: string | null;
      isbn?: string | null;
      title: string;
      primaryAuthor?: string | null;
      seriesSequence?: string | null;
    }): string | null {
      const asinKey = normalizeAsinKey(input.asin);
      if (asinKey && byAsin.has(asinKey)) return byAsin.get(asinKey)!;
      const isbnKey = normalizeIsbnKey(input.isbn);
      if (isbnKey && byIsbn.has(isbnKey)) {
        const hit = byIsbn.get(isbnKey)!.find((r) => !(asinKey && r.asin && r.asin !== asinKey));
        if (hit) return hit.id;
      }
      const taKey = buildTitleAuthorKey(input.title, input.primaryAuthor);
      if (taKey && byTitleAuthor.has(taKey)) {
        const inputSeq = input.seriesSequence?.trim().toLowerCase() || '';
        const hit = byTitleAuthor.get(taKey)!.find((r) => {
          if (asinKey && r.asin && r.asin !== asinKey) return false;
          const rSeq = r.seriesIndex?.trim().toLowerCase() || '';
          if (inputSeq && rSeq && inputSeq !== rSeq) return false;
          return true;
        });
        if (hit) return hit.id;
      }
      return null;
    },
  };
}

export function matchesTrackedSeriesName(
  candidateSeriesName: string | null | undefined,
  targetSeriesName: string | null | undefined
): boolean {
  if (!candidateSeriesName || !targetSeriesName) return false;
  const normCandidate = normalizeEntityTypography(candidateSeriesName).toLowerCase();
  const normTarget = normalizeEntityTypography(targetSeriesName).toLowerCase();
  if (!normCandidate || !normTarget) return false;
  if (normCandidate === normTarget) return true;
  const keyCandidate = normalizeSeriesMatchKey(normCandidate);
  const keyTarget = normalizeSeriesMatchKey(normTarget);
  return Boolean(keyCandidate && keyCandidate === keyTarget);
}

function buildSeriesIdByLowerMap(
  deps: AppDependencies,
  auth?: AuthContext,
  libraryId?: string
): Map<string, string> {
  const rows = deps.db
    .select({
      id: series.id,
      nameLower: series.nameLower,
      tracked: series.tracked,
      trackedLibraryId: series.trackedLibraryId,
    })
    .from(series)
    .all();

  let accessibleSeriesIds: Set<string> | null = null;
  if (auth && isContentRestricted(auth)) {
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    accessibleSeriesIds = new Set<string>();
    if (!scope.impossible) {
      const bookSeriesRows = deps.db
        .select({ seriesId: bookSeries.seriesId })
        .from(bookSeries)
        .innerJoin(
          books,
          and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), ...scope.conditions)
        )
        .all();
      for (const r of bookSeriesRows) {
        accessibleSeriesIds.add(r.seriesId);
      }
    }
    for (const r of rows) {
      if (r.tracked && canAccessTrackedSeries(auth, r.trackedLibraryId, libraryId)) {
        accessibleSeriesIds.add(r.id);
      }
    }
  }

  const map = new Map<string, string>();
  for (const r of rows) {
    if (accessibleSeriesIds && !accessibleSeriesIds.has(r.id)) continue;
    map.set(r.nameLower, r.id);
  }
  for (const r of rows) {
    if (accessibleSeriesIds && !accessibleSeriesIds.has(r.id)) continue;
    const matchKey = normalizeSeriesMatchKey(r.nameLower);
    if (matchKey && !map.has(matchKey)) {
      map.set(matchKey, r.id);
    }
  }
  return map;
}

function findMatchingTrackedBook(
  existingRows: TrackedBookRow[],
  input: {
    asin?: string | null;
    isbn?: string | null;
    externalId?: string | null;
    title: string;
    primaryAuthor?: string | null;
    seriesSequence?: string | null;
  }
): TrackedBookRow | null {
  const asinKey = normalizeAsinKey(input.asin);
  const isbnKey = normalizeIsbnKey(input.isbn);
  const extKey = input.externalId?.trim() || null;
  const taKey = buildTitleAuthorKey(input.title, input.primaryAuthor);
  const titleKey = normalizeBookTextKey(input.title);
  const inputSeq = input.seriesSequence?.trim().toLowerCase() || '';

  for (const row of existingRows) {
    const rowAsin = normalizeAsinKey(row.asin);
    const rowSeq = row.seriesSequence?.trim().toLowerCase() || '';
    if (asinKey && rowAsin === asinKey) return row;
    if (isbnKey && normalizeIsbnKey(row.isbn) === isbnKey) {
      if (!(asinKey && rowAsin && asinKey !== rowAsin)) return row;
    }
    if (extKey && row.externalId && row.externalId.trim() === extKey) return row;
    if (asinKey && rowAsin && asinKey !== rowAsin) continue;
    if (inputSeq && rowSeq && inputSeq !== rowSeq) continue;

    const rowAuthors = parseStringArrayJson(row.authorsJson);
    if (taKey) {
      const rowTaKey = buildTitleAuthorKey(row.title, rowAuthors[0]);
      if (rowTaKey && rowTaKey === taKey) return row;
    } else if (!input.primaryAuthor?.trim() && rowAuthors.length === 0 && titleKey) {
      if (normalizeBookTextKey(row.title) === titleKey) return row;
    }
  }
  return null;
}

const listTrackedBooksRoute = createRoute({
  method: 'get',
  path: '/tracked-books',
  tags: ['Browse'],
  summary: 'List tracked standalone and single series books accessible to the current user',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Tracked books list',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(TrackedBookSummarySchema),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const discoverBooksRoute = createRoute({
  method: 'get',
  path: '/tracked-books/discover',
  tags: ['Browse'],
  summary: 'Discover books from Audible and Hardcover for tracking (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(300),
      region: AudibleRegionSchema.optional().default('us'),
      providers: z.string().trim().max(100).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Discovered book candidates',
      content: { 'application/json': { schema: DiscoverBooksResponseSchema } },
    },
    400: {
      description: 'Invalid query',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const createTrackedBookRoute = createRoute({
  method: 'post',
  path: '/tracked-books',
  tags: ['Browse'],
  summary: 'Track a standalone book or single book from a series (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: CreateTrackedBookRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Tracked book already exists',
      content: { 'application/json': { schema: CreateTrackedBookResponseSchema } },
    },
    201: {
      description: 'Tracked book created',
      content: { 'application/json': { schema: CreateTrackedBookResponseSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Book is already in library',
      content: {
        'application/json': {
          schema: ErrorSchema.extend({ ownedBookId: z.string().uuid().optional() }),
        },
      },
    },
  },
});

export function loadAccessibleTrackedBooksForSeries(
  deps: AppDependencies,
  auth: AuthContext,
  seriesName: string,
  libraryId?: string
) {
  const targetLower = normalizeEntityTypography(seriesName).toLowerCase();
  if (!targetLower) return [];
  const rows = deps.db.select().from(trackedBooks).all();
  if (rows.length === 0) return [];
  const matchingRows = rows.filter((r) => matchesTrackedSeriesName(r.seriesName, seriesName));
  if (matchingRows.length === 0) return [];

  const todayIso = new Date().toISOString().slice(0, 10);
  const ownedLookup = buildOwnedBookLookup(deps, auth, libraryId);
  const seriesIdByLower = buildSeriesIdByLowerMap(deps);
  const items = [];
  for (const row of matchingRows) {
    if (!canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
    const authorsList = parseStringArrayJson(row.authorsJson);
    const ownedId = ownedLookup.findOwnedBookId({
      asin: row.asin,
      isbn: row.isbn,
      title: row.title,
      primaryAuthor: authorsList[0] ?? null,
      seriesSequence: row.seriesSequence,
    });
    if (ownedId) continue;
    items.push(serializeTrackedBook(row, seriesIdByLower, todayIso));
  }
  return items;
}

const getTrackedBookRoute = createRoute({
  method: 'get',
  path: '/tracked-books/{id}',
  tags: ['Browse'],
  summary: 'Get a single tracked book detail',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Tracked book detail',
      content: { 'application/json': { schema: TrackedBookSummarySchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const updateTrackedBookRoute = createRoute({
  method: 'patch',
  path: '/tracked-books/{id}',
  tags: ['Browse'],
  summary: 'Update a tracked book metadata or library assignment (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: UpdateTrackedBookRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated tracked book',
      content: { 'application/json': { schema: TrackedBookSummarySchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const deleteTrackedBookRoute = createRoute({
  method: 'delete',
  path: '/tracked-books/{id}',
  tags: ['Browse'],
  summary: 'Remove a tracked book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Tracked book deleted',
      content: {
        'application/json': {
          schema: z.object({ deleted: z.boolean() }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: { description: 'Not found', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

export function registerTrackedBookBrowseRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(listTrackedBooksRoute, (c) => {
    const auth = c.get('auth');
    const { libraryId } = c.req.valid('query');
    const todayIso = new Date().toISOString().slice(0, 10);

    const rows = deps.db.select().from(trackedBooks).orderBy(desc(trackedBooks.createdAt)).all();

    if (rows.length === 0) {
      return c.json({ items: [] }, 200);
    }

    const ownedLookup = buildOwnedBookLookup(deps, auth, libraryId);
    const seriesIdByLower = buildSeriesIdByLowerMap(deps, auth, libraryId);
    const items = [];

    for (const row of rows) {
      if (!canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
      const authorsList = parseStringArrayJson(row.authorsJson);
      const ownedId = ownedLookup.findOwnedBookId({
        asin: row.asin,
        isbn: row.isbn,
        title: row.title,
        primaryAuthor: authorsList[0] ?? null,
        seriesSequence: row.seriesSequence,
      });
      if (ownedId) continue;
      items.push(serializeTrackedBook(row, seriesIdByLower, todayIso));
    }

    return c.json({ items }, 200);
  });

  router.openapi(discoverBooksRoute, async (c) => {
    const auth = c.get('auth');
    const { q, region, providers: providersRaw } = c.req.valid('query');

    const requestedProviders: BookDiscoveryProvider[] = providersRaw
      ? providersRaw
          .split(',')
          .map((p) => p.trim().toLowerCase())
          .filter((p): p is BookDiscoveryProvider =>
            (BOOK_DISCOVERY_PROVIDERS as readonly string[]).includes(p)
          )
      : [...BOOK_DISCOVERY_PROVIDERS];

    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const hasHardcover = Boolean(hardcoverToken);

    const discovery = await discoverBooksFromProviders({
      query: q,
      region,
      providers: requestedProviders.length > 0 ? requestedProviders : [...BOOK_DISCOVERY_PROVIDERS],
      hardcoverToken,
      fetchFn: deps.fetchFn,
      signal: c.req.raw.signal,
    });

    const ownedLookup = buildOwnedBookLookup(deps);
    const existingTrackedRows = deps.db.select().from(trackedBooks).all();
    const seriesIdByLower = buildSeriesIdByLowerMap(deps);
    const lookupCtx = buildLibraryLookupContext(deps.db);
    const inboxConfig = getInboxConfig(deps.db, deps.config);

    const candidates = discovery.candidates.map((cand) => {
      const alreadyOwnedBookId = ownedLookup.findOwnedBookId({
        asin: cand.asin,
        isbn: cand.isbn,
        title: cand.title,
        primaryAuthor: cand.authors[0] ?? null,
        seriesSequence: cand.seriesSequence,
      });
      const existingTracked = alreadyOwnedBookId
        ? null
        : findMatchingTrackedBook(existingTrackedRows, {
            asin: cand.asin,
            isbn: cand.isbn,
            externalId: cand.externalId,
            title: cand.title,
            primaryAuthor: cand.authors[0] ?? null,
            seriesSequence: cand.seriesSequence,
          });
      const existingSeriesId = cand.seriesName
        ? (seriesIdByLower.get(normalizeEntityTypography(cand.seriesName).toLowerCase()) ??
          seriesIdByLower.get(normalizeSeriesMatchKey(cand.seriesName)) ??
          null)
        : null;
      const { publisher, ...publicCand } = cand;
      const suggestion = suggestLibraryForDiscovery(lookupCtx, inboxConfig.routingRules, {
        title: cand.title,
        subtitle: cand.subtitle,
        series: cand.seriesName,
        authors: cand.authors,
        narrators: cand.narrators,
        publisher,
        genres: cand.genres,
        tags: cand.tags,
      });

      return {
        ...publicCand,
        alreadyOwnedBookId,
        alreadyTrackedBookId: existingTracked?.id ?? null,
        alreadyTrackedBookLibraryId: existingTracked?.libraryId ?? null,
        existingSeriesId,
        suggestedLibraryId: suggestion?.libraryId ?? null,
        suggestionReason: suggestion?.reason ?? null,
        suggestionMatchType: suggestion?.matchType ?? null,
      };
    });

    return c.json(
      {
        query: q,
        region,
        hasHardcover,
        candidates,
        providerErrors: discovery.providerErrors,
      },
      200
    );
  });

  router.openapi(createTrackedBookRoute, (c) => {
    const body = c.req.valid('json');
    const todayIso = new Date().toISOString().slice(0, 10);

    let resolvedLibraryId: string | null = body.libraryId ?? null;
    if (resolvedLibraryId) {
      const lib = deps.db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.id, resolvedLibraryId))
        .get();
      if (!lib) {
        return c.json({ error: 'Selected library not found' }, 400);
      }
      resolvedLibraryId = lib.id;
    }

    const cleanAuthors = body.authors.map((a) => a.trim()).filter(Boolean);
    const cleanNarrators = body.narrators.map((n) => n.trim()).filter(Boolean);
    const cleanAsin = body.asin?.trim() || null;
    const cleanIsbn = body.isbn?.trim() || null;
    const cleanExternalId = body.externalId?.trim() || null;

    const ownedLookup = buildOwnedBookLookup(deps);
    const ownedBookId = ownedLookup.findOwnedBookId({
      asin: cleanAsin,
      isbn: cleanIsbn,
      title: body.title,
      primaryAuthor: cleanAuthors[0] ?? null,
      seriesSequence: body.seriesSequence,
    });
    if (ownedBookId) {
      return c.json({ error: 'This book is already in your library', ownedBookId }, 409);
    }

    const existingRows = deps.db.select().from(trackedBooks).all();
    const seriesIdByLower = buildSeriesIdByLowerMap(deps);
    const existing = findMatchingTrackedBook(existingRows, {
      asin: cleanAsin,
      isbn: cleanIsbn,
      externalId: cleanExternalId,
      title: body.title,
      primaryAuthor: cleanAuthors[0] ?? null,
      seriesSequence: body.seriesSequence,
    });
    if (existing) {
      return c.json(
        {
          book: serializeTrackedBook(existing, seriesIdByLower, todayIso),
          alreadyTracked: true,
        },
        200
      );
    }

    const nowIso = new Date().toISOString();
    const id = generateId();
    const publishedDate = body.publishedDate?.trim() || null;
    const publishedYear = normalizeYearFromDate(body.publishedYear, publishedDate);
    const audibleUrl =
      body.audibleUrl?.trim() ||
      (cleanAsin ? buildAudibleProductUrl(cleanAsin, body.region) : null);

    const newRow: TrackedBookRow = {
      id,
      libraryId: resolvedLibraryId,
      title: body.title.trim(),
      subtitle: body.subtitle?.trim() || null,
      authorsJson: JSON.stringify(cleanAuthors),
      narratorsJson: JSON.stringify(cleanNarrators),
      seriesName: body.seriesName?.trim() ? normalizeEntityTypography(body.seriesName) : null,
      seriesSequence: body.seriesSequence?.trim() || null,
      description: body.description?.trim() || null,
      publishedDate,
      publishedYear,
      durationSec: body.durationSec ?? null,
      coverUrl: body.coverUrl?.trim() || null,
      asin: cleanAsin,
      isbn: cleanIsbn,
      audibleUrl,
      region: body.region,
      source: body.source,
      externalId: cleanExternalId,
      rating: body.rating ?? null,
      ratingCount: body.ratingCount ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    deps.db.insert(trackedBooks).values(newRow).run();
    deps.events.emitLibraryUpdated('entity_updated');

    c.header('Location', `/api/tracked-books/${newRow.id}`);
    return c.json(
      {
        book: serializeTrackedBook(newRow, seriesIdByLower, todayIso),
        alreadyTracked: false,
      },
      201
    );
  });

  router.openapi(getTrackedBookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const row = deps.db.select().from(trackedBooks).where(eq(trackedBooks.id, id)).get();
    if (!row || !canAccessTrackedSeries(auth, row.libraryId, undefined)) {
      return c.json({ error: 'Tracked book not found' }, 404);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const seriesIdByLower = buildSeriesIdByLowerMap(deps, auth);
    return c.json(serializeTrackedBook(row, seriesIdByLower, todayIso), 200);
  });

  router.openapi(updateTrackedBookRoute, (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = deps.db.select().from(trackedBooks).where(eq(trackedBooks.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Tracked book not found' }, 404);
    }

    let nextLibraryId = existing.libraryId;
    if (body.libraryId !== undefined) {
      if (body.libraryId === null) {
        nextLibraryId = null;
      } else {
        const lib = deps.db
          .select({ id: libraries.id })
          .from(libraries)
          .where(eq(libraries.id, body.libraryId))
          .get();
        if (!lib) {
          return c.json({ error: 'Selected library not found' }, 400);
        }
        nextLibraryId = lib.id;
      }
    }

    const nextPublishedDate =
      body.publishedDate !== undefined
        ? body.publishedDate?.trim() || null
        : existing.publishedDate;
    const nextPublishedYear =
      body.publishedYear !== undefined
        ? body.publishedYear
        : body.publishedDate !== undefined
          ? normalizeYearFromDate(null, nextPublishedDate)
          : normalizeYearFromDate(existing.publishedYear, nextPublishedDate);
    const nextAsin = body.asin !== undefined ? body.asin?.trim() || null : existing.asin;
    const nextRegion = body.region ?? existing.region;
    const existingAutoUrl = existing.asin
      ? buildAudibleProductUrl(existing.asin, existing.region as 'us')
      : null;
    const wasAutoGeneratedUrl = !existing.audibleUrl || existing.audibleUrl === existingAutoUrl;
    const asinOrRegionChanged = nextAsin !== existing.asin || nextRegion !== existing.region;
    const nextAudibleUrl =
      body.audibleUrl !== undefined
        ? body.audibleUrl?.trim() || null
        : asinOrRegionChanged && wasAutoGeneratedUrl
          ? nextAsin
            ? buildAudibleProductUrl(nextAsin, nextRegion as 'us')
            : null
          : existing.audibleUrl ||
            (nextAsin ? buildAudibleProductUrl(nextAsin, nextRegion as 'us') : null);
    const nowIso = new Date().toISOString();

    const updatedValues: Partial<TrackedBookRow> = {
      libraryId: nextLibraryId,
      title: body.title !== undefined ? body.title.trim() : existing.title,
      subtitle: body.subtitle !== undefined ? body.subtitle?.trim() || null : existing.subtitle,
      authorsJson:
        body.authors !== undefined
          ? JSON.stringify(body.authors.map((a) => a.trim()).filter(Boolean))
          : existing.authorsJson,
      narratorsJson:
        body.narrators !== undefined
          ? JSON.stringify(body.narrators.map((n) => n.trim()).filter(Boolean))
          : existing.narratorsJson,
      seriesName:
        body.seriesName !== undefined
          ? body.seriesName?.trim()
            ? normalizeEntityTypography(body.seriesName)
            : null
          : existing.seriesName,
      seriesSequence:
        body.seriesSequence !== undefined
          ? body.seriesSequence?.trim() || null
          : existing.seriesSequence,
      description:
        body.description !== undefined ? body.description?.trim() || null : existing.description,
      publishedDate: nextPublishedDate,
      publishedYear: nextPublishedYear,
      durationSec: body.durationSec !== undefined ? body.durationSec : existing.durationSec,
      coverUrl: body.coverUrl !== undefined ? body.coverUrl?.trim() || null : existing.coverUrl,
      asin: nextAsin,
      isbn: body.isbn !== undefined ? body.isbn?.trim() || null : existing.isbn,
      audibleUrl: nextAudibleUrl,
      region: nextRegion,
      updatedAt: nowIso,
    };

    deps.db.update(trackedBooks).set(updatedValues).where(eq(trackedBooks.id, id)).run();
    deps.events.emitLibraryUpdated('entity_updated');
    const updatedRow = deps.db.select().from(trackedBooks).where(eq(trackedBooks.id, id)).get()!;
    const todayIso = new Date().toISOString().slice(0, 10);
    const seriesIdByLower = buildSeriesIdByLowerMap(deps);
    return c.json(serializeTrackedBook(updatedRow, seriesIdByLower, todayIso), 200);
  });

  router.openapi(deleteTrackedBookRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db
      .select({ id: trackedBooks.id })
      .from(trackedBooks)
      .where(eq(trackedBooks.id, id))
      .get();
    if (!existing) {
      return c.json({ error: 'Tracked book not found' }, 404);
    }
    deps.db.delete(trackedBooks).where(eq(trackedBooks.id, id)).run();
    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ deleted: true }, 200);
  });
}
