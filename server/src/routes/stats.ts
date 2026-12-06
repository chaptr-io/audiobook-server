import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  type ListeningSession,
  listeningSessions,
  narrators,
  progress,
  series,
  tracks,
  users,
} from '../db/schema';
import { computeWeakEtag, isNotModified } from '../lib/etag';
import {
  buildAccessibleBooksConditions,
  canAccessBook,
  canAccessLibrary,
  getAccessScopeEtagKey,
  isContentRestricted,
} from '../lib/permissions';
import { buildBookCoverUrl } from '../lib/serializers';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import {
  bucketBookLengths,
  buildTrendSeries,
  computeCompletionAndPace,
  computeHourlyBreakdown,
  resolveStatsRangeBounds,
  type StatsRange,
} from '../services/stats/aggregations';
import {
  addDaysToDateKey,
  computeStreaks,
  createDateKeyFormatter,
  createHourFormatter,
  MONTH_NAMES,
  parseDateKey,
  resolveTimeZone,
  safeParseStringArray,
  serializeListeningSession,
  WEEKDAY_SHORT,
  weekdayIndexForDateKey,
  weekdayLabelForDateKey,
} from '../services/stats/date-utils';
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
      tz: z.string().optional(),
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
      tz: z.string().optional(),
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
      tz: z.string().optional(),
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
      tz: z.string().optional(),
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
      tz: z.string().optional(),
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
      return c.json({ error: 'Forbidden' }, 403);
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
      // Narrow in SQLite to a ±1 day UTC window around the requested local date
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

    // Fast path: unrestricted users without local-date post-filtering can paginate directly in SQLite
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
    const toDateKey = createDateKeyFormatter(tz);
    const todayKey = toDateKey(new Date());
    const currentYear = parseDateKey(todayKey).year;
    const rangeBounds = resolveStatsRangeBounds(range as StatsRange, todayKey);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    const restricted = isContentRestricted(auth);

    // Fetch all user listening sessions (filtered by library & access scope)
    const sessionConditions = [eq(listeningSessions.userId, auth.userId)];
    if (libraryId) {
      sessionConditions.push(eq(listeningSessions.libraryId, libraryId));
    }

    const sessionStamp = scope.impossible
      ? { count: 0, maxEndedAt: '', maxStartedAt: '', maxUpdatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxEndedAt: sql<string>`coalesce(max(${listeningSessions.endedAt}), '')`,
            maxStartedAt: sql<string>`coalesce(max(${listeningSessions.startedAt}), '')`,
            maxUpdatedAt: sql<string>`coalesce(max(${listeningSessions.updatedAt}), '')`,
          })
          .from(listeningSessions)
          .where(and(...sessionConditions))
          .get();

    const finishedStamp = scope.impossible
      ? { count: 0, maxUpdatedAt: '' }
      : deps.db
          .select({
            count: sql<number>`count(*)`,
            maxUpdatedAt: sql<string>`coalesce(max(${progress.serverUpdatedAt}), '')`,
          })
          .from(progress)
          .where(and(eq(progress.userId, auth.userId), eq(progress.isFinished, true)))
          .get();

    const etag = computeWeakEtag([
      'stats-me-v1',
      auth.userId,
      getAccessScopeEtagKey(auth),
      libraryId,
      range,
      tz,
      todayKey,
      sessionStamp?.count ?? 0,
      sessionStamp?.maxEndedAt ?? '',
      sessionStamp?.maxStartedAt ?? '',
      sessionStamp?.maxUpdatedAt ?? '',
      finishedStamp?.count ?? 0,
      finishedStamp?.maxUpdatedAt ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    const sessionRows = scope.impossible
      ? []
      : deps.db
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
          .where(and(...sessionConditions))
          .orderBy(desc(listeningSessions.endedAt), desc(listeningSessions.startedAt))
          .all()
          .filter((r) => {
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

    // Fetch all finished books for user (joined to books for duration & library filter)
    const finishedRows = scope.impossible
      ? []
      : deps.db
          .select({
            bookId: progress.bookId,
            finishedAt: progress.finishedAt,
            creditDuration: progress.creditDuration,
            durationSec: books.durationSec,
            libraryId: books.libraryId,
          })
          .from(progress)
          .innerJoin(books, eq(progress.bookId, books.id))
          .where(
            and(
              eq(progress.userId, auth.userId),
              eq(progress.isFinished, true),
              ...scope.conditions
            )
          )
          .all();

    // Aggregate daily tracked listening, playback speed, time-of-day, & per-book logged time
    const toHour = createHourFormatter(tz);
    const dailySeconds = new Map<string, number>();
    const loggedByBook = new Map<string, number>();
    const yearsSet = new Set<number>([currentYear]);
    const timeOfDaySec: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
      morning: 0,
      afternoon: 0,
      evening: 0,
      night: 0,
    };
    let trackedListeningSec = 0;
    let effectiveBookListeningSec = 0;

    for (const row of sessionRows) {
      const sec = Math.max(0, row.session.timeListeningSec);
      const rate = row.session.playbackRate > 0 ? row.session.playbackRate : 1;
      trackedListeningSec += sec;
      effectiveBookListeningSec += sec * rate;

      if (row.session.bookId) {
        loggedByBook.set(row.session.bookId, (loggedByBook.get(row.session.bookId) ?? 0) + sec);
      }

      if (sec >= 1) {
        const startedDate = new Date(row.session.startedAt);
        const key = toDateKey(startedDate);
        dailySeconds.set(key, (dailySeconds.get(key) ?? 0) + sec);
        yearsSet.add(parseDateKey(key).year);

        const hour = toHour(startedDate);
        if (hour >= 5 && hour < 12) timeOfDaySec.morning += sec;
        else if (hour >= 12 && hour < 17) timeOfDaySec.afternoon += sec;
        else if (hour >= 17 && hour < 22) timeOfDaySec.evening += sec;
        else timeOfDaySec.night += sec;
      }
    }

    const avgPlaybackRate =
      trackedListeningSec > 0
        ? Math.round((effectiveBookListeningSec / trackedListeningSec) * 100) / 100
        : 1;

    const totalTodSec =
      timeOfDaySec.morning + timeOfDaySec.afternoon + timeOfDaySec.evening + timeOfDaySec.night;
    const timeOfDayBreakdown: Array<{
      key: 'morning' | 'afternoon' | 'evening' | 'night';
      label: string;
      seconds: number;
      percentage: number;
    }> = [
      {
        key: 'morning',
        label: 'Morning',
        seconds: Math.round(timeOfDaySec.morning * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.morning / totalTodSec) * 100) : 0,
      },
      {
        key: 'afternoon',
        label: 'Afternoon',
        seconds: Math.round(timeOfDaySec.afternoon * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.afternoon / totalTodSec) * 100) : 0,
      },
      {
        key: 'evening',
        label: 'Evening',
        seconds: Math.round(timeOfDaySec.evening * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.evening / totalTodSec) * 100) : 0,
      },
      {
        key: 'night',
        label: 'Night',
        seconds: Math.round(timeOfDaySec.night * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.night / totalTodSec) * 100) : 0,
      },
    ];

    const weekdayTotals = new Array<number>(7).fill(0);
    const weekdayActiveCounts = new Array<number>(7).fill(0);
    for (const [dateKey, sec] of dailySeconds.entries()) {
      if (sec >= 1) {
        const dow = weekdayIndexForDateKey(dateKey);
        weekdayTotals[dow] = (weekdayTotals[dow] ?? 0) + sec;
        weekdayActiveCounts[dow] = (weekdayActiveCounts[dow] ?? 0) + 1;
      }
    }
    const weekdayBreakdown = WEEKDAY_SHORT.map((label, dayIndex) => {
      const totalSec = weekdayTotals[dayIndex] ?? 0;
      const count = weekdayActiveCounts[dayIndex] ?? 0;
      return {
        dayIndex,
        label,
        totalSeconds: Math.round(totalSec * 100) / 100,
        avgSeconds: count > 0 ? Math.round((totalSec / count) * 100) / 100 : 0,
      };
    });

    // Calculate credited duration for manually-finished books (never double-counting logged sessions)
    let finishedCreditSec = 0;
    let booksFinishedThisYear = 0;
    let rangeBooksFinished = 0;
    let rangeCreditedSec = 0;
    for (const f of finishedRows) {
      const finishedDateKey = f.finishedAt ? toDateKey(new Date(f.finishedAt)) : null;
      if (finishedDateKey) {
        const finishedYear = parseDateKey(finishedDateKey).year;
        yearsSet.add(finishedYear);
        if (finishedYear === currentYear) {
          booksFinishedThisYear++;
        }
      }
      const inRange =
        rangeBounds.startDateKey === null ||
        (finishedDateKey !== null && finishedDateKey >= rangeBounds.startDateKey);
      if (inRange) {
        rangeBooksFinished++;
      }
      if (f.creditDuration) {
        const logged = loggedByBook.get(f.bookId) ?? 0;
        const credit = Math.max(0, (f.durationSec ?? 0) - logged);
        finishedCreditSec += credit;
        if (inRange) {
          rangeCreditedSec += credit;
        }
      }
    }

    // Timeframe-scoped tracked listening metrics
    let rangeTrackedSec = 0;
    let rangeDaysListened = 0;
    let rangeBestDaySec = 0;
    for (const [dateKey, sec] of dailySeconds.entries()) {
      if (sec < 1) continue;
      if (rangeBounds.startDateKey !== null && dateKey < rangeBounds.startDateKey) continue;
      rangeTrackedSec += sec;
      rangeDaysListened++;
      if (sec > rangeBestDaySec) rangeBestDaySec = sec;
    }
    const rangeListeningSec = rangeTrackedSec + rangeCreditedSec;
    const rangeDailyAverageSec =
      rangeBounds.dayCount !== null
        ? rangeTrackedSec / rangeBounds.dayCount
        : rangeDaysListened > 0
          ? rangeTrackedSec / rangeDaysListened
          : 0;
    const todayListeningSec = dailySeconds.get(todayKey) ?? 0;
    const { granularity: trendGranularity, points: trendPoints } = buildTrendSeries(
      dailySeconds,
      range as StatsRange,
      todayKey
    );

    // For admins, also include years when books were added to the server for Year in Review picker
    if (auth.role === 'admin') {
      const bookYearBounds = deps.db
        .select({
          minCreatedAt: sql<string>`MIN(${books.createdAt})`,
          maxCreatedAt: sql<string>`MAX(${books.createdAt})`,
        })
        .from(books)
        .where(and(isNull(books.missingAt), ...(libraryId ? [eq(books.libraryId, libraryId)] : [])))
        .groupBy(sql`substr(${books.createdAt}, 1, 4)`)
        .all();
      for (const row of bookYearBounds) {
        if (row.minCreatedAt) {
          yearsSet.add(parseDateKey(toDateKey(new Date(row.minCreatedAt))).year);
        }
        if (row.maxCreatedAt) {
          yearsSet.add(parseDateKey(toDateKey(new Date(row.maxCreatedAt))).year);
        }
      }
    }

    const totalListeningSec = trackedListeningSec + finishedCreditSec;

    // Last 7 days series (today-6 through today)
    const last7Days: Array<{ date: string; label: string; seconds: number; minutes: number }> = [];
    let weekListeningSec = 0;
    let bestDaySec = 0;
    for (let offset = -6; offset <= 0; offset++) {
      const dateKey = addDaysToDateKey(todayKey, offset);
      const seconds = dailySeconds.get(dateKey) ?? 0;
      weekListeningSec += seconds;
      if (seconds > bestDaySec) bestDaySec = seconds;
      last7Days.push({
        date: dateKey,
        label: weekdayLabelForDateKey(dateKey),
        seconds: Math.round(seconds * 100) / 100,
        minutes: Math.round(seconds / 60),
      });
    }

    let bestDayAllTimeSec = 0;
    const activeDates = new Set<string>();
    for (const [dateKey, sec] of dailySeconds.entries()) {
      if (sec >= 1) {
        activeDates.add(dateKey);
        if (sec > bestDayAllTimeSec) bestDayAllTimeSec = sec;
      }
    }

    const { currentStreakDays, longestStreakDays } = computeStreaks(activeDates, todayKey);

    // 365-day heatmap (ending today)
    const heatmapStartDate = addDaysToDateKey(todayKey, -364);
    const heatmapEndDate = todayKey;
    const heatmapDays: Array<{ date: string; seconds: number }> = [];
    for (const [dateKey, sec] of dailySeconds.entries()) {
      if (dateKey >= heatmapStartDate && dateKey <= heatmapEndDate && sec >= 1) {
        heatmapDays.push({ date: dateKey, seconds: Math.round(sec * 100) / 100 });
      }
    }
    heatmapDays.sort((a, b) => a.date.localeCompare(b.date));

    // Recent 10 sessions (preferring >= 5s to keep list clean, fallback to >= 1s)
    const meaningfulSessions = sessionRows.filter((r) => r.session.timeListeningSec >= 5);
    const recentPool =
      meaningfulSessions.length > 0
        ? meaningfulSessions
        : sessionRows.filter((r) => r.session.timeListeningSec >= 1);
    const recentSessions = recentPool.slice(0, 10).map((r) =>
      serializeListeningSession(r.session, {
        coverPath: r.coverPath,
        coverHash: r.coverHash,
        updatedAt: r.bookUpdatedAt,
      })
    );

    const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

    return c.json(
      {
        timeZone: tz,
        libraryId: libraryId ?? null,
        range: range as StatsRange,
        itemsFinished: finishedRows.length,
        booksFinishedThisYear,
        daysListened: activeDates.size,
        totalListeningSec: Math.round(totalListeningSec * 100) / 100,
        trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
        finishedCreditSec: Math.round(finishedCreditSec * 100) / 100,
        todayListeningSec: Math.round(todayListeningSec * 100) / 100,
        rangeListeningSec: Math.round(rangeListeningSec * 100) / 100,
        rangeTrackedSec: Math.round(rangeTrackedSec * 100) / 100,
        rangeCreditedSec: Math.round(rangeCreditedSec * 100) / 100,
        rangeDaysListened,
        rangeDailyAverageSec: Math.round(rangeDailyAverageSec * 100) / 100,
        rangeBestDaySec: Math.round(rangeBestDaySec * 100) / 100,
        rangeBooksFinished,
        trendGranularity,
        trendPoints,
        weekListeningSec: Math.round(weekListeningSec * 100) / 100,
        dailyAverageSec: Math.round((weekListeningSec / 7) * 100) / 100,
        bestDaySec: Math.round(bestDaySec * 100) / 100,
        bestDayAllTimeSec: Math.round(bestDayAllTimeSec * 100) / 100,
        daysInARow: currentStreakDays,
        longestStreakDays,
        avgPlaybackRate,
        effectiveBookListeningSec: Math.round(effectiveBookListeningSec * 100) / 100,
        timeOfDayBreakdown,
        weekdayBreakdown,
        last7Days,
        daysListenedLastYear: heatmapDays.length,
        heatmapStartDate,
        heatmapEndDate,
        heatmapDays,
        recentSessions,
        availableYears,
      },
      200
    );
  });

  // 5. Personal Year in Review (supports specific calendar year or 'all')
  router.openapi(getPersonalYearInReviewRoute, (c) => {
    const auth = c.get('auth');
    const { year } = c.req.valid('param');
    const isAllTime = year === 'all';
    const { tz: rawTz, libraryId } = c.req.valid('query');
    const tz = resolveTimeZone(rawTz);
    const toDateKey = createDateKeyFormatter(tz);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    const restricted = isContentRestricted(auth);

    // All sessions for user (we need all-time per-book logged sec to prevent double-crediting finished books)
    const allUserSessions = scope.impossible
      ? []
      : deps.db
          .select({
            session: listeningSessions,
            bookIdJoined: books.id,
            bookLibraryId: books.libraryId,
            bookExplicit: books.explicit,
          })
          .from(listeningSessions)
          .leftJoin(books, eq(listeningSessions.bookId, books.id))
          .where(
            and(
              eq(listeningSessions.userId, auth.userId),
              ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
            )
          )
          .all()
          .filter((r) => {
            if (!restricted) return true;
            if (r.bookIdJoined) {
              return canAccessBook(auth, {
                libraryId: r.bookLibraryId,
                explicit: Boolean(r.bookExplicit),
                missingAt: null,
              });
            }
            return canAccessLibrary(auth, r.session.libraryId);
          })
          .map((r) => r.session);

    const loggedAllTimeByBook = new Map<string, number>();
    const yearSessions: ListeningSession[] = [];
    for (const s of allUserSessions) {
      const sec = Math.max(0, s.timeListeningSec);
      if (s.bookId) {
        loggedAllTimeByBook.set(s.bookId, (loggedAllTimeByBook.get(s.bookId) ?? 0) + sec);
      }
      const dateKey = toDateKey(new Date(s.startedAt));
      if (isAllTime || parseDateKey(dateKey).year === year) {
        yearSessions.push(s);
      }
    }

    // Finished books in this year
    const allFinished = scope.impossible
      ? []
      : deps.db
          .select({
            bookId: progress.bookId,
            finishedAt: progress.finishedAt,
            creditDuration: progress.creditDuration,
            title: books.title,
            author: books.author,
            narrator: books.narrator,
            genresJson: books.genresJson,
            coverPath: books.coverPath,
            coverHash: books.coverHash,
            updatedAt: books.updatedAt,
            durationSec: books.durationSec,
            libraryId: books.libraryId,
          })
          .from(progress)
          .innerJoin(books, eq(progress.bookId, books.id))
          .where(
            and(
              eq(progress.userId, auth.userId),
              eq(progress.isFinished, true),
              ...scope.conditions
            )
          )
          .all();

    const finishedInYear = allFinished.filter((f) => {
      if (!f.finishedAt) return false;
      return isAllTime || parseDateKey(toDateKey(new Date(f.finishedAt))).year === year;
    });

    // Compute per-book time contribution in this year & monthly breakdown
    const bookYearSeconds = new Map<string, number>();
    const monthlySeconds = new Array<number>(12).fill(0);
    const activeDatesInYear = new Set<string>();
    const listenedBookIds = new Set<string>();

    let trackedListeningSec = 0;
    for (const s of yearSessions) {
      const sec = Math.max(0, s.timeListeningSec);
      trackedListeningSec += sec;
      const dateKey = toDateKey(new Date(s.startedAt));
      const { month } = parseDateKey(dateKey);
      if (month >= 1 && month <= 12) {
        monthlySeconds[month - 1] = (monthlySeconds[month - 1] ?? 0) + sec;
      }
      if (sec >= 1) {
        activeDatesInYear.add(dateKey);
      }
      if (s.bookId) {
        listenedBookIds.add(s.bookId);
        bookYearSeconds.set(s.bookId, (bookYearSeconds.get(s.bookId) ?? 0) + sec);
      }
    }

    let finishedCreditSec = 0;
    for (const f of finishedInYear) {
      listenedBookIds.add(f.bookId);
      if (f.creditDuration) {
        const loggedAllTime = loggedAllTimeByBook.get(f.bookId) ?? 0;
        const credit = Math.max(0, (f.durationSec ?? 0) - loggedAllTime);
        finishedCreditSec += credit;
        if (credit > 0) {
          bookYearSeconds.set(f.bookId, (bookYearSeconds.get(f.bookId) ?? 0) + credit);
          if (f.finishedAt) {
            const { month } = parseDateKey(toDateKey(new Date(f.finishedAt)));
            if (month >= 1 && month <= 12) {
              monthlySeconds[month - 1] = (monthlySeconds[month - 1] ?? 0) + credit;
            }
          }
        }
      }
    }

    // Load metadata + relational authors/narrators only for involved books
    const involvedBookIds = Array.from(listenedBookIds);
    const allBooksMeta =
      involvedBookIds.length > 0
        ? deps.db
            .select({
              id: books.id,
              title: books.title,
              author: books.author,
              narrator: books.narrator,
              genresJson: books.genresJson,
              coverPath: books.coverPath,
              coverHash: books.coverHash,
              updatedAt: books.updatedAt,
            })
            .from(books)
            .where(inArray(books.id, involvedBookIds))
            .all()
        : [];
    const bookMetaById = new Map(allBooksMeta.map((b) => [b.id, b]));

    const baRows =
      involvedBookIds.length > 0
        ? deps.db
            .select({
              bookId: bookAuthors.bookId,
              id: authors.id,
              name: authors.name,
            })
            .from(bookAuthors)
            .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
            .where(inArray(bookAuthors.bookId, involvedBookIds))
            .all()
        : [];
    const authorsByBook = new Map<string, Array<{ id: string; name: string }>>();
    for (const r of baRows) {
      const list = authorsByBook.get(r.bookId) ?? [];
      list.push({ id: r.id, name: r.name });
      authorsByBook.set(r.bookId, list);
    }

    const bnRows =
      involvedBookIds.length > 0
        ? deps.db
            .select({
              bookId: bookNarrators.bookId,
              id: narrators.id,
              name: narrators.name,
            })
            .from(bookNarrators)
            .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
            .where(inArray(bookNarrators.bookId, involvedBookIds))
            .all()
        : [];
    const narratorsByBook = new Map<string, Array<{ id: string; name: string }>>();
    for (const r of bnRows) {
      const list = narratorsByBook.get(r.bookId) ?? [];
      list.push({ id: r.id, name: r.name });
      narratorsByBook.set(r.bookId, list);
    }

    // Aggregate top authors, narrators, genres
    const authorStats = new Map<
      string,
      { id: string | null; name: string; sec: number; books: Set<string> }
    >();
    const narratorStats = new Map<
      string,
      { id: string | null; name: string; sec: number; books: Set<string> }
    >();
    const genreStats = new Map<string, { name: string; sec: number; books: Set<string> }>();

    for (const bookId of involvedBookIds) {
      const sec = bookYearSeconds.get(bookId) ?? 0;
      const meta = bookMetaById.get(bookId);
      if (!meta) continue;

      const bookAuthorList = authorsByBook.get(bookId);
      if (bookAuthorList && bookAuthorList.length > 0) {
        for (const a of bookAuthorList) {
          const entry = authorStats.get(a.id) ?? {
            id: a.id,
            name: a.name,
            sec: 0,
            books: new Set(),
          };
          entry.sec += sec;
          entry.books.add(bookId);
          authorStats.set(a.id, entry);
        }
      } else if (meta.author?.trim()) {
        const key = meta.author.trim().toLowerCase();
        const entry = authorStats.get(key) ?? {
          id: null,
          name: meta.author.trim(),
          sec: 0,
          books: new Set(),
        };
        entry.sec += sec;
        entry.books.add(bookId);
        authorStats.set(key, entry);
      }

      const bookNarratorList = narratorsByBook.get(bookId);
      if (bookNarratorList && bookNarratorList.length > 0) {
        for (const n of bookNarratorList) {
          const entry = narratorStats.get(n.id) ?? {
            id: n.id,
            name: n.name,
            sec: 0,
            books: new Set(),
          };
          entry.sec += sec;
          entry.books.add(bookId);
          narratorStats.set(n.id, entry);
        }
      } else if (meta.narrator?.trim()) {
        const key = meta.narrator.trim().toLowerCase();
        const entry = narratorStats.get(key) ?? {
          id: null,
          name: meta.narrator.trim(),
          sec: 0,
          books: new Set(),
        };
        entry.sec += sec;
        entry.books.add(bookId);
        narratorStats.set(key, entry);
      }

      const genres = safeParseStringArray(meta.genresJson);
      for (const g of genres) {
        const key = g.trim().toLowerCase();
        const entry = genreStats.get(key) ?? { name: g.trim(), sec: 0, books: new Set() };
        entry.sec += sec;
        entry.books.add(bookId);
        genreStats.set(key, entry);
      }
    }

    const topAuthors = Array.from(authorStats.values())
      .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
      .slice(0, 5)
      .map((a) => ({
        id: a.id,
        name: a.name,
        listeningSec: Math.round(a.sec * 100) / 100,
        bookCount: a.books.size,
      }));

    const topNarrators = Array.from(narratorStats.values())
      .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
      .slice(0, 5)
      .map((n) => ({
        id: n.id,
        name: n.name,
        listeningSec: Math.round(n.sec * 100) / 100,
        bookCount: n.books.size,
      }));

    const topGenres = Array.from(genreStats.values())
      .sort((a, b) => b.sec - a.sec || b.books.size - a.books.size)
      .slice(0, 5)
      .map((g) => ({
        id: null,
        name: g.name,
        listeningSec: Math.round(g.sec * 100) / 100,
        bookCount: g.books.size,
      }));

    const monthlyBreakdown = MONTH_NAMES.map((monthName, monthIndex) => ({
      monthIndex,
      monthName,
      listeningSec: Math.round((monthlySeconds[monthIndex] ?? 0) * 100) / 100,
    }));

    const topMonthCandidate = [...monthlyBreakdown].sort(
      (a, b) => b.listeningSec - a.listeningSec
    )[0];
    const topMonth =
      topMonthCandidate && topMonthCandidate.listeningSec > 0 ? topMonthCandidate : null;

    const streakRefDate = isAllTime ? toDateKey(new Date()) : `${year}-12-31`;
    const { longestStreakDays } = computeStreaks(activeDatesInYear, streakRefDate);

    const finishedBooks = finishedInYear
      .sort((a, b) => Date.parse(b.finishedAt!) - Date.parse(a.finishedAt!))
      .map((f) => ({
        id: f.bookId,
        title: f.title,
        author: f.author,
        coverUrl: buildBookCoverUrl(f.bookId, f.coverPath, f.coverHash, f.updatedAt),
        durationSec: f.durationSec,
        finishedAt: f.finishedAt!,
      }));

    // Build cover collage URLs from listened & finished books
    const collageCoverSet = new Set<string>();
    for (const f of finishedBooks) {
      if (f.coverUrl) collageCoverSet.add(f.coverUrl);
      if (collageCoverSet.size >= 20) break;
    }
    if (collageCoverSet.size < 20) {
      for (const bookId of involvedBookIds) {
        const meta = bookMetaById.get(bookId);
        const url = buildBookCoverUrl(bookId, meta?.coverPath, meta?.coverHash, meta?.updatedAt);
        if (url) collageCoverSet.add(url);
        if (collageCoverSet.size >= 20) break;
      }
    }

    return c.json(
      {
        year,
        timeZone: tz,
        libraryId: libraryId ?? null,
        booksFinished: finishedBooks.length,
        timeListeningSec: Math.round((trackedListeningSec + finishedCreditSec) * 100) / 100,
        trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
        finishedCreditSec: Math.round(finishedCreditSec * 100) / 100,
        sessionsCount: yearSessions.filter((s) => s.timeListeningSec >= 1).length,
        booksListenedCount: listenedBookIds.size,
        daysListened: activeDatesInYear.size,
        longestStreakDays,
        topNarrator: topNarrators[0] ?? null,
        topAuthor: topAuthors[0] ?? null,
        topGenre: topGenres[0] ?? null,
        topMonth,
        topNarrators,
        topAuthors,
        topGenres,
        monthlyBreakdown,
        finishedBooks,
        collageCovers: Array.from(collageCoverSet),
      },
      200
    );
  });

  // 6. Server Year in Review (Admin only, supports specific calendar year or 'all')
  router.openapi(getServerYearInReviewRoute, (c) => {
    const { year } = c.req.valid('param');
    const isAllTime = year === 'all';
    const { tz: rawTz, libraryId } = c.req.valid('query');
    const tz = resolveTimeZone(rawTz);
    const toDateKey = createDateKeyFormatter(tz);

    // All non-missing books (optionally filtered by library)
    const allBooks = deps.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        title: books.title,
        author: books.author,
        genresJson: books.genresJson,
        durationSec: books.durationSec,
        coverPath: books.coverPath,
        coverHash: books.coverHash,
        createdAt: books.createdAt,
        updatedAt: books.updatedAt,
      })
      .from(books)
      .where(and(isNull(books.missingAt), ...(libraryId ? [eq(books.libraryId, libraryId)] : [])))
      .orderBy(desc(books.createdAt))
      .all();

    const bookYearById = new Map<string, number>();
    const booksUpToYear = [];
    const booksAddedInYear = [];
    for (const b of allBooks) {
      const bYear = parseDateKey(toDateKey(new Date(b.createdAt))).year;
      bookYearById.set(b.id, bYear);
      if (isAllTime || bYear <= year) booksUpToYear.push(b);
      if (isAllTime || bYear === year) booksAddedInYear.push(b);
    }

    const booksUpToYearIds = new Set(booksUpToYear.map((b) => b.id));
    const booksAddedInYearIds = new Set(booksAddedInYear.map((b) => b.id));

    // Track sizes aggregated per book in SQL
    const trackSizeRows = deps.db
      .select({
        bookId: tracks.bookId,
        sizeBytes: sql<number>`COALESCE(SUM(${tracks.sizeBytes}), 0)`,
      })
      .from(tracks)
      .where(isNull(tracks.missingAt))
      .groupBy(tracks.bookId)
      .all();

    let totalSizeBytes = 0;
    let addedSizeBytes = 0;
    for (const t of trackSizeRows) {
      if (booksUpToYearIds.has(t.bookId)) {
        totalSizeBytes += t.sizeBytes;
      }
      if (booksAddedInYearIds.has(t.bookId)) {
        addedSizeBytes += t.sizeBytes;
      }
    }

    let totalDurationSec = 0;
    for (const b of booksUpToYear) {
      totalDurationSec += b.durationSec;
    }

    let addedDurationSec = 0;
    for (const b of booksAddedInYear) {
      addedDurationSec += b.durationSec;
    }

    // Authors added & top authors by book count
    const baRows = deps.db
      .select({
        bookId: bookAuthors.bookId,
        authorId: authors.id,
        authorName: authors.name,
        authorCreatedAt: authors.createdAt,
      })
      .from(bookAuthors)
      .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
      .all();

    const booksUpToYearById = new Map(booksUpToYear.map((b) => [b.id, b]));
    const authorEarliestBookYear = new Map<string, number>();
    const authorBookCount = new Map<string, { id: string; name: string; count: number }>();

    for (const r of baRows) {
      const b = booksUpToYearById.get(r.bookId);
      if (!b) continue;
      const entry = authorBookCount.get(r.authorId) ?? {
        id: r.authorId,
        name: r.authorName,
        count: 0,
      };
      entry.count++;
      authorBookCount.set(r.authorId, entry);

      const bYear = bookYearById.get(b.id)!;
      const prevMin = authorEarliestBookYear.get(r.authorId);
      if (prevMin === undefined || bYear < prevMin) {
        authorEarliestBookYear.set(r.authorId, bYear);
      }
    }

    let authorsAdded = 0;
    if (libraryId) {
      for (const firstYear of authorEarliestBookYear.values()) {
        if (isAllTime || firstYear === year) authorsAdded++;
      }
    } else {
      const allAuthors = deps.db
        .select({ id: authors.id, createdAt: authors.createdAt })
        .from(authors)
        .all();
      authorsAdded = isAllTime
        ? allAuthors.length
        : allAuthors.filter((a) => parseDateKey(toDateKey(new Date(a.createdAt))).year === year)
            .length;
    }

    // Top genres in collection up to year
    const genreCounts = new Map<string, { name: string; count: number }>();
    for (const b of booksUpToYear) {
      for (const g of safeParseStringArray(b.genresJson)) {
        const key = g.trim().toLowerCase();
        const entry = genreCounts.get(key) ?? { name: g.trim(), count: 0 };
        entry.count++;
        genreCounts.set(key, entry);
      }
    }

    const topGenres = Array.from(genreCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map((g) => ({ id: null, name: g.name, bookCount: g.count }));

    const topAuthors = Array.from(authorBookCount.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map((a) => ({ id: a.id, name: a.name, bookCount: a.count }));

    // Server-wide sessions & active users in this year
    const allSessions = deps.db
      .select()
      .from(listeningSessions)
      .where(libraryId ? eq(listeningSessions.libraryId, libraryId) : undefined)
      .all();

    let sessionsCount = 0;
    let totalListeningSec = 0;
    const activeUserIds = new Set<string>();
    const loggedByUserBook = new Map<string, number>();

    for (const s of allSessions) {
      const sec = Math.max(0, s.timeListeningSec);
      if (s.bookId) {
        const k = `${s.userId}:${s.bookId}`;
        loggedByUserBook.set(k, (loggedByUserBook.get(k) ?? 0) + sec);
      }
      const sYear = parseDateKey(toDateKey(new Date(s.startedAt))).year;
      if ((isAllTime || sYear === year) && sec >= 1) {
        sessionsCount++;
        totalListeningSec += sec;
        activeUserIds.add(s.userId);
      }
    }

    // Also include finished books credited durations for server-wide listening total & active users
    const allFinished = deps.db
      .select({
        userId: progress.userId,
        bookId: progress.bookId,
        finishedAt: progress.finishedAt,
        creditDuration: progress.creditDuration,
        durationSec: books.durationSec,
      })
      .from(progress)
      .innerJoin(books, eq(progress.bookId, books.id))
      .where(
        and(eq(progress.isFinished, true), ...(libraryId ? [eq(books.libraryId, libraryId)] : []))
      )
      .all();

    for (const f of allFinished) {
      if (!f.finishedAt) continue;
      if (!isAllTime && parseDateKey(toDateKey(new Date(f.finishedAt))).year !== year) continue;
      activeUserIds.add(f.userId);
      if (f.creditDuration) {
        const logged = loggedByUserBook.get(`${f.userId}:${f.bookId}`) ?? 0;
        totalListeningSec += Math.max(0, (f.durationSec ?? 0) - logged);
      }
    }

    // Sample additions (preferring books with covers, up to 20 so UI can pick 5 and shuffle on Refresh)
    const addedWithCovers = booksAddedInYear.filter((b) => Boolean(b.coverPath));
    const addedWithoutCovers = booksAddedInYear.filter((b) => !b.coverPath);
    const sampleAdditions = [...addedWithCovers, ...addedWithoutCovers].slice(0, 20).map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      coverUrl: buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt),
      durationSec: b.durationSec,
      createdAt: b.createdAt,
    }));

    // Collage covers
    const collageSource =
      addedWithCovers.length > 0
        ? addedWithCovers
        : booksUpToYear.filter((b) => Boolean(b.coverPath));
    const collageCovers = collageSource
      .slice(0, 24)
      .map((b) => buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt))
      .filter((u): u is string => u !== null);

    return c.json(
      {
        year,
        timeZone: tz,
        libraryId: libraryId ?? null,
        booksAdded: booksAddedInYear.length,
        authorsAdded,
        sessionsCount,
        totalListeningSec: Math.round(totalListeningSec * 100) / 100,
        activeUsersCount: activeUserIds.size,
        totalBooksCount: booksUpToYear.length,
        totalSizeBytes,
        addedSizeBytes,
        totalDurationSec: Math.round(totalDurationSec * 100) / 100,
        addedDurationSec: Math.round(addedDurationSec * 100) / 100,
        topGenres,
        topAuthors,
        sampleAdditions,
        collageCovers,
      },
      200
    );
  });

  // 7. Insights & Leaderboards (driven by global timeframe + library filter)
  router.openapi(getStatsInsightsRoute, (c) => {
    const auth = c.get('auth');
    const { tz: rawTz, libraryId, range } = c.req.valid('query');
    const tz = resolveTimeZone(rawTz);
    const toDateKey = createDateKeyFormatter(tz);
    const toHour = createHourFormatter(tz);
    const todayKey = toDateKey(new Date());
    const bounds = resolveStatsRangeBounds(range as StatsRange, todayKey);
    const scope = buildAccessibleBooksConditions(auth, libraryId);
    const restricted = isContentRestricted(auth);

    const sessionConditions = [eq(listeningSessions.userId, auth.userId)];
    if (libraryId) {
      sessionConditions.push(eq(listeningSessions.libraryId, libraryId));
    }

    const allSessions = scope.impossible
      ? []
      : deps.db
          .select({
            session: listeningSessions,
            bookIdJoined: books.id,
            bookLibraryId: books.libraryId,
            bookExplicit: books.explicit,
            bookGenresJson: books.genresJson,
          })
          .from(listeningSessions)
          .leftJoin(books, eq(listeningSessions.bookId, books.id))
          .where(and(...sessionConditions))
          .all()
          .filter((r) => {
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

    const allProgressRows = scope.impossible
      ? []
      : deps.db
          .select({
            bookId: progress.bookId,
            positionSec: progress.positionSec,
            isFinished: progress.isFinished,
            finishedAt: progress.finishedAt,
            creditDuration: progress.creditDuration,
            durationSec: books.durationSec,
            genresJson: books.genresJson,
          })
          .from(progress)
          .innerJoin(books, eq(progress.bookId, books.id))
          .where(and(eq(progress.userId, auth.userId), ...scope.conditions))
          .all();

    // All-time daily seconds & first session per book (for pace/backlog ETA)
    const allDailySeconds = new Map<string, number>();
    const allLoggedByBook = new Map<string, number>();
    const firstSessionByBook = new Map<string, string>();
    const rangeSessions: typeof allSessions = [];

    for (const row of allSessions) {
      const sec = Math.max(0, row.session.timeListeningSec);
      if (row.session.bookId) {
        allLoggedByBook.set(
          row.session.bookId,
          (allLoggedByBook.get(row.session.bookId) ?? 0) + sec
        );
        const prevFirst = firstSessionByBook.get(row.session.bookId);
        if (!prevFirst || row.session.startedAt < prevFirst) {
          firstSessionByBook.set(row.session.bookId, row.session.startedAt);
        }
      }
      if (sec >= 1) {
        const key = toDateKey(new Date(row.session.startedAt));
        allDailySeconds.set(key, (allDailySeconds.get(key) ?? 0) + sec);
        if (bounds.startDateKey === null || key >= bounds.startDateKey) {
          rangeSessions.push(row);
        }
      }
    }

    // Per-book listening seconds in the selected range (tracked + finished credit)
    const rangeBookSec = new Map<string, number>();
    const rangeFinishedBookIds = new Set<string>();
    const bookGenresById = new Map<string, string[]>();
    const rangeDailySeconds = new Map<string, number>();

    let trackedListeningSec = 0;
    let effectiveBookListeningSec = 0;
    const timeOfDaySec: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
      morning: 0,
      afternoon: 0,
      evening: 0,
      night: 0,
    };

    for (const row of rangeSessions) {
      const sec = Math.max(0, row.session.timeListeningSec);
      const rate = row.session.playbackRate > 0 ? row.session.playbackRate : 1;
      trackedListeningSec += sec;
      effectiveBookListeningSec += sec * rate;

      const startedDate = new Date(row.session.startedAt);
      const key = toDateKey(startedDate);
      rangeDailySeconds.set(key, (rangeDailySeconds.get(key) ?? 0) + sec);

      const hour = toHour(startedDate);
      if (hour >= 5 && hour < 12) timeOfDaySec.morning += sec;
      else if (hour >= 12 && hour < 17) timeOfDaySec.afternoon += sec;
      else if (hour >= 17 && hour < 22) timeOfDaySec.evening += sec;
      else timeOfDaySec.night += sec;

      if (row.session.bookId) {
        rangeBookSec.set(row.session.bookId, (rangeBookSec.get(row.session.bookId) ?? 0) + sec);
        if (row.bookGenresJson) {
          bookGenresById.set(row.session.bookId, safeParseStringArray(row.bookGenresJson));
        }
      }
    }

    const finishedBooksForPace: Array<{
      bookId: string;
      durationSec: number;
      finishedAt: string | null;
    }> = [];
    const inProgressBooksForPace: Array<{
      bookId: string;
      durationSec: number;
      positionSec: number;
    }> = [];

    for (const p of allProgressRows) {
      if (p.isFinished) {
        finishedBooksForPace.push({
          bookId: p.bookId,
          durationSec: p.durationSec ?? 0,
          finishedAt: p.finishedAt,
        });
        const finishedKey = p.finishedAt ? toDateKey(new Date(p.finishedAt)) : null;
        const inRange =
          bounds.startDateKey === null ||
          (finishedKey !== null && finishedKey >= bounds.startDateKey);
        if (inRange) {
          rangeFinishedBookIds.add(p.bookId);
          bookGenresById.set(p.bookId, safeParseStringArray(p.genresJson));
          if (p.creditDuration) {
            const logged = allLoggedByBook.get(p.bookId) ?? 0;
            const credit = Math.max(0, (p.durationSec ?? 0) - logged);
            if (credit > 0) {
              rangeBookSec.set(p.bookId, (rangeBookSec.get(p.bookId) ?? 0) + credit);
            }
          }
        }
      } else if (p.positionSec > 0) {
        inProgressBooksForPace.push({
          bookId: p.bookId,
          durationSec: p.durationSec ?? 0,
          positionSec: p.positionSec,
        });
      }
    }

    const relevantBookIds = Array.from(new Set([...rangeBookSec.keys(), ...rangeFinishedBookIds]));

    const authorAcc = new Map<
      string,
      {
        id: string | null;
        name: string;
        listeningSec: number;
        books: Set<string>;
        finished: Set<string>;
      }
    >();
    const narratorAcc = new Map<
      string,
      {
        id: string | null;
        name: string;
        listeningSec: number;
        books: Set<string>;
        finished: Set<string>;
      }
    >();
    const seriesAcc = new Map<
      string,
      {
        id: string | null;
        name: string;
        listeningSec: number;
        books: Set<string>;
        finished: Set<string>;
      }
    >();
    const genreAcc = new Map<
      string,
      {
        id: string | null;
        name: string;
        listeningSec: number;
        books: Set<string>;
        finished: Set<string>;
      }
    >();

    const addBucket = (
      map: Map<
        string,
        {
          id: string | null;
          name: string;
          listeningSec: number;
          books: Set<string>;
          finished: Set<string>;
        }
      >,
      key: string,
      id: string | null,
      name: string,
      bookId: string,
      sec: number,
      isFin: boolean
    ) => {
      let entry = map.get(key);
      if (!entry) {
        entry = { id, name, listeningSec: 0, books: new Set(), finished: new Set() };
        map.set(key, entry);
      }
      entry.listeningSec += sec;
      entry.books.add(bookId);
      if (isFin) entry.finished.add(bookId);
    };

    if (relevantBookIds.length > 0) {
      const baRows = deps.db
        .select({ bookId: bookAuthors.bookId, authorId: authors.id, authorName: authors.name })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .where(inArray(bookAuthors.bookId, relevantBookIds))
        .all();
      for (const r of baRows) {
        const sec = rangeBookSec.get(r.bookId) ?? 0;
        const isFin = rangeFinishedBookIds.has(r.bookId);
        if (sec > 0 || isFin) {
          addBucket(authorAcc, r.authorId, r.authorId, r.authorName, r.bookId, sec, isFin);
        }
      }

      const bnRows = deps.db
        .select({
          bookId: bookNarrators.bookId,
          narratorId: narrators.id,
          narratorName: narrators.name,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .where(inArray(bookNarrators.bookId, relevantBookIds))
        .all();
      for (const r of bnRows) {
        const sec = rangeBookSec.get(r.bookId) ?? 0;
        const isFin = rangeFinishedBookIds.has(r.bookId);
        if (sec > 0 || isFin) {
          addBucket(narratorAcc, r.narratorId, r.narratorId, r.narratorName, r.bookId, sec, isFin);
        }
      }

      const bsRows = deps.db
        .select({ bookId: bookSeries.bookId, seriesId: series.id, seriesName: series.name })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .where(inArray(bookSeries.bookId, relevantBookIds))
        .all();
      for (const r of bsRows) {
        const sec = rangeBookSec.get(r.bookId) ?? 0;
        const isFin = rangeFinishedBookIds.has(r.bookId);
        if (sec > 0 || isFin) {
          addBucket(seriesAcc, r.seriesId, r.seriesId, r.seriesName, r.bookId, sec, isFin);
        }
      }

      for (const bookId of relevantBookIds) {
        const sec = rangeBookSec.get(bookId) ?? 0;
        const isFin = rangeFinishedBookIds.has(bookId);
        if (sec <= 0 && !isFin) continue;
        const genres = bookGenresById.get(bookId) ?? [];
        for (const g of genres) {
          addBucket(genreAcc, g.toLowerCase(), null, g, bookId, sec, isFin);
        }
      }
    }

    const toLeaderboard = (
      map: Map<
        string,
        {
          id: string | null;
          name: string;
          listeningSec: number;
          books: Set<string>;
          finished: Set<string>;
        }
      >
    ) =>
      Array.from(map.values())
        .sort((a, b) => b.listeningSec - a.listeningSec || b.finished.size - a.finished.size)
        .slice(0, 8)
        .map((e) => ({
          id: e.id,
          name: e.name,
          listeningSec: Math.round(e.listeningSec * 100) / 100,
          bookCount: e.books.size,
          finishedCount: e.finished.size,
        }));

    const hourlyBreakdown = computeHourlyBreakdown(
      rangeSessions.map((r) => ({
        startedAt: r.session.startedAt,
        timeListeningSec: r.session.timeListeningSec,
      })),
      toHour
    );

    const totalTodSec =
      timeOfDaySec.morning + timeOfDaySec.afternoon + timeOfDaySec.evening + timeOfDaySec.night;
    const timeOfDayBreakdown: Array<{
      key: 'morning' | 'afternoon' | 'evening' | 'night';
      label: string;
      seconds: number;
      percentage: number;
    }> = [
      {
        key: 'morning',
        label: 'Morning',
        seconds: Math.round(timeOfDaySec.morning * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.morning / totalTodSec) * 100) : 0,
      },
      {
        key: 'afternoon',
        label: 'Afternoon',
        seconds: Math.round(timeOfDaySec.afternoon * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.afternoon / totalTodSec) * 100) : 0,
      },
      {
        key: 'evening',
        label: 'Evening',
        seconds: Math.round(timeOfDaySec.evening * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.evening / totalTodSec) * 100) : 0,
      },
      {
        key: 'night',
        label: 'Night',
        seconds: Math.round(timeOfDaySec.night * 100) / 100,
        percentage: totalTodSec > 0 ? Math.round((timeOfDaySec.night / totalTodSec) * 100) : 0,
      },
    ];

    const weekdayTotals = new Array<number>(7).fill(0);
    const weekdayActiveCounts = new Array<number>(7).fill(0);
    for (const [dateKey, sec] of rangeDailySeconds.entries()) {
      if (sec >= 1) {
        const dow = weekdayIndexForDateKey(dateKey);
        weekdayTotals[dow] = (weekdayTotals[dow] ?? 0) + sec;
        weekdayActiveCounts[dow] = (weekdayActiveCounts[dow] ?? 0) + 1;
      }
    }
    const weekdayBreakdown = WEEKDAY_SHORT.map((label, dayIndex) => {
      const totalSec = weekdayTotals[dayIndex] ?? 0;
      const count = weekdayActiveCounts[dayIndex] ?? 0;
      return {
        dayIndex,
        label,
        totalSeconds: Math.round(totalSec * 100) / 100,
        avgSeconds: count > 0 ? Math.round((totalSec / count) * 100) / 100 : 0,
      };
    });

    const sessionsCount = rangeSessions.length;
    const avgSessionSec =
      sessionsCount > 0 ? Math.round((trackedListeningSec / sessionsCount) * 100) / 100 : 0;
    const avgPlaybackRate =
      trackedListeningSec > 0
        ? Math.round((effectiveBookListeningSec / trackedListeningSec) * 100) / 100
        : 1;
    const timeSavedSec = Math.max(
      0,
      Math.round((effectiveBookListeningSec - trackedListeningSec) * 100) / 100
    );

    const pace = computeCompletionAndPace({
      finishedBooks: finishedBooksForPace,
      inProgressBooks: inProgressBooksForPace,
      firstSessionByBook,
      dailySeconds: allDailySeconds,
      todayKey,
    });

    return c.json(
      {
        timeZone: tz,
        libraryId: libraryId ?? null,
        range: range as StatsRange,
        topAuthors: toLeaderboard(authorAcc),
        topNarrators: toLeaderboard(narratorAcc),
        topSeries: toLeaderboard(seriesAcc),
        topGenres: toLeaderboard(genreAcc),
        hourlyBreakdown,
        timeOfDayBreakdown,
        weekdayBreakdown,
        sessionsCount,
        avgSessionSec,
        avgPlaybackRate,
        trackedListeningSec: Math.round(trackedListeningSec * 100) / 100,
        effectiveBookListeningSec: Math.round(effectiveBookListeningSec * 100) / 100,
        timeSavedSec,
        pace,
      },
      200
    );
  });

  // 8. Library / Collection Stats + Admin-Only Server & Media Health
  router.openapi(getLibraryStatsRoute, (c) => {
    const auth = c.get('auth');
    const { libraryId } = c.req.valid('query');
    const scope = buildAccessibleBooksConditions(auth, libraryId);

    const accessibleBooks = scope.impossible
      ? []
      : deps.db
          .select({
            id: books.id,
            durationSec: books.durationSec,
            genresJson: books.genresJson,
            matchedAt: books.matchedAt,
            matchedSource: books.matchedSource,
            loudnessAnalyzedAt: books.loudnessAnalyzedAt,
            organizedAt: books.organizedAt,
          })
          .from(books)
          .where(and(isNull(books.missingAt), isNull(books.trashedAt), ...scope.conditions))
          .all();

    const bookIds = accessibleBooks.map((b) => b.id);
    const userProgressRows =
      bookIds.length === 0
        ? []
        : deps.db
            .select({
              bookId: progress.bookId,
              positionSec: progress.positionSec,
              isFinished: progress.isFinished,
            })
            .from(progress)
            .where(and(eq(progress.userId, auth.userId), inArray(progress.bookId, bookIds)))
            .all();

    const progressByBook = new Map(userProgressRows.map((p) => [p.bookId, p]));

    let totalDurationSec = 0;
    let finishedCount = 0;
    let finishedDurationSec = 0;
    let inProgressCount = 0;
    let inProgressDurationSec = 0;
    let unstartedCount = 0;
    let unstartedDurationSec = 0;

    const genreMap = new Map<string, { name: string; bookCount: number; finishedCount: number }>();

    for (const b of accessibleBooks) {
      const dur = Math.max(0, b.durationSec ?? 0);
      totalDurationSec += dur;
      const p = progressByBook.get(b.id);
      const isFin = Boolean(p?.isFinished);
      const isInProg = !isFin && (p?.positionSec ?? 0) > 0;

      if (isFin) {
        finishedCount++;
        finishedDurationSec += dur;
      } else if (isInProg) {
        inProgressCount++;
        inProgressDurationSec += dur;
      } else {
        unstartedCount++;
        unstartedDurationSec += dur;
      }

      for (const g of safeParseStringArray(b.genresJson)) {
        const key = g.toLowerCase();
        let entry = genreMap.get(key);
        if (!entry) {
          entry = { name: g, bookCount: 0, finishedCount: 0 };
          genreMap.set(key, entry);
        }
        entry.bookCount++;
        if (isFin) entry.finishedCount++;
      }
    }

    const totalBooks = accessibleBooks.length;
    const avgBookDurationSec = totalBooks > 0 ? Math.round(totalDurationSec / totalBooks) : 0;
    const lengthDistribution = bucketBookLengths(accessibleBooks.map((b) => b.durationSec ?? 0));
    const topGenres = Array.from(genreMap.values())
      .sort((a, b) => b.bookCount - a.bookCount)
      .slice(0, 10);

    // Series completion tracker
    const seriesBookRows =
      bookIds.length === 0
        ? []
        : deps.db
            .select({
              bookId: bookSeries.bookId,
              seriesId: series.id,
              seriesName: series.name,
              audibleMissingCount: series.audibleMissingCount,
            })
            .from(bookSeries)
            .innerJoin(series, eq(bookSeries.seriesId, series.id))
            .where(inArray(bookSeries.bookId, bookIds))
            .all();

    const seriesAcc = new Map<
      string,
      { id: string; name: string; bookCount: number; finishedCount: number; missingCount: number }
    >();
    for (const r of seriesBookRows) {
      let entry = seriesAcc.get(r.seriesId);
      if (!entry) {
        entry = {
          id: r.seriesId,
          name: r.seriesName,
          bookCount: 0,
          finishedCount: 0,
          missingCount: Math.max(0, r.audibleMissingCount ?? 0),
        };
        seriesAcc.set(r.seriesId, entry);
      }
      entry.bookCount++;
      if (progressByBook.get(r.bookId)?.isFinished) {
        entry.finishedCount++;
      }
    }

    let completedSeries = 0;
    let inProgressSeries = 0;
    let unstartedSeries = 0;
    let totalMissingAudibleBooks = 0;
    for (const s of seriesAcc.values()) {
      totalMissingAudibleBooks += s.missingCount;
      if (s.bookCount > 0 && s.finishedCount >= s.bookCount) {
        completedSeries++;
      } else if (s.finishedCount > 0) {
        inProgressSeries++;
      } else {
        unstartedSeries++;
      }
    }

    const topSeries = Array.from(seriesAcc.values())
      .sort((a, b) => {
        // Prioritize in-progress series, then series with missing books, then largest series
        const aInProg = a.finishedCount > 0 && a.finishedCount < a.bookCount ? 1 : 0;
        const bInProg = b.finishedCount > 0 && b.finishedCount < b.bookCount ? 1 : 0;
        if (bInProg !== aInProg) return bInProg - aInProg;
        if (b.missingCount !== a.missingCount) return b.missingCount - a.missingCount;
        return b.bookCount - a.bookCount;
      })
      .slice(0, 8);

    // Admin-only Server & Media Health
    let serverHealth: z.infer<typeof ServerMediaHealthSchema> | null = null;
    if (auth.role === 'admin') {
      const trackRows =
        bookIds.length === 0
          ? []
          : deps.db
              .select({
                sizeBytes: tracks.sizeBytes,
                codec: tracks.codec,
                bitrate: tracks.bitrate,
              })
              .from(tracks)
              .where(and(isNull(tracks.missingAt), inArray(tracks.bookId, bookIds)))
              .all();

      let totalSizeBytes = 0;
      let bitrateSum = 0;
      let bitrateCount = 0;
      const codecMap = new Map<string, { codec: string; trackCount: number; sizeBytes: number }>();

      for (const t of trackRows) {
        const size = Math.max(0, t.sizeBytes ?? 0);
        totalSizeBytes += size;
        if (t.bitrate && t.bitrate > 0) {
          bitrateSum += t.bitrate;
          bitrateCount++;
        }
        const codecLabel = (t.codec?.trim() || 'unknown').toUpperCase();
        let entry = codecMap.get(codecLabel);
        if (!entry) {
          entry = { codec: codecLabel, trackCount: 0, sizeBytes: 0 };
          codecMap.set(codecLabel, entry);
        }
        entry.trackCount++;
        entry.sizeBytes += size;
      }

      const totalTracks = trackRows.length;
      const avgBitrateKbps = bitrateCount > 0 ? Math.round(bitrateSum / bitrateCount / 1000) : 0;
      const codecs = Array.from(codecMap.values())
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, 6)
        .map((entry) => ({
          codec: entry.codec,
          trackCount: entry.trackCount,
          sizeBytes: entry.sizeBytes,
          percentage: totalTracks > 0 ? Math.round((entry.trackCount / totalTracks) * 100) : 0,
        }));

      let metadataMatchedCount = 0;
      let loudnessAnalyzedCount = 0;
      let organizedCount = 0;
      const sourceCounts = new Map<string, number>();

      for (const b of accessibleBooks) {
        if (b.matchedAt) {
          metadataMatchedCount++;
          const src = b.matchedSource?.trim() || 'unknown';
          sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
        }
        if (b.loudnessAnalyzedAt) loudnessAnalyzedCount++;
        if (b.organizedAt) organizedCount++;
      }

      const metadataSources = Array.from(sourceCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([source, count]) => ({ source, count }));

      const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const totalUsersRow = deps.db.select({ count: sql<number>`COUNT(*)` }).from(users).get();
      const recentServerSessions = deps.db
        .select({
          userId: listeningSessions.userId,
          timeListeningSec: listeningSessions.timeListeningSec,
        })
        .from(listeningSessions)
        .where(
          and(
            gte(listeningSessions.startedAt, thirtyDaysAgoIso),
            ...(libraryId ? [eq(listeningSessions.libraryId, libraryId)] : [])
          )
        )
        .all();

      const activeUsersSet = new Set<string>();
      let serverListeningSec30d = 0;
      for (const s of recentServerSessions) {
        if (s.timeListeningSec >= 1) {
          activeUsersSet.add(s.userId);
          serverListeningSec30d += s.timeListeningSec;
        }
      }

      serverHealth = {
        totalSizeBytes,
        totalDurationSec: Math.round(totalDurationSec * 100) / 100,
        totalTracks,
        avgBitrateKbps,
        codecs,
        metadataMatchedCount,
        metadataSources,
        loudnessAnalyzedCount,
        organizedCount,
        multiUser: {
          totalUsers: totalUsersRow?.count ?? 0,
          activeUsers30d: activeUsersSet.size,
          serverListeningSec30d: Math.round(serverListeningSec30d * 100) / 100,
          serverSessionsCount30d: recentServerSessions.length,
        },
      };
    }

    return c.json(
      {
        libraryId: libraryId ?? null,
        completion: {
          totalBooks,
          totalDurationSec: Math.round(totalDurationSec * 100) / 100,
          avgBookDurationSec,
          finishedCount,
          finishedDurationSec: Math.round(finishedDurationSec * 100) / 100,
          inProgressCount,
          inProgressDurationSec: Math.round(inProgressDurationSec * 100) / 100,
          unstartedCount,
          unstartedDurationSec: Math.round(unstartedDurationSec * 100) / 100,
        },
        lengthDistribution,
        topGenres,
        seriesSummary: {
          totalSeries: seriesAcc.size,
          completedSeries,
          inProgressSeries,
          unstartedSeries,
          totalMissingAudibleBooks,
          topSeries,
        },
        serverHealth,
      },
      200
    );
  });

  return router;
}
