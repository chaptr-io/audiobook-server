import { existsSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { AppDatabase } from '../../db';
import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from '../../lib/app-settings';
import type {
  AudibleBookMatch,
  AudibleRateLimitGate,
  AudibleRateLimitWaitInfo,
  AudibleRegion,
  FetchLike,
} from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import { runAutoMatchForBook } from '../../lib/auto-match';
import { isEbookFilename, stripEbookExtension } from '../../lib/ebook-formats';
import type { EbookParsedMetadata as EpubParsedMetadata } from '../../lib/ebook-metadata';
import type { ProbeResult } from '../../lib/ffprobe';
import { type MatchMethod, normalizeMatchSourceUrl } from '../../lib/match-status';
import { filterTranslatorAuthors, normalizeAuthorNames } from '../../lib/metadata-utils';
import { combineProbeAndPathMetadata } from '../../lib/path-metadata';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarCoverPath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  type SidecarMetadata,
} from '../../lib/sidecar';
import {
  type CanonicalEntityCache,
  canonicalizeAuthorList,
  canonicalizeNarratorList,
  loadCanonicalEntityCache,
  normalizeEntityDuplicateKey,
  type SeriesEntryInput,
  splitNames,
} from '../relations';
import type { BookGroup } from '../scanner';
import { AUDIO_EXTENSIONS, type InboxPreviewInput, type InboxStagedItem } from './types';

export function canonicalizeInboxBatchEntities(
  db: AppDatabase,
  items: InboxPreviewInput[],
  cache?: CanonicalEntityCache
): InboxPreviewInput[] {
  if (items.length === 0) return items;
  const entityCache = cache ?? loadCanonicalEntityCache(db);

  const resolvedItems = items.map((item) => ({
    ...item,
    authors: canonicalizeAuthorList(item.authors, entityCache),
    narrators: canonicalizeNarratorList(item.narrators, entityCache),
  }));

  type SpellingStats = { name: string; audioCount: number; totalCount: number };
  const authorVariantsByKey = new Map<string, Map<string, SpellingStats>>();
  const narratorVariantsByKey = new Map<string, Map<string, SpellingStats>>();

  const recordVariant = (
    map: Map<string, Map<string, SpellingStats>>,
    fuzzyKey: string,
    name: string,
    isAudio: boolean
  ) => {
    let variants = map.get(fuzzyKey);
    if (!variants) {
      variants = new Map();
      map.set(fuzzyKey, variants);
    }
    const existing = variants.get(name);
    if (existing) {
      existing.totalCount += 1;
      if (isAudio) existing.audioCount += 1;
    } else {
      variants.set(name, { name, audioCount: isAudio ? 1 : 0, totalCount: 1 });
    }
  };

  for (const item of resolvedItems) {
    const isAudio = item.mediaKind !== 'ebook';
    for (const author of item.authors) {
      const fuzzyKey = normalizeEntityDuplicateKey(author);
      if (!fuzzyKey) continue;
      if (
        entityCache.authors.has(author.toLowerCase()) ||
        entityCache.authorsByFuzzyKey.has(fuzzyKey)
      ) {
        continue;
      }
      recordVariant(authorVariantsByKey, fuzzyKey, author, isAudio);
    }
    for (const narrator of item.narrators) {
      const fuzzyKey = normalizeEntityDuplicateKey(narrator);
      if (!fuzzyKey) continue;
      if (
        entityCache.narrators.has(narrator.toLowerCase()) ||
        entityCache.narratorsByFuzzyKey.has(fuzzyKey)
      ) {
        continue;
      }
      recordVariant(narratorVariantsByKey, fuzzyKey, narrator, isAudio);
    }
  }

  const pickBatchWinner = (variants: Map<string, SpellingStats>): string | null => {
    if (variants.size < 2) return null;
    const sorted = Array.from(variants.values()).sort(
      (a, b) =>
        b.audioCount - a.audioCount || b.totalCount - a.totalCount || a.name.localeCompare(b.name)
    );
    return sorted[0]!.name;
  };

  const batchAuthorWinners = new Map<string, string>();
  for (const [fuzzyKey, variants] of authorVariantsByKey) {
    const winner = pickBatchWinner(variants);
    if (winner) batchAuthorWinners.set(fuzzyKey, winner);
  }

  const batchNarratorWinners = new Map<string, string>();
  for (const [fuzzyKey, variants] of narratorVariantsByKey) {
    const winner = pickBatchWinner(variants);
    if (winner) batchNarratorWinners.set(fuzzyKey, winner);
  }

  if (batchAuthorWinners.size === 0 && batchNarratorWinners.size === 0) {
    return resolvedItems;
  }

  const applyWinners = (names: string[], winners: Map<string, string>): string[] => {
    if (winners.size === 0 || names.length === 0) return names;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of names) {
      const fuzzyKey = normalizeEntityDuplicateKey(raw);
      const next = (fuzzyKey && winners.get(fuzzyKey)) || raw;
      const lower = next.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(next);
      }
    }
    return out;
  };

  return resolvedItems.map((item) => ({
    ...item,
    authors: applyWinners(item.authors, batchAuthorWinners),
    narrators: applyWinners(item.narrators, batchNarratorWinners),
  }));
}

