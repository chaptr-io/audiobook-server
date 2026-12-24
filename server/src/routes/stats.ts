import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, gte, lte, or, sql } from 'drizzle-orm';
import { books, type ListeningSession, listeningSessions } from '../db/schema';
import { isNotModified } from '../lib/etag';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessLibrary,
  isContentRestricted,
} from '../lib/permissions';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import { resolveStatsRangeBounds, type StatsRange } from '../services/stats/aggregations';
import {
  addDaysToDateKey,
  createDateKeyFormatter,
  resolveTimeZone,
  serializeListeningSession,
} from '../services/stats/date-utils';
import { buildStatsInsights } from '../services/stats/insights';
import { buildLibraryStats } from '../services/stats/library-stats';
import { buildUserStats, computeUserStatsEtag } from '../services/stats/user-stats';
import {
  buildPersonalYearInReview,
  buildServerYearInReview,
} from '../services/stats/year-in-review';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

// ---------------------------------------------------------------------------
// OpenAPI Schemas
// ---------------------------------------------------------------------------

const ListeningSessionItemSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid().nullable(),
    libraryId: z.string().uuid().nullable(),
    bookTitle: z.string(),
    bookAuthor: z.string().nullable(),
    coverUrl: z.string().nullable(),
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime(),
    timeListeningSec: z.number().nonnegative(),
    startPositionSec: z.number().nonnegative(),
    endPositionSec: z.number().nonnegative(),
    playbackRate: z.number().positive(),
  })
  .openapi('ListeningSessionItem');

const UpsertListeningSessionBodySchema = z
  .object({
    bookId: z.string().uuid(),
    startedAt: z.string().datetime({ offset: true }),
    endedAt: z.string().datetime({ offset: true }),
    timeListeningSec: z.number().min(0).max(86400),
    startPositionSec: z.number().min(0).optional().default(0),
    endPositionSec: z.number().min(0).optional().default(0),
    playbackRate: z.number().min(0.25).max(5).optional().default(1),
  })
  .openapi('UpsertListeningSessionRequest');

const DailyListeningSchema = z.object({
  date: z.string(),
  label: z.string(),
  seconds: z.number().nonnegative(),
  minutes: z.number().nonnegative(),
});

const HeatmapDaySchema = z.object({
  date: z.string(),
  seconds: z.number().nonnegative(),
});

const TimeOfDayBucketSchema = z.object({
  key: z.enum(['morning', 'afternoon', 'evening', 'night']),
  label: z.string(),
  seconds: z.number().nonnegative(),
  percentage: z.number().min(0).max(100),
});

const WeekdayListeningBucketSchema = z.object({
  dayIndex: z.number().int().min(0).max(6),
  label: z.string(),
  totalSeconds: z.number().nonnegative(),
  avgSeconds: z.number().nonnegative(),
});

const StatsRangeSchema = z.enum(['7d', '30d', '90d', 'year', 'all']);
const TrendGranularitySchema = z.enum(['daily', 'weekly', 'monthly']);

const YearParamSchema = z.union([z.literal('all'), z.coerce.number().int().min(2000).max(2100)]);

