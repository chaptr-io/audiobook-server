/**
 * Captures sanitized live multi-provider responses for a book and writes a replayable
 * golden corpus fixture to `server/tests/fixtures/match-corpus/<slug>.json`.
 *
 * Usage:
 *   ./dev capture-match --title "Warbreaker" --author "Brandon Sanderson" \
 *     --narrator "James Yaegashi" --duration 89460 --slug warbreaker-live
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAutoMatchSettings, getGoogleBooksApiKey } from '../src/lib/app-settings';
import type { AudibleRegion, FetchLike } from '../src/lib/audible';
import type { QuickMatchBookInput } from '../src/lib/audible-match';
import { runAutoMatchForBook } from '../src/lib/auto-match';
import { createConfig } from '../src/config';
import { createDatabase } from '../src/db';
import { userHardcoverSettings } from '../src/db/schema';
import { getUserHardcoverToken } from '../src/services/hardcover-sync';
import type { RecordedHttpExchange } from '../tests/helpers/match-harness';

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

function detectProvider(url: string): RecordedHttpExchange['provider'] | null {
  if (url.includes('api.audible.')) return 'audible';
  if (url.includes('api.audnex.us/')) return 'audnexus';
  if (url.includes('api.hardcover.app/')) return 'hardcover';
  if (url.includes('itunes.apple.com/')) return 'itunes';
  if (url.includes('googleapis.com/books/')) return 'google_books';
  if (url.includes('openlibrary.org/')) return 'open_library';
  if (url.includes('librivox.org/api/feed/audiobooks')) return 'librivox';
  if (url.includes('archive.org/advancedsearch.php')) return 'internet_archive';
  return null;
}

function sanitizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('key');
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'captured-match'
  );
}

function loadOptionalDbSecrets(): {
  hardcoverToken?: string;
  googleBooksApiKey?: string;
  autoMatchSettings?: ReturnType<typeof getAutoMatchSettings>;
} {
  try {
    const config = createConfig();
    const dbConn = createDatabase(config.databasePath);
    try {
      const { db } = dbConn;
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
      return { hardcoverToken, googleBooksApiKey, autoMatchSettings };
    } finally {
      dbConn.close();
    }
  } catch {
    return {};
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.title) {
    console.log(
      [
        'Usage: ./dev capture-match --title "<Title>" [options]',
        '',
        'Options:',
        '  --title <str>       Book title (required)',
        '  --author <str>      Author name',
        '  --narrator <str>    Narrator name',
        '  --series <str>      Series name',
        '  --sequence <str>    Series sequence',
        '  --duration <sec>    Duration in seconds',
        '  --path <relPath>    Relative path for path-cue testing',
        '  --region <region>   Audible region (default: us)',
        '  --slug <name>       Output fixture filename stem',
      ].join('\n')
    );
    process.exit(args.help ? 0 : 1);
  }

  const region = (args.region as AudibleRegion | undefined) ?? 'us';
  const durationSec = args.duration ? Number.parseInt(args.duration, 10) : null;
  const input: QuickMatchBookInput = {
    title: args.title,
    authors: args.author ? [args.author] : [],
    narrators: args.narrator ? [args.narrator] : [],
    series: args.series ?? null,
    seriesIndex: args.sequence ?? null,
    durationSec: Number.isFinite(durationSec) ? durationSec : null,
    relativePath: args.path ?? null,
  };

  const { hardcoverToken, googleBooksApiKey, autoMatchSettings } = loadOptionalDbSecrets();
  const exchanges: RecordedHttpExchange[] = [];

  const recordingFetch: FetchLike = async (reqUrl, init) => {
    const rawUrl =
      typeof reqUrl === 'string' ? reqUrl : reqUrl instanceof URL ? reqUrl.toString() : reqUrl.url;
    const res = await fetch(reqUrl, init);
    const cloned = res.clone();
    const provider = detectProvider(rawUrl);
    if (provider) {
      let body: unknown = null;
      try {
        body = await cloned.json();
      } catch {
        body = null;
      }
      const reqBody = typeof init?.body === 'string' ? init.body : '';
      const bodyContains =
        provider === 'hardcover'
          ? reqBody.includes('search(')
            ? 'search('
            : reqBody.includes('books(')
              ? 'books('
              : undefined
          : undefined;
      exchanges.push({
        provider,
        url: sanitizeUrl(rawUrl),
        method: init?.method,
        ...(bodyContains ? { bodyContains } : {}),
        status: res.status,
        body,
      });
    }
    return res;
  };

  const result = await runAutoMatchForBook({
    input,
    region,
    fetchFn: recordingFetch,
    hardcoverToken,
    googleBooksApiKey,
    autoMatchSettings,
  });

  const slug = args.slug
    ? slugify(args.slug)
    : slugify(`${args.title}-${args.narrator ?? 'capture'}`);
  const outPath = join(import.meta.dir, '..', 'tests', 'fixtures', 'match-corpus', `${slug}.json`);
  const fixture = {
    name: `${args.title}${args.narrator ? ` (${args.narrator})` : ''}`,
    region,
    hasHardcoverToken: Boolean(hardcoverToken),
    autoMatchSettings,
    input,
    exchanges,
    expect: {
      matched: Boolean(result.match),
      ...(result.match
        ? {
            title: result.match.title,
            source: result.match.source,
            ...(result.match.seriesList[0]
              ? {
                  seriesName: result.match.seriesList[0].name,
                  seriesSequence: result.match.seriesList[0].sequence,
                }
              : {}),
          }
        : {}),
    },
  };

  writeFileSync(outPath, `${JSON.stringify(fixture, null, 2)}\n`, 'utf8');
  console.log(`Captured ${exchanges.length} provider exchanges -> ${outPath}`);
  console.log(
    result.match
      ? `Current match: "${result.match.title}" (${result.match.source}, ${result.confidence ?? 0}% — ${result.breakdown ?? ''})`
      : `No match (${result.breakdown ?? 'none'})`
  );
  console.log('Review and tighten `expect` (e.g. forbiddenTitles) before committing.');
}

void main();