function getRawFallbackTitle(bookRelPath: string): string {
  const base = basename(bookRelPath);
  if (isEbookFilename(base)) {
    return stripEbookExtension(base) || 'Untitled';
  }
  const ext = extname(base).toLowerCase();
  if (AUDIO_EXTENSIONS.has(ext) && base.length > ext.length) {
    return base.slice(0, -ext.length);
  }
  return base || 'Untitled';
}

export function groupHasLocalCover(
  group: BookGroup,
  probes: ProbeResult[],
  inboxPath: string
): boolean {
  if (probes.some((p) => p.hasEmbeddedCover)) {
    return true;
  }

  if (group.coverSearchDirs.length === 0 && group.files.length === 1) {
    const file = group.files[0]!;
    const imgs = group.imagesByDir.get(file.dirRelPath) ?? [];
    const expectedStem = basename(file.filename, file.ext).toLowerCase();
    return imgs.some((p) => basename(p, extname(p)).toLowerCase() === expectedStem);
  }

  for (const dir of group.coverSearchDirs) {
    const imgs = group.imagesByDir.get(dir);
    if (imgs && imgs.length > 0) {
      return true;
    }
  }

  for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
    const sidecarCover = resolveSidecarCoverPath(inboxPath, group.bookRelPath, imgExt);
    if (sidecarCover && existsSync(sidecarCover)) {
      return true;
    }
  }

  return false;
}

export async function readInboxGroupSidecar(
  group: BookGroup,
  inboxPath: string
): Promise<SidecarMetadata | null> {
  const isFileBook = isStandaloneBookFileRelativePath(group.bookRelPath);
  if (isFileBook) {
    const sidecarPath = resolveSidecarMetadataPath(inboxPath, group.bookRelPath);
    return sidecarPath ? readSidecarMetadataAsync(sidecarPath) : null;
  }

  const defaultSidecar = join(inboxPath, group.bookRelPath, 'metadata.json');
  const folderSidecar =
    group.sidecarPathByLower?.get(resolve(defaultSidecar).toLowerCase()) ?? defaultSidecar;
  return readSidecarMetadataAsync(folderSidecar);
}

export function buildInitialGroupMetadata(
  group: BookGroup,
  probes: ProbeResult[],
  sidecar: SidecarMetadata | null,
  epubMeta: EpubParsedMetadata | null = null
) {
  const firstProbe: ProbeResult | undefined =
    probes[0] ??
    (epubMeta
      ? {
          durationSec: 0,
          codec: null,
          bitrate: null,
          sampleRate: null,
          channels: null,
          title: epubMeta.title,
          album: epubMeta.title,
          subtitle: epubMeta.subtitle,
          artist: epubMeta.authors.length > 0 ? epubMeta.authors.join(', ') : null,
          albumArtist: epubMeta.authors.length > 0 ? epubMeta.authors.join(', ') : null,
          narrator: null,
          series: epubMeta.series,
          seriesIndex: epubMeta.seriesIndex,
          seriesList: epubMeta.series
            ? [{ name: epubMeta.series, sequence: epubMeta.seriesIndex }]
            : [],
          publisher: epubMeta.publisher,
          description: epubMeta.description,
          publishedYear: epubMeta.publishedYear,
          publishedDate: epubMeta.publishedDate,
          genres: epubMeta.genres,
          tags: [],
          language: epubMeta.language,
          asin: epubMeta.asin,
          isbn: epubMeta.isbn,
          explicit: false,
          abridged: false,
          discNumber: null,
          trackNumber: null,
          hasEmbeddedCover: Boolean(epubMeta.coverZipPath),
          chapters: [],
          rawTags: {},
        }
      : undefined);
  const combined = combineProbeAndPathMetadata({
    probe: firstProbe,
    isMultiFile: group.files.length > 1,
    pathFallback: null,
    rawFallbackTitle: getRawFallbackTitle(group.bookRelPath),
    splitNames,
  });

  const authors = normalizeAuthorNames(
    sidecar?.authors && sidecar.authors.length > 0 ? sidecar.authors : combined.authors
  );
  const narrators =
    sidecar?.narrators && sidecar.narrators.length > 0 ? sidecar.narrators : combined.narrators;
  const seriesList: SeriesEntryInput[] =
    sidecar?.seriesList && sidecar.seriesList.length > 0 ? sidecar.seriesList : combined.seriesList;

  return {
    title: sidecar?.title ?? combined.title,
    subtitle: sidecar?.subtitle ?? firstProbe?.subtitle ?? null,
    authors,
    narrators,
    series: seriesList[0]?.name ?? null,
    seriesIndex: seriesList.length > 0 ? (seriesList[0]?.sequence ?? null) : combined.seriesIndex,
    publishedYear: sidecar?.publishedYear ?? combined.publishedYear,
    publishedDate: sidecar?.publishedDate ?? firstProbe?.publishedDate ?? null,
    publisher: sidecar?.publisher ?? combined.publisher,
    description: sidecar?.description ?? firstProbe?.description ?? null,
    genres: sidecar?.genres ?? firstProbe?.genres ?? [],
    tags: sidecar?.tags ?? firstProbe?.tags ?? [],
    language: sidecar?.language ?? firstProbe?.language ?? null,
    asin: sidecar?.asin ?? combined.asin,
    isbn: sidecar?.isbn ?? firstProbe?.isbn ?? null,
    explicit: sidecar?.explicit ?? firstProbe?.explicit ?? false,
    abridged: sidecar?.abridged ?? combined.abridged,
    dramatized: sidecar?.dramatized ?? false,
    matchedSource: sidecar?.matchedSource ?? null,
    matchedSourceUrl: sidecar?.matchedSourceUrl ?? null,
    matchedMethod: sidecar?.matchedMethod ?? null,
    matchedAt: sidecar?.matchedAt ?? null,
    audioTranscript: sidecar?.audioTranscript ?? null,
  };
}