const UserStatsResponseSchema = z
  .object({
    timeZone: z.string(),
    libraryId: z.string().uuid().nullable(),
    range: StatsRangeSchema,
    itemsFinished: z.number().int().nonnegative(),
    booksFinishedThisYear: z.number().int().nonnegative(),
    daysListened: z.number().int().nonnegative(),
    totalListeningSec: z.number().nonnegative(),
    trackedListeningSec: z.number().nonnegative(),
    finishedCreditSec: z.number().nonnegative(),
    todayListeningSec: z.number().nonnegative(),
    rangeListeningSec: z.number().nonnegative(),
    rangeTrackedSec: z.number().nonnegative(),
    rangeCreditedSec: z.number().nonnegative(),
    rangeDaysListened: z.number().int().nonnegative(),
    rangeDailyAverageSec: z.number().nonnegative(),
    rangeBestDaySec: z.number().nonnegative(),
    rangeBooksFinished: z.number().int().nonnegative(),
    trendGranularity: TrendGranularitySchema,
    trendPoints: z.array(DailyListeningSchema),
    weekListeningSec: z.number().nonnegative(),
    dailyAverageSec: z.number().nonnegative(),
    bestDaySec: z.number().nonnegative(),
    bestDayAllTimeSec: z.number().nonnegative(),
    daysInARow: z.number().int().nonnegative(),
    longestStreakDays: z.number().int().nonnegative(),
    avgPlaybackRate: z.number().positive(),
    effectiveBookListeningSec: z.number().nonnegative(),
    timeOfDayBreakdown: z.array(TimeOfDayBucketSchema),
    weekdayBreakdown: z.array(WeekdayListeningBucketSchema),
    last7Days: z.array(DailyListeningSchema),
    daysListenedLastYear: z.number().int().nonnegative(),
    heatmapStartDate: z.string(),
    heatmapEndDate: z.string(),
    heatmapDays: z.array(HeatmapDaySchema),
    recentSessions: z.array(ListeningSessionItemSchema),
    availableYears: z.array(z.number().int()),
  })
  .openapi('UserStatsResponse');

const LeaderboardItemSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  listeningSec: z.number().nonnegative(),
  bookCount: z.number().int().nonnegative(),
  finishedCount: z.number().int().nonnegative(),
});

const HourlyListeningBucketSchema = z.object({
  hour: z.number().int().min(0).max(23),
  label: z.string(),
  seconds: z.number().nonnegative(),
  percentage: z.number().min(0).max(100),
});

const StatsInsightsResponseSchema = z
  .object({
    timeZone: z.string(),
    libraryId: z.string().uuid().nullable(),
    range: StatsRangeSchema,
    topAuthors: z.array(LeaderboardItemSchema),
    topNarrators: z.array(LeaderboardItemSchema),
    topSeries: z.array(LeaderboardItemSchema),
    topGenres: z.array(LeaderboardItemSchema),
    hourlyBreakdown: z.array(HourlyListeningBucketSchema),
    timeOfDayBreakdown: z.array(TimeOfDayBucketSchema),
    weekdayBreakdown: z.array(WeekdayListeningBucketSchema),
    sessionsCount: z.number().int().nonnegative(),
    avgSessionSec: z.number().nonnegative(),
    avgPlaybackRate: z.number().positive(),
    trackedListeningSec: z.number().nonnegative(),
    effectiveBookListeningSec: z.number().nonnegative(),
    timeSavedSec: z.number().nonnegative(),
    pace: z.object({
      completionRate: z.number().min(0).max(100),
      finishedCount: z.number().int().nonnegative(),
      inProgressCount: z.number().int().nonnegative(),
      avgBookDurationSec: z.number().nonnegative(),
      avgDaysToFinish: z.number().nonnegative().nullable(),
      inProgressRemainingSec: z.number().nonnegative(),
      recentDailyPaceSec: z.number().nonnegative(),
      estimatedBacklogDays: z.number().int().nonnegative().nullable(),
    }),
  })
  .openapi('StatsInsightsResponse');

const BookLengthBucketSchema = z.object({
  key: z.enum(['short', 'medium', 'long', 'epic']),
  label: z.string(),
  sublabel: z.string(),
  count: z.number().int().nonnegative(),
  percentage: z.number().min(0).max(100),
});

const LibraryGenreStatSchema = z.object({
  name: z.string(),
  bookCount: z.number().int().nonnegative(),
  finishedCount: z.number().int().nonnegative(),
});

const LibrarySeriesStatSchema = z.object({
  id: z.string(),
  name: z.string(),
  bookCount: z.number().int().nonnegative(),
  finishedCount: z.number().int().nonnegative(),
  missingCount: z.number().int().nonnegative(),
});

const CodecBreakdownItemSchema = z.object({
  codec: z.string(),
  trackCount: z.number().int().nonnegative(),
  sizeBytes: z.number().nonnegative(),
  percentage: z.number().min(0).max(100),
});

