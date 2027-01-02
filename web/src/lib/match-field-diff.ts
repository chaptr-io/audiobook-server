import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  QuickMatchOverwriteField,
} from '../types/api';
import { filterTranslatorAuthors, normalizeAuthorNames } from './quick-match-fields';

export type MatchFieldKey = QuickMatchOverwriteField | 'cover';

export interface MatchFieldDiffRow<K extends string = MatchFieldKey> {
  key: K;
  label: string;
  current: string;
  incoming: string;
  available: boolean;
  differs: boolean;
  mono?: boolean;
  multiline?: boolean;
}

export const FALLBACK_MATCH_CONFIDENCE: AudibleMatchConfidence = {
  score: 0,
  durationLabel: null,
  breakdown: '',
  sequenceStatus: 'neutral',
};

export function normalizeFieldCompare(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function stripHtmlToText(value: string | null | undefined): string {
  return (
    value
      ?.replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() ?? ''
  );
}

export function formatSeriesSummary(
  name: string | null | undefined,
  sequence?: string | null
): string {
  const trimmedName = (name ?? '').trim();
  if (!trimmedName) return '';
  const trimmedSeq = (sequence ?? '').trim();
  return trimmedSeq ? `${trimmedName} #${trimmedSeq}` : trimmedName;
}

export function formatSeriesList(
  list: ReadonlyArray<{ name: string; sequence: string | null }>
): string {
  return list
    .map((entry) => formatSeriesSummary(entry.name, entry.sequence))
    .filter(Boolean)
    .join(', ');
}

export function buildMatchDiffRow<K extends string = MatchFieldKey>(params: {
  key: K;
  label: string;
  current: string;
  incoming: string;
  available: boolean;
  mono?: boolean;
  multiline?: boolean;
}): MatchFieldDiffRow<K> {
  const current = params.current.trim();
  const incoming = params.incoming.trim();
  return {
    key: params.key,
    label: params.label,
    current,
    incoming,
    available: params.available,
    differs: normalizeFieldCompare(current) !== normalizeFieldCompare(incoming),
    mono: params.mono,
    multiline: params.multiline,
  };
}

export function isRectangularDimensions(dims: { w: number; h: number } | null): boolean {
  if (!dims || dims.w <= 0 || dims.h <= 0) return false;
  return Math.abs(dims.w - dims.h) / Math.max(dims.w, dims.h) > 0.1;
}

export function getMatchConfidenceBadgeClass(score: number): string {
  if (score >= 85) {
    return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40';
  }
  if (score >= 60) {
    return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40';
  }
  return 'bg-stone-800 text-stone-400 ring-1 ring-stone-700';
}

export function getMatchBaseKey(
  match: Pick<AudibleBookMatch, 'asin' | 'externalId' | 'isbn' | 'title'>
): string {
  return match.asin || match.externalId || match.isbn || match.title;
}

export function getMatchCandidateKey(
  match: Pick<AudibleBookMatch, 'source' | 'region' | 'asin' | 'externalId' | 'isbn' | 'title'>,
  index: number
): string {
  return `${match.source ?? 'audible'}:${match.region ?? ''}:${getMatchBaseKey(match)}:${index}`;
}

export function resolveMatchConfidence(
  match: Pick<AudibleBookMatch, 'source' | 'region' | 'asin' | 'externalId' | 'isbn' | 'title'>,
  confidences: Record<string, AudibleMatchConfidence>
): AudibleMatchConfidence | null {
  const baseKey = getMatchBaseKey(match);
  const regionKey = `${match.source}:${match.region}:${baseKey}`;
  const qualifiedKey = `${match.source}:${baseKey}`;
  return confidences[regionKey] ?? confidences[qualifiedKey] ?? confidences[baseKey] ?? null;
}

export function getDefaultMatchSelection(
  match: AudibleBookMatch,
  excludeTranslators = false
): Record<MatchFieldKey, boolean> {
  const normalizedAuthors = normalizeAuthorNames(match.authors);
  const effectiveAuthors = excludeTranslators
    ? filterTranslatorAuthors(normalizedAuthors)
    : normalizedAuthors;

  return {
    cover: Boolean(match.coverUrl?.trim()),
    title: Boolean(match.title?.trim()),
    subtitle: Boolean(match.subtitle?.trim()),
    authors: effectiveAuthors.length > 0,
    narrators: match.narrators.some((n) => n.trim().length > 0),
    series: match.seriesList.length > 0,
    publisher: Boolean(match.publisher?.trim()),
    published: Boolean(match.publishedDate?.trim() || match.publishedYear),
    genres: match.genres.some((g) => g.trim().length > 0),
    tags: match.tags.some((t) => t.trim().length > 0),
    language: Boolean(match.language?.trim()),
    asin: Boolean(match.asin?.trim()),
    isbn: Boolean(match.isbn?.trim()),
    explicit: match.explicit !== null && match.explicit !== undefined,
    abridged: match.abridged !== null && match.abridged !== undefined,
    dramatized: match.dramatized !== null && match.dramatized !== undefined,
    description: Boolean(match.description?.trim()),
  };
}
