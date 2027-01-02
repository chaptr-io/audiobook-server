import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookNarrators,
  books,
  bookSeries,
  narrators,
  series,
  trackedBooks,
  unmonitoredMissingBooks,
} from '../../db/schema';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  isContentRestricted,
} from '../../lib/permissions';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  CreateUnmonitoredMissingBookSchema,
  ErrorSchema,
  UnmonitoredMissingBookSchema,
  UnmonitoredMissingBooksResponseSchema,
} from '../schemas';
import { parseCachedAudibleMissingBooks } from './shared';

const listUnmonitoredMissingBooksRoute = createRoute({
  method: 'get',
  path: '/missing-books/unmonitored',
  tags: ['Browse'],
  summary: 'List unmonitored missing books',
  responses: {
    200: {
      description: 'List of unmonitored missing books and their keys',
      content: { 'application/json': { schema: UnmonitoredMissingBooksResponseSchema } },
    },
  },
});

const createUnmonitoredMissingBookRoute = createRoute({
  method: 'post',
  path: '/missing-books/unmonitored',
  tags: ['Browse'],
  summary: 'Unmonitor a specific missing book (admin only)',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateUnmonitoredMissingBookSchema } },
    },
  },
  responses: {
    200: {
      description: 'Unmonitored missing book record',
      content: { 'application/json': { schema: UnmonitoredMissingBookSchema } },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteUnmonitoredMissingBookRoute = createRoute({
  method: 'delete',
  path: '/missing-books/unmonitored/{key}',
  tags: ['Browse'],
  summary: 'Re-monitor a specific missing book (admin only)',
  request: {
    params: z.object({ key: z.string().min(1) }),
  },
  responses: {
    200: {
      description: 'Re-monitored missing book',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
  },
});

function collectMissingAsinsFromRows(
  rows: ReadonlyArray<{ audibleMissingJson: string | null }>,
  out: Set<string>
): void {
  for (const row of rows) {
    const parsed = parseCachedAudibleMissingBooks(row.audibleMissingJson);
    if (!parsed) continue;
    for (const entry of parsed) {
      const asin = entry.asin.trim().toUpperCase();
      if (asin) out.add(asin);
    }
  }
}

export function registerUnmonitoredMissingRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.openapi(listUnmonitoredMissingBooksRoute, async (c) => {
    const auth = c.get('auth');
    const allRows = deps.db
      .select()
      .from(unmonitoredMissingBooks)
      .orderBy(asc(unmonitoredMissingBooks.createdAt))
      .all();

    let rows = allRows;
    if (isContentRestricted(auth) && allRows.length > 0) {
      const access = buildAccessibleBooksConditions(auth);
      const accessibleSeriesIds = new Set<string>();
      const accessibleAuthorMissingAsins = new Set<string>();

      if (!access.impossible) {
        const seriesWithAccessibleBooks = deps.db
          .select({ seriesId: bookSeries.seriesId })
          .from(bookSeries)
          .innerJoin(books, eq(bookSeries.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        for (const row of seriesWithAccessibleBooks) {
          accessibleSeriesIds.add(row.seriesId);
        }

        const authorsWithAccessibleBooks = deps.db
          .select({ audibleMissingJson: authors.audibleMissingJson })
          .from(authors)
          .innerJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
          .innerJoin(books, eq(bookAuthors.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        collectMissingAsinsFromRows(authorsWithAccessibleBooks, accessibleAuthorMissingAsins);

        const narratorsWithAccessibleBooks = deps.db
          .select({ audibleMissingJson: narrators.audibleMissingJson })
          .from(narrators)
          .innerJoin(bookNarrators, eq(bookNarrators.narratorId, narrators.id))
          .innerJoin(books, eq(bookNarrators.bookId, books.id))
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...access.conditions))
          .all();
        collectMissingAsinsFromRows(narratorsWithAccessibleBooks, accessibleAuthorMissingAsins);
      }

      const trackedSeriesRows = deps.db
        .select({ id: series.id, trackedLibraryId: series.trackedLibraryId })
        .from(series)
        .where(or(eq(series.tracked, true), isNotNull(series.trackedLibraryId)))
        .all();
      for (const s of trackedSeriesRows) {
        if (!accessibleSeriesIds.has(s.id) && canAccessTrackedSeries(auth, s.trackedLibraryId)) {
          accessibleSeriesIds.add(s.id);
        }
      }

      const trackedBookRows = deps.db
        .select({ asin: trackedBooks.asin, libraryId: trackedBooks.libraryId })
        .from(trackedBooks)
        .where(isNotNull(trackedBooks.asin))
        .all();
      for (const tb of trackedBookRows) {
        if (tb.asin && canAccessTrackedSeries(auth, tb.libraryId)) {
          accessibleAuthorMissingAsins.add(tb.asin.trim().toUpperCase());
        }
      }

      rows = allRows.filter((row) => {
        if (row.seriesId && accessibleSeriesIds.has(row.seriesId)) {
          return true;
        }
        if (row.asin && accessibleAuthorMissingAsins.has(row.asin.trim().toUpperCase())) {
          return true;
        }
        return false;
      });
    }

    return c.json(
      {
        items: rows,
        keys: rows.map((r) => r.key),
      },
      200
    );
  });

  router.openapi(createUnmonitoredMissingBookRoute, async (c) => {
    const body = c.req.valid('json');
    const nowIso = new Date().toISOString();
    const record = {
      key: body.key,
      asin: body.asin ?? null,
      seriesId: body.seriesId ?? null,
      sequence: body.sequence ?? null,
      title: body.title,
      authorLabel: body.authorLabel ?? null,
      seriesName: body.seriesName ?? null,
      createdAt: nowIso,
    };

    deps.db
      .insert(unmonitoredMissingBooks)
      .values(record)
      .onConflictDoUpdate({
        target: unmonitoredMissingBooks.key,
        set: {
          asin: record.asin,
          seriesId: record.seriesId,
          sequence: record.sequence,
          title: record.title,
          authorLabel: record.authorLabel,
          seriesName: record.seriesName,
        },
      })
      .run();

    deps.events.emitLibraryUpdated('entity_updated');
    return c.json(record, 200);
  });

  router.openapi(deleteUnmonitoredMissingBookRoute, async (c) => {
    const { key } = c.req.valid('param');
    deps.db.delete(unmonitoredMissingBooks).where(eq(unmonitoredMissingBooks.key, key)).run();
    deps.events.emitLibraryUpdated('entity_updated');
    return c.json({ ok: true }, 200);
  });
}