export function resolveAutoMatchCoverUrl(
  match: Pick<AudibleBookMatch, 'source' | 'coverUrl'>,
  hasLocalCover: boolean
): string | null {
  if (!match.coverUrl) return null;
  if (match.source === 'google_books' && hasLocalCover) return null;
  return match.coverUrl;
}

export interface StagedBookMetadataFields {
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  publisher: string | null;
  description: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  dramatized: boolean;
  coverUrl: string | null;
  matchedSource: string | null;
  matchedSourceUrl: string | null;
  matchedMethod: MatchMethod | null;
  matchedAt: string | null;
  matchStatus: InboxStagedItem['matchStatus'];
}

export function applyQuickMatchToStagedFields(
  current: StagedBookMetadataFields,
  match: AudibleBookMatch,
  confidence: number | null,
  options: {
    excludeTranslators: boolean;
    hasLocalCover: boolean;
    confidentMatchThreshold: number;
    fallbackTitle?: string;
    forceDramatized?: boolean;
  }
): StagedBookMetadataFields {
  const normalizedMatchAuthors =
    match.authors.length > 0 ? normalizeAuthorNames(match.authors) : null;
  const nextAuthors = normalizedMatchAuthors
    ? options.excludeTranslators
      ? filterTranslatorAuthors(normalizedMatchAuthors)
      : normalizedMatchAuthors
    : current.authors;

  return {
    title: match.title || options.fallbackTitle || current.title,
    subtitle: match.subtitle ?? current.subtitle,
    authors: nextAuthors,
    narrators: match.narrators.length > 0 ? match.narrators : current.narrators,
    series: match.seriesList.length > 0 ? match.seriesList[0]!.name : current.series,
    seriesIndex: match.seriesList.length > 0 ? match.seriesList[0]!.sequence : current.seriesIndex,
    publishedYear: match.publishedYear ?? current.publishedYear,
    publishedDate: match.publishedDate ?? current.publishedDate,
    publisher: match.publisher ?? current.publisher,
    description: match.description ?? current.description,
    genres: match.genres.length > 0 ? match.genres : current.genres,
    tags: match.tags.length > 0 ? match.tags : current.tags,
    language: match.language ?? current.language,
    asin: match.asin || current.asin,
    isbn: match.isbn ?? current.isbn,
    explicit: match.explicit,
    abridged: match.abridged,
    dramatized: Boolean(match.dramatized || options.forceDramatized),
    coverUrl: resolveAutoMatchCoverUrl(match, options.hasLocalCover),
    matchedSource:
      match.source === 'audible' || match.source === 'audnexus'
        ? `audible:${match.region}`
        : match.source,
    matchedSourceUrl: normalizeMatchSourceUrl(match.sourceUrl),
    matchedMethod: 'quick',
    matchedAt: new Date().toISOString(),
    matchStatus:
      (confidence ?? 0) >= options.confidentMatchThreshold ? 'matched' : 'low_confidence',
  };
}

export async function runAutoQuickMatchForStagedBook(params: {
  input: QuickMatchBookInput;
  region: AudibleRegion;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  isbn?: string | null;
  mediaType?: 'audiobook' | 'ebook';
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  autoMatchSettings?: AutoMatchSettings;
  audibleRateLimitGate?: AudibleRateLimitGate;
  maxAudibleRateLimitRetries?: number;
  onAudibleRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  onStatus?: (detail: string) => void;
}): Promise<{
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
}> {
  return runAutoMatchForBook({
    ...params,
    abortMessage: 'Inbox scan cancelled',
    provider: 'auto',
    autoMatchSettings: params.autoMatchSettings ?? DEFAULT_AUTO_MATCH_SETTINGS,
  });
}