const MetadataSourceCountSchema = z.object({
  source: z.string(),
  count: z.number().int().nonnegative(),
});

const ServerMediaHealthSchema = z.object({
  totalSizeBytes: z.number().nonnegative(),
  totalDurationSec: z.number().nonnegative(),
  totalTracks: z.number().int().nonnegative(),
  avgBitrateKbps: z.number().nonnegative(),
  codecs: z.array(CodecBreakdownItemSchema),
  metadataMatchedCount: z.number().int().nonnegative(),
  metadataSources: z.array(MetadataSourceCountSchema),
  loudnessAnalyzedCount: z.number().int().nonnegative(),
  organizedCount: z.number().int().nonnegative(),
  multiUser: z.object({
    totalUsers: z.number().int().nonnegative(),
    activeUsers30d: z.number().int().nonnegative(),
    serverListeningSec30d: z.number().nonnegative(),
    serverSessionsCount30d: z.number().int().nonnegative(),
  }),
});

const LibraryStatsResponseSchema = z
  .object({
    libraryId: z.string().uuid().nullable(),
    completion: z.object({
      totalBooks: z.number().int().nonnegative(),
      totalDurationSec: z.number().nonnegative(),
      avgBookDurationSec: z.number().nonnegative(),
      finishedCount: z.number().int().nonnegative(),
      finishedDurationSec: z.number().nonnegative(),
      inProgressCount: z.number().int().nonnegative(),
      inProgressDurationSec: z.number().nonnegative(),
      unstartedCount: z.number().int().nonnegative(),
      unstartedDurationSec: z.number().nonnegative(),
    }),
    lengthDistribution: z.array(BookLengthBucketSchema),
    topGenres: z.array(LibraryGenreStatSchema),
    seriesSummary: z.object({
      totalSeries: z.number().int().nonnegative(),
      completedSeries: z.number().int().nonnegative(),
      inProgressSeries: z.number().int().nonnegative(),
      unstartedSeries: z.number().int().nonnegative(),
      totalMissingAudibleBooks: z.number().int().nonnegative(),
      topSeries: z.array(LibrarySeriesStatSchema),
    }),
    serverHealth: ServerMediaHealthSchema.nullable(),
  })
  .openapi('LibraryStatsResponse');

const RankedStatItemSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  listeningSec: z.number().nonnegative(),
  bookCount: z.number().int().nonnegative(),
});

const MonthlyListeningSchema = z.object({
  monthIndex: z.number().int().min(0).max(11),
  monthName: z.string(),
  listeningSec: z.number().nonnegative(),
});

const FinishedBookItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  coverUrl: z.string().nullable(),
  durationSec: z.number().nonnegative(),
  finishedAt: z.string().datetime(),
});

const PersonalYearInReviewSchema = z
  .object({
    year: z.union([z.number().int(), z.literal('all')]),
    timeZone: z.string(),
    libraryId: z.string().uuid().nullable(),
    booksFinished: z.number().int().nonnegative(),
    timeListeningSec: z.number().nonnegative(),
    trackedListeningSec: z.number().nonnegative(),
    finishedCreditSec: z.number().nonnegative(),
    sessionsCount: z.number().int().nonnegative(),
    booksListenedCount: z.number().int().nonnegative(),
    daysListened: z.number().int().nonnegative(),
    longestStreakDays: z.number().int().nonnegative(),
    topNarrator: RankedStatItemSchema.nullable(),
    topAuthor: RankedStatItemSchema.nullable(),
    topGenre: RankedStatItemSchema.nullable(),
    topMonth: MonthlyListeningSchema.nullable(),
    topNarrators: z.array(RankedStatItemSchema),
    topAuthors: z.array(RankedStatItemSchema),
    topGenres: z.array(RankedStatItemSchema),
    monthlyBreakdown: z.array(MonthlyListeningSchema),
    finishedBooks: z.array(FinishedBookItemSchema),
    collageCovers: z.array(z.string()),
  })
  .openapi('PersonalYearInReview');

const ServerAdditionItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  author: z.string().nullable(),
  coverUrl: z.string().nullable(),
  durationSec: z.number().nonnegative(),
  createdAt: z.string().datetime(),
});

const LibraryCountItemSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  bookCount: z.number().int().nonnegative(),
});

const ServerYearInReviewSchema = z
  .object({
    year: z.union([z.number().int(), z.literal('all')]),
    timeZone: z.string(),
    libraryId: z.string().uuid().nullable(),
    booksAdded: z.number().int().nonnegative(),
    authorsAdded: z.number().int().nonnegative(),
    sessionsCount: z.number().int().nonnegative(),
    totalListeningSec: z.number().nonnegative(),
    activeUsersCount: z.number().int().nonnegative(),
    totalBooksCount: z.number().int().nonnegative(),
    totalSizeBytes: z.number().nonnegative(),
    addedSizeBytes: z.number().nonnegative(),
    totalDurationSec: z.number().nonnegative(),
    addedDurationSec: z.number().nonnegative(),
    topGenres: z.array(LibraryCountItemSchema),
    topAuthors: z.array(LibraryCountItemSchema),
    sampleAdditions: z.array(ServerAdditionItemSchema),
    collageCovers: z.array(z.string()),
  })
  .openapi('ServerYearInReview');

// ---------------------------------------------------------------------------
// Route Definitions
// ---------------------------------------------------------------------------

