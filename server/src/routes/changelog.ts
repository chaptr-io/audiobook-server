import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { resolvePathInsideRoot } from '../lib/path-safety';
import type { AppDependencies, HonoEnv } from '../types';

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

interface ParsedChangelogData {
  web: ChangelogEntry[];
  android: ChangelogEntry[];
}

const ChangelogEntrySchema = z
  .object({
    version: z.string(),
    date: z.string(),
    title: z.string(),
    changes: z.array(z.string()),
  })
  .openapi('ChangelogEntry');

const ChangelogPlatformSchema = z.enum(['web', 'android']);

const ChangelogQuerySchema = z.object({
  platform: ChangelogPlatformSchema.optional().default('web'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  q: z.string().trim().max(200).optional().default(''),
});

const PaginatedChangelogResponseSchema = z
  .object({
    platform: ChangelogPlatformSchema,
    items: z.array(ChangelogEntrySchema),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(1),
    latestWebVersion: z.string().nullable(),
    latestAndroidVersion: z.string().nullable(),
  })
  .openapi('PaginatedChangelogResponse');

const getChangelogRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['System'],
  summary: 'Get paginated Web or Android changelog entries',
  request: {
    query: ChangelogQuerySchema,
  },
  responses: {
    200: {
      description: 'Paginated changelog entries',
      content: { 'application/json': { schema: PaginatedChangelogResponseSchema } },
    },
  },
});

function isChangelogEntryArray(value: unknown): value is ChangelogEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { version?: unknown }).version === 'string' &&
        typeof (item as { date?: unknown }).date === 'string' &&
        typeof (item as { title?: unknown }).title === 'string' &&
        Array.isArray((item as { changes?: unknown }).changes) &&
        (item as { changes: unknown[] }).changes.every((c) => typeof c === 'string')
    )
  );
}

const SHORT_MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const LONG_MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

function formatSearchableDate(dateStr: string): string {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match?.[1] || !match[2] || !match[3]) return dateStr.toLowerCase();
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const shortMonth = SHORT_MONTHS[monthIdx];
  const longMonth = LONG_MONTHS[monthIdx];
  if (!shortMonth || !longMonth) return dateStr.toLowerCase();
  return `${dateStr} ${shortMonth} ${day}, ${year} ${longMonth} ${day}, ${year}`.toLowerCase();
}

function matchesChangelogQuery(entry: ChangelogEntry, rawQuery: string): boolean {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return true;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = [
    `v${entry.version}`,
    formatSearchableDate(entry.date),
    entry.title,
    ...entry.changes,
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

const EMPTY_DATA: ParsedChangelogData = { web: [], android: [] };

export function createChangelogRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();

  let cachedFilePath: string | null = null;
  let cachedMtimeMs = -1;
  let cachedSize = -1;
  let cachedData: ParsedChangelogData = EMPTY_DATA;

  function loadChangelogData(): ParsedChangelogData {
    const rawDistDir = deps.config.WEB_DIST_DIR;
    if (!rawDistDir) return EMPTY_DATA;

    const webDistDir = resolve(rawDistDir);
    const changelogPath = resolvePathInsideRoot(webDistDir, 'changelog.json', { strict: true });
    if (!changelogPath || !existsSync(changelogPath)) {
      return EMPTY_DATA;
    }

    try {
      const stat = statSync(changelogPath);
      if (!stat.isFile()) return EMPTY_DATA;

      if (
        cachedFilePath === changelogPath &&
        cachedMtimeMs === stat.mtimeMs &&
        cachedSize === stat.size
      ) {
        return cachedData;
      }

      const raw = readFileSync(changelogPath, 'utf-8');
      const parsed = JSON.parse(raw) as { web?: unknown; android?: unknown };
      const data: ParsedChangelogData = {
        web: isChangelogEntryArray(parsed.web) ? parsed.web : [],
        android: isChangelogEntryArray(parsed.android) ? parsed.android : [],
      };

      cachedFilePath = changelogPath;
      cachedMtimeMs = stat.mtimeMs;
      cachedSize = stat.size;
      cachedData = data;
      return data;
    } catch {
      return EMPTY_DATA;
    }
  }

  router.openapi(getChangelogRoute, (c) => {
    const { platform, page: requestedPage, limit, q } = c.req.valid('query');
    const data = loadChangelogData();
    const allEntries = platform === 'android' ? data.android : data.web;
    const entries = q ? allEntries.filter((entry) => matchesChangelogQuery(entry, q)) : allEntries;
    const total = entries.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const startIndex = (page - 1) * limit;
    const items = entries.slice(startIndex, startIndex + limit);

    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        platform,
        items,
        page,
        limit,
        total,
        totalPages,
        latestWebVersion: data.web[0]?.version ?? null,
        latestAndroidVersion: data.android[0]?.version ?? null,
      },
      200
    );
  });

  return router;
}
