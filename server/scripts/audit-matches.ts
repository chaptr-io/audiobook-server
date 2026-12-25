/**
 * Read-only shadow audit runner for auto-match quality.
 * Runs `runAutoMatchForBook` in dry-run mode over Inbox and/or Library books,
 * flags suspicious matches, and optionally diffs against a baseline JSON report.
 *
 * Strictly read-only: NEVER writes to the database or modifies any files on disk
 * (except writing the optional `--out <report.json>` file).
 *
 * Usage:
 *   ./dev audit-matches --source inbox --limit 20
 *   ./dev audit-matches --source library --limit 50 --out /tmp/baseline.json
 *   ./dev audit-matches --source library --limit 50 --diff /tmp/baseline.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { createConfig } from '../src/config';
import { type AppDatabase, createDatabase } from '../src/db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  series,
  tracks,
  userHardcoverSettings,
} from '../src/db/schema';
import {
  getAutoMatchSettings,
  getGoogleBooksApiKey,
  getInboxConfig,
} from '../src/lib/app-settings';
import type { QuickMatchBookInput } from '../src/lib/audible-match';
import { type AutoMatchProviderOption, runAutoMatchForBook } from '../src/lib/auto-match';
import { getUserHardcoverToken } from '../src/services/hardcover-sync';
import {
  detectMatchAnomalies,
  diffAuditReports,
  type MatchAuditItem,
  type MatchAuditReport,
} from '../src/lib/match-audit';
import { loadPersistedInboxScanCache } from '../src/services/inbox/scan';

interface AuditTarget {
  id: string;
  source: 'inbox' | 'library';
  label: string;
  input: QuickMatchBookInput;
  isbn: string | null;
}

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === '--help' || tok === '-h') {
      args.help = '1';
      continue;
    }
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = '1';
      }
    }
  }
  return args;
}

function loadInboxTargets(db: AppDatabase, limit: number, bookFilter?: string): AuditTarget[] {
  const cached = loadPersistedInboxScanCache(db);
  if (!cached) return [];

  const targets: AuditTarget[] = [];
  for (const item of cached.items) {
    const id = `inbox:${item.sourceRelativePath}`;
    if (
      bookFilter &&
      !id.includes(bookFilter) &&
      !item.title.toLowerCase().includes(bookFilter.toLowerCase())
    ) {
      continue;
    }
    targets.push({
      id,
      source: 'inbox',
      label: `${item.title}${item.narrators[0] ? ` (${item.narrators[0]})` : ''}`,
      isbn: item.isbn ?? null,
      input: {
        title: item.title,
        subtitle: item.subtitle,
        authors: item.authors,
        narrators: item.narrators,
        language: item.language,
        series: item.series,
        seriesIndex: item.seriesIndex,
        seriesList: item.series ? [{ name: item.series, sequence: item.seriesIndex }] : [],
        publishedYear: item.publishedYear,
        durationSec: item.durationSec > 0 ? item.durationSec : null,
        asin: item.asin,
        relativePath: item.sourceRelativePath,
        primaryTrackFilename: item.tracks[0]?.filename ?? null,
        trackFilenames: item.tracks.map((t) => t.filename),
      },
    });
    if (targets.length >= limit) break;
  }
  return targets;
}

function loadLibraryTargets(db: AppDatabase, limit: number, bookFilter?: string): AuditTarget[] {
  const allBooks = db.select().from(books).all();
  const targets: AuditTarget[] = [];

  for (const b of allBooks) {
    if (
      bookFilter &&
      b.id !== bookFilter &&
      !b.title.toLowerCase().includes(bookFilter.toLowerCase()) &&
      !b.relativePath.toLowerCase().includes(bookFilter.toLowerCase())
    ) {
      continue;
    }

    const authorRows = db
      .select({ name: authors.name })
      .from(bookAuthors)
      .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
      .where(eq(bookAuthors.bookId, b.id))
      .all();
    const narratorRows = db
      .select({ name: narrators.name })
      .from(bookNarrators)
      .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
      .where(eq(bookNarrators.bookId, b.id))
      .all();
    const seriesRows = db
      .select({ name: series.name, sequence: bookSeries.sequence })
      .from(bookSeries)
      .innerJoin(series, eq(bookSeries.seriesId, series.id))
      .where(eq(bookSeries.bookId, b.id))
      .all();
    const trackRows = db
      .select({ filename: tracks.filename })
      .from(tracks)
      .where(eq(tracks.bookId, b.id))
      .all();

    const authorNames = authorRows.map((r) => r.name);
    const narratorNames = narratorRows.map((r) => r.name);

    targets.push({
      id: `library:${b.id}`,
      source: 'library',
      label: `${b.title}${narratorNames[0] ? ` (${narratorNames[0]})` : ''}`,
      isbn: b.isbn ?? null,
      input: {
        title: b.title,
        subtitle: b.subtitle,
        authors: authorNames,
        narrators: narratorNames,
        language: b.language,
        series: seriesRows[0]?.name ?? null,
        seriesIndex: seriesRows[0]?.sequence ?? null,
        seriesList: seriesRows,
        publishedYear: b.publishedYear,
        durationSec: b.durationSec > 0 ? b.durationSec : null,
        asin: b.asin,
        relativePath: b.relativePath,
        primaryTrackFilename: trackRows[0]?.filename ?? null,
        trackFilenames: trackRows.map((t) => t.filename),
      },
    });
    if (targets.length >= limit) break;
  }

  return targets;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        'Usage: ./dev audit-matches [options]',
        '',
        'Read-only dry-run audit of auto-match results against Inbox/Library books.',
        '',
        'Options:',
        '  --source <inbox|library|all>  Which books to audit (default: inbox)',
        '  --limit <N>                   Max books per source (default: 25)',
        '  --book <id-or-substring>      Filter to matching book ID, title, or path',
        '  --provider <auto|audible|...> Override provider (default: auto)',
        '  --out <path.json>             Save audit report JSON for later diffing',
        '  --diff <baseline.json>        Compare current run against a baseline report',
      ].join('\n')
    );
    process.exit(0);
  }

  const source = (args.source as 'inbox' | 'library' | 'all' | undefined) ?? 'inbox';
  const limit = Math.max(1, Number.parseInt(args.limit ?? '25', 10) || 25);
  const provider = (args.provider as AutoMatchProviderOption | undefined) ?? 'auto';

  const config = createConfig();
  const dbConn = createDatabase(config.databasePath);
  const { db } = dbConn;
  try {
    const inboxConfig = getInboxConfig(db, config);
    const autoMatchSettings = getAutoMatchSettings(db);
    const googleBooksApiKey = getGoogleBooksApiKey(db, config).apiKey ?? undefined;

    let hardcoverToken: string | undefined;
    const hcRow = db
      .select()
      .from(userHardcoverSettings)
      .all()
      .find((r) => Boolean(r.encryptedToken));
    if (hcRow) {
      hardcoverToken = getUserHardcoverToken(db, config, hcRow.userId) ?? undefined;
    }

    const targets: AuditTarget[] = [];
    if (source === 'inbox' || source === 'all') {
      targets.push(...loadInboxTargets(db, limit, args.book));
    }
    if (source === 'library' || source === 'all') {
      targets.push(...loadLibraryTargets(db, limit, args.book));
    }

    if (targets.length === 0) {
      console.log(`No ${source} books found to audit.`);
      return;
    }

    console.log(
      `Auditing ${targets.length} book(s) in read-only dry-run mode (provider=${provider})...`
    );
    const items: MatchAuditItem[] = [];

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!;
      const res = await runAutoMatchForBook({
        input: t.input,
        region: inboxConfig.audibleRegion,
        fetchFn: fetch,
        isbn: t.isbn,
        googleBooksApiKey,
        hardcoverToken,
        provider,
        autoMatchSettings,
      });

      const anomalies = detectMatchAnomalies(t.input, res);
      const auditItem: MatchAuditItem = {
        id: t.id,
        source: t.source,
        label: t.label,
        relativePath: t.input.relativePath ?? null,
        localTitle: t.input.title,
        localAuthors: t.input.authors ?? [],
        localNarrators: t.input.narrators ?? [],
        localDurationSec: t.input.durationSec ?? null,
        matched: Boolean(res.match),
        matchedTitle: res.match?.title ?? null,
        matchedSource: res.match?.source ?? null,
        matchedAsin: res.match?.asin ?? null,
        matchedNarrators: res.match?.narrators ?? [],
        matchedSeries: res.match?.seriesList[0]?.name ?? null,
        matchedSequence: res.match?.seriesList[0]?.sequence ?? null,
        confidence: res.confidence,
        breakdown: res.breakdown,
        anomalies,
      };
      items.push(auditItem);

      const highOrMed = anomalies.filter((a) => a.severity !== 'info');
      const statusIcon = !res.match ? '⚪' : highOrMed.length > 0 ? '⚠️' : '✅';
      const matchDesc = res.match
        ? `"${res.match.title}" [${res.match.source} ${res.confidence ?? 0}%]`
        : 'unmatched';
      console.log(`[${i + 1}/${targets.length}] ${statusIcon} ${t.label} -> ${matchDesc}`);
      for (const a of highOrMed) {
        console.log(`    [${a.severity.toUpperCase()} ${a.code}] ${a.message}`);
      }
    }

    const flaggedCount = items.filter((it) =>
      it.anomalies.some((a) => a.severity === 'high' || a.severity === 'medium')
    ).length;
    const report: MatchAuditReport = {
      version: 1,
      generatedAt: new Date().toISOString(),
      source,
      totalAudited: items.length,
      matchedCount: items.filter((it) => it.matched).length,
      flaggedCount,
      items,
    };

    console.log(
      `\nSummary: ${report.matchedCount}/${report.totalAudited} matched, ${report.flaggedCount} flagged with high/medium anomalies.`
    );

    if (args.out) {
      writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      console.log(`Saved audit report -> ${args.out}`);
    }

    if (args.diff) {
      const baseline = JSON.parse(readFileSync(args.diff, 'utf8')) as MatchAuditReport;
      const diff = diffAuditReports(baseline, report);
      console.log(
        `\nDiff vs ${args.diff} (${diff.comparedCount} shared): ` +
          `${diff.improved.length} improved, ${diff.regressed.length} regressed, ${diff.changed.length} changed.`
      );
      for (const entry of [...diff.regressed, ...diff.improved, ...diff.changed]) {
        console.log(
          `  [${entry.change.toUpperCase()}] ${entry.label}: ` +
            `"${entry.beforeTitle ?? 'none'}" (${entry.beforeSource ?? '-'}) -> ` +
            `"${entry.afterTitle ?? 'none'}" (${entry.afterSource ?? '-'})`
        );
      }
    }
  } finally {
    dbConn.close();
  }
}

void main();