const upsertSessionRoute = createRoute({
  method: 'put',
  path: '/stats/sessions/{id}',
  tags: ['Stats'],
  summary: 'Create or update a listening session by client-generated UUID',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpsertListeningSessionBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Listening session saved',
      content: {
        'application/json': {
          schema: z.object({ session: ListeningSessionItemSchema }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listSessionsRoute = createRoute({
  method: 'get',
  path: '/stats/sessions',
  tags: ['Stats'],
  summary: 'List listening sessions for the current user',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      bookId: z.string().uuid().optional(),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      range: StatsRangeSchema.optional(),
      tz: z.string().max(100).optional(),
      q: z.string().trim().max(120).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional().default(25),
      offset: z.coerce.number().int().min(0).optional().default(0),
      minDurationSec: z.coerce.number().min(0).optional().default(1),
    }),
  },
  responses: {
    200: {
      description: 'Paginated listening sessions',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int().nonnegative(),
            totalDurationSec: z.number().nonnegative(),
            avgDurationSec: z.number().nonnegative(),
            items: z.array(ListeningSessionItemSchema),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const deleteSessionRoute = createRoute({
  method: 'delete',
  path: '/stats/sessions/{id}',
  tags: ['Stats'],
  summary: 'Delete one of your listening sessions',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Session deleted',
      content: { 'application/json': { schema: z.object({ deleted: z.boolean() }) } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Session not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getUserStatsRoute = createRoute({
  method: 'get',
  path: '/stats/me',
  tags: ['Stats'],
  summary: 'Get listening statistics, trend chart, heatmap, streak, and recent sessions',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      tz: z.string().max(100).optional(),
      libraryId: z.string().uuid().optional(),
      range: StatsRangeSchema.optional().default('30d'),
    }),
  },
  responses: {
    200: {
      description: 'User listening stats',
      content: { 'application/json': { schema: UserStatsResponseSchema } },
    },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getStatsInsightsRoute = createRoute({
  method: 'get',
  path: '/stats/insights',
  tags: ['Stats'],
  summary: 'Get leaderboards, listening habits deep-dive, and reading pace insights',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      tz: z.string().max(100).optional(),
      libraryId: z.string().uuid().optional(),
      range: StatsRangeSchema.optional().default('30d'),
    }),
  },
  responses: {
    200: {
      description: 'Listening insights and leaderboards',
      content: { 'application/json': { schema: StatsInsightsResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getLibraryStatsRoute = createRoute({
  method: 'get',
  path: '/stats/library',
  tags: ['Stats'],
  summary: 'Get personal collection stats and admin-only server media health metrics',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Library and collection statistics',
      content: { 'application/json': { schema: LibraryStatsResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getPersonalYearInReviewRoute = createRoute({
  method: 'get',
  path: '/stats/year-in-review/{year}',
  tags: ['Stats'],
  summary: 'Get Personal Year in Review stats for a specific calendar year or all time',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      year: YearParamSchema,
    }),
    query: z.object({
      tz: z.string().max(100).optional(),
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Personal Year in Review',
      content: { 'application/json': { schema: PersonalYearInReviewSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getServerYearInReviewRoute = createRoute({
  method: 'get',
  path: '/stats/server-year-in-review/{year}',
  tags: ['Stats'],
  summary: 'Get Server Year in Review stats for a specific calendar year or all time (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      year: YearParamSchema,
    }),
    query: z.object({
      tz: z.string().max(100).optional(),
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Server Year in Review',
      content: { 'application/json': { schema: ServerYearInReviewSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin access required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

// ---------------------------------------------------------------------------
// Router Implementation
// ---------------------------------------------------------------------------

export function createStatsRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('/stats/*', requireAuth);
  router.use('/stats/server-year-in-review/*', requireAdmin);

  // 1. Upsert listening session (idempotent client UUID)
  router.openapi(upsertSessionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
        title: books.title,
        author: books.author,
        coverPath: books.coverPath,
        coverHash: books.coverHash,
        updatedAt: books.updatedAt,
      })
      .from(books)
      .where(eq(books.id, body.bookId))
      .get();

    if (!book || !canAccessBook(auth, book)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existing = deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.id, id))
      .get();

    if (existing && existing.userId !== auth.userId) {
      return c.json({ error: 'Session not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    const startedIso = new Date(Date.parse(body.startedAt)).toISOString();
    const endedIso = new Date(Date.parse(body.endedAt)).toISOString();
    const normalizedEndedIso =
      Date.parse(endedIso) < Date.parse(startedIso) ? startedIso : endedIso;

    if (existing) {
      const nextTimeListeningSec = Math.max(existing.timeListeningSec, body.timeListeningSec);
      const nextEndedAt =
        Date.parse(normalizedEndedIso) > Date.parse(existing.endedAt)
          ? normalizedEndedIso
          : existing.endedAt;
      const nextStartedAt =
        Date.parse(startedIso) < Date.parse(existing.startedAt) ? startedIso : existing.startedAt;

      deps.db
        .update(listeningSessions)
        .set({
          bookId: book.id,
          libraryId: book.libraryId,
          bookTitle: book.title,
          bookAuthor: book.author,
          startedAt: nextStartedAt,
          endedAt: nextEndedAt,
          timeListeningSec: nextTimeListeningSec,
          endPositionSec: body.endPositionSec,
          playbackRate: body.playbackRate,
          updatedAt: nowIso,
        })
        .where(eq(listeningSessions.id, id))
        .run();

      const updated = deps.db
        .select()
        .from(listeningSessions)
        .where(eq(listeningSessions.id, id))
        .get()!;

      return c.json({ session: serializeListeningSession(updated, book) }, 200);
    }

    const newRow: ListeningSession = {
      id,
      userId: auth.userId,
      bookId: book.id,
      libraryId: book.libraryId,
      deviceSessionId: auth.sessionId,
      bookTitle: book.title,
      bookAuthor: book.author,
      startedAt: startedIso,
      endedAt: normalizedEndedIso,
      timeListeningSec: body.timeListeningSec,
      startPositionSec: body.startPositionSec,
      endPositionSec: body.endPositionSec,
      playbackRate: body.playbackRate,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    deps.db.insert(listeningSessions).values(newRow).run();

    return c.json({ session: serializeListeningSession(newRow, book) }, 200);
  });

  // 2. Paginated listening sessions list
  router.openapi(listSessionsRoute, (c) => {
    const auth = c.get('auth');
    const {
      libraryId,
      bookId,
      date,
      range,
      tz: rawTz,
      q,
      limit,
      offset,
      minDurationSec,
    } = c.req.valid('query');
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json({ total: 0, totalDurationSec: 0, avgDurationSec: 0, items: [] }, 200);
    }

    const tz = resolveTimeZone(rawTz);
    const toDateKey = date || (range && range !== 'all') ? createDateKeyFormatter(tz) : null;
    const rangeStartDateKey =
      !date && range && range !== 'all'
        ? resolveStatsRangeBounds(range as StatsRange, toDateKey!(new Date())).startDateKey
        : null;

    const conditions = [
      eq(listeningSessions.userId, auth.userId),
      gte(listeningSessions.timeListeningSec, minDurationSec),
    ];
    if (libraryId) {
      conditions.push(eq(listeningSessions.libraryId, libraryId));
    }
    if (bookId) {
      conditions.push(eq(listeningSessions.bookId, bookId));
    }
    if (q && q.length > 0) {
      const pattern = `%${q.toLowerCase()}%`;
      conditions.push(
        or(
          sql`LOWER(${listeningSessions.bookTitle}) LIKE ${pattern}`,
          sql`LOWER(COALESCE(${listeningSessions.bookAuthor}, '')) LIKE ${pattern}`
        )!
      );
    }
    if (date) {
      const minIso = `${addDaysToDateKey(date, -1)}T00:00:00.000Z`;
      const maxIso = `${addDaysToDateKey(date, 2)}T00:00:00.000Z`;
      conditions.push(gte(listeningSessions.startedAt, minIso));
      conditions.push(lte(listeningSessions.startedAt, maxIso));
    } else if (rangeStartDateKey) {
      const minIso = `${addDaysToDateKey(rangeStartDateKey, -1)}T00:00:00.000Z`;
      conditions.push(gte(listeningSessions.startedAt, minIso));
    }

    const restricted = isContentRestricted(auth);
    const whereClause = and(...conditions);

    if (!restricted && !date && !rangeStartDateKey) {
      const aggRow = deps.db
        .select({
          total: sql<number>`COUNT(*)`,
          totalDurationSec: sql<number>`COALESCE(SUM(${listeningSessions.timeListeningSec}), 0)`,
        })
        .from(listeningSessions)
        .where(whereClause)
        .get();
      const total = aggRow?.total ?? 0;
      const totalDurationSec = Math.round((aggRow?.totalDurationSec ?? 0) * 100) / 100;
      const avgDurationSec = total > 0 ? Math.round((totalDurationSec / total) * 100) / 100 : 0;

      const pageRows =
        total === 0
          ? []
          : deps.db
              .select({
                session: listeningSessions,
                coverPath: books.coverPath,
                coverHash: books.coverHash,
                bookUpdatedAt: books.updatedAt,
              })
              .from(listeningSessions)
              .leftJoin(books, eq(listeningSessions.bookId, books.id))
              .where(whereClause)
              .orderBy(desc(listeningSessions.endedAt), desc(listeningSessions.startedAt))
              .limit(limit)
              .offset(offset)
              .all();

      return c.json(
        {
          total,
          totalDurationSec,
          avgDurationSec,
          items: pageRows.map((r) =>
            serializeListeningSession(r.session, {
              coverPath: r.coverPath,
              coverHash: r.coverHash,
              updatedAt: r.bookUpdatedAt,
            })
          ),
        },
        200
      );
    }

    const allMatching = deps.db
      .select({
        session: listeningSessions,
        bookIdJoined: books.id,
        bookLibraryId: books.libraryId,
        bookExplicit: books.explicit,
        coverPath: books.coverPath,
        coverHash: books.coverHash,
        bookUpdatedAt: books.updatedAt,
      })
      .from(listeningSessions)
      .leftJoin(books, eq(listeningSessions.bookId, books.id))
      .where(whereClause)
      .orderBy(desc(listeningSessions.endedAt), desc(listeningSessions.startedAt))
      .all()
      .filter((r) => {
        if (date && toDateKey && toDateKey(new Date(r.session.startedAt)) !== date) {
          return false;
        }
        if (
          rangeStartDateKey &&
          toDateKey &&
          toDateKey(new Date(r.session.startedAt)) < rangeStartDateKey
        ) {
          return false;
        }
        if (!restricted) return true;
        if (r.bookIdJoined) {
          return canAccessBook(auth, {
            libraryId: r.bookLibraryId,
            explicit: Boolean(r.bookExplicit),
            missingAt: null,
          });
        }
        return canAccessLibrary(auth, r.session.libraryId);
      });

    const total = allMatching.length;
    const totalDurationSec =
      Math.round(
        allMatching.reduce((sum, r) => sum + Math.max(0, r.session.timeListeningSec), 0) * 100
      ) / 100;
    const avgDurationSec = total > 0 ? Math.round((totalDurationSec / total) * 100) / 100 : 0;
    const sliced = allMatching.slice(offset, offset + limit);

    return c.json(
      {
        total,
        totalDurationSec,
        avgDurationSec,
        items: sliced.map((r) =>
          serializeListeningSession(r.session, {
            coverPath: r.coverPath,
            coverHash: r.coverHash,
            updatedAt: r.bookUpdatedAt,
          })
        ),
      },
      200
    );
  });

  // 3. Delete a listening session
  router.openapi(deleteSessionRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');

    const existing = deps.db
      .select({ id: listeningSessions.id, userId: listeningSessions.userId })
      .from(listeningSessions)
      .where(and(eq(listeningSessions.id, id), eq(listeningSessions.userId, auth.userId)))
      .get();

    if (!existing) {
      return c.json({ error: 'Listening session not found' }, 404);
    }

    deps.db.delete(listeningSessions).where(eq(listeningSessions.id, id)).run();
    return c.json({ deleted: true }, 200);
  });

  // 4. User Stats Dashboard ("Your Stats")
  router.openapi(getUserStatsRoute, (c) => {
    const auth = c.get('auth');
    const { tz: rawTz, libraryId, range } = c.req.valid('query');
    const tz = resolveTimeZone(rawTz);
    const todayKey = createDateKeyFormatter(tz)(new Date());
    const params = { tz, todayKey, libraryId, range: range as StatsRange };

    const etag = computeUserStatsEtag(deps.db, auth, params);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    return c.json(buildUserStats(deps.db, auth, params), 200);
  });

  // 5. Personal Year in Review (supports specific calendar year or 'all')
  router.openapi(getPersonalYearInReviewRoute, (c) => {
    const auth = c.get('auth');
    const { year } = c.req.valid('param');
    const { tz: rawTz, libraryId } = c.req.valid('query');
    return c.json(buildPersonalYearInReview(deps.db, auth, { year, rawTz, libraryId }), 200);
  });

  // 6. Server Year in Review (Admin only, supports specific calendar year or 'all')
  router.openapi(getServerYearInReviewRoute, (c) => {
    const { year } = c.req.valid('param');
    const { tz: rawTz, libraryId } = c.req.valid('query');
    return c.json(buildServerYearInReview(deps.db, { year, rawTz, libraryId }), 200);
  });

  // 7. Insights & Leaderboards (driven by global timeframe + library filter)
  router.openapi(getStatsInsightsRoute, (c) => {
    const auth = c.get('auth');
    const { tz: rawTz, libraryId, range } = c.req.valid('query');
    return c.json(
      buildStatsInsights(deps.db, auth, { rawTz, libraryId, range: range as StatsRange }),
      200
    );
  });

  // 8. Library / Collection Stats + Admin-Only Server & Media Health
  router.openapi(getLibraryStatsRoute, (c) => {
    const auth = c.get('auth');
    const { libraryId } = c.req.valid('query');
    return c.json(buildLibraryStats(deps.db, auth, { libraryId }), 200);
  });

  return router;
}
