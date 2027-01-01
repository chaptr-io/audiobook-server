import { filterTranslatorAuthors, normalizeAuthorNames } from '../../lib/quick-match-fields';
import type { AudibleBookMatch, InboxStagedItem } from '../../types/api';
import type { SelectedAudioMetadata } from '../shared/AudioIdentifyPanel';
import type {
  EmbeddedMetadataFieldKey,
  EmbeddedMetadataSource,
} from './InboxEmbeddedMetadataModal';
import type { InboxManualMatchFieldKey } from './InboxManualMatchModal';

export interface ApplyManualMatchOptions {
  match: AudibleBookMatch;
  selectedFields?: Set<InboxManualMatchFieldKey>;
  matchMediaType: 'audiobook' | 'ebook';
  excludeTranslators: boolean;
  nowIso?: string;
}

export function applyManualMatchToItem(
  item: InboxStagedItem,
  {
    match,
    selectedFields,
    matchMediaType,
    excludeTranslators,
    nowIso = new Date().toISOString(),
  }: ApplyManualMatchOptions
): InboxStagedItem {
  const useField = (key: InboxManualMatchFieldKey) => !selectedFields || selectedFields.has(key);
  const isEbookSupplementalCherryPick =
    matchMediaType === 'ebook' &&
    item.mediaKind !== 'ebook' &&
    item.matchStatus !== 'unmatched' &&
    Boolean(selectedFields && !selectedFields.has('title'));

  return {
    ...item,
    importAction: undefined,
    forceCreateNew: false,
    targetBookId: null,
    replaceExistingEbook: false,
    title: useField('title') ? match.title || item.title : item.title,
    subtitle: useField('subtitle') ? match.subtitle : item.subtitle,
    authors: useField('authors')
      ? excludeTranslators
        ? filterTranslatorAuthors(normalizeAuthorNames(match.authors))
        : normalizeAuthorNames(match.authors)
      : item.authors,
    narrators: useField('narrators') ? match.narrators : item.narrators,
    series: useField('series') ? (match.seriesList[0]?.name ?? null) : item.series,
    seriesIndex: useField('series') ? (match.seriesList[0]?.sequence ?? null) : item.seriesIndex,
    publishedYear: useField('published') ? match.publishedYear : item.publishedYear,
    publishedDate: useField('published') ? match.publishedDate : item.publishedDate,
    publisher: useField('publisher') ? match.publisher : item.publisher,
    description: useField('description') ? match.description : item.description,
    genres: useField('genres') ? match.genres : item.genres,
    tags: useField('tags') ? match.tags : item.tags,
    language: useField('language') ? match.language : item.language,
    asin: useField('asin') ? match.asin || null : item.asin,
    isbn: useField('isbn') ? match.isbn : item.isbn,
    explicit: useField('explicit') ? match.explicit : item.explicit,
    abridged: useField('abridged') ? match.abridged : item.abridged,
    dramatized: useField('dramatized') ? Boolean(match.dramatized) : item.dramatized,
    coverUrl: useField('cover') ? (match.coverUrl ?? item.coverUrl) : item.coverUrl,
    ...(isEbookSupplementalCherryPick
      ? {}
      : {
          matchStatus: 'manual' as const,
          matchConfidence: 100,
          matchBreakdown: 'Manually selected match',
          matchedSource:
            !match.source || match.source === 'audible' || match.source === 'audnexus'
              ? `audible:${match.region}`
              : match.source,
          matchedSourceUrl: match.sourceUrl?.trim() || null,
          matchedMethod: 'manual' as const,
          matchedAt: nowIso,
        }),
  };
}

export function applyAudioCreditsToItem(
  prev: InboxStagedItem,
  selection: SelectedAudioMetadata
): InboxStagedItem {
  return {
    ...prev,
    ...(selection.title !== undefined ? { title: selection.title } : {}),
    ...(selection.authors !== undefined ? { authors: selection.authors } : {}),
    ...(selection.narrators !== undefined ? { narrators: selection.narrators } : {}),
    ...(selection.series !== undefined
      ? {
          series: selection.series.name,
          seriesIndex: selection.series.sequence,
        }
      : {}),
    ...(selection.publisher !== undefined ? { publisher: selection.publisher } : {}),
    ...(selection.publishedYear !== undefined ? { publishedYear: selection.publishedYear } : {}),
    ...(selection.abridged !== undefined ? { abridged: selection.abridged } : {}),
    ...(selection.dramatized !== undefined ? { dramatized: selection.dramatized } : {}),
    audioTranscript: selection.transcript?.trim() || prev.audioTranscript || null,
  };
}

export function revertEmbeddedMetadataFields(
  cur: InboxStagedItem,
  fields: EmbeddedMetadataFieldKey[],
  source?: EmbeddedMetadataSource
): InboxStagedItem {
  const emb = source ?? cur.embeddedMetadata;
  if (!emb || fields.length === 0) return cur;

  const revertSet = new Set(fields);
  const bibliographicReverted =
    revertSet.has('title') ||
    revertSet.has('authors') ||
    revertSet.has('narrators') ||
    revertSet.has('series') ||
    revertSet.has('asin') ||
    revertSet.has('isbn');

  return {
    ...cur,
    ...(bibliographicReverted
      ? {
          importAction: undefined,
          forceCreateNew: false,
          targetBookId: null,
          replaceExistingEbook: false,
        }
      : {}),
    ...(revertSet.has('title') ? { title: emb.title } : {}),
    ...(revertSet.has('subtitle') ? { subtitle: emb.subtitle } : {}),
    ...(revertSet.has('authors') ? { authors: [...emb.authors] } : {}),
    ...(revertSet.has('narrators') ? { narrators: [...emb.narrators] } : {}),
    ...(revertSet.has('series') ? { series: emb.series, seriesIndex: emb.seriesIndex } : {}),
    ...(revertSet.has('published')
      ? { publishedYear: emb.publishedYear, publishedDate: emb.publishedDate }
      : {}),
    ...(revertSet.has('publisher') ? { publisher: emb.publisher } : {}),
    ...(revertSet.has('description') ? { description: emb.description } : {}),
    ...(revertSet.has('genres') ? { genres: [...emb.genres] } : {}),
    ...(revertSet.has('tags') ? { tags: [...emb.tags] } : {}),
    ...(revertSet.has('language') ? { language: emb.language } : {}),
    ...(revertSet.has('asin') ? { asin: emb.asin } : {}),
    ...(revertSet.has('isbn') ? { isbn: emb.isbn } : {}),
    ...(revertSet.has('flags')
      ? {
          explicit: emb.explicit,
          abridged: emb.abridged,
          dramatized: emb.dramatized,
        }
      : {}),
  };
}

export function resetItemToEmbeddedMetadata(cur: InboxStagedItem): InboxStagedItem {
  const emb = cur.embeddedMetadata;
  if (!emb) return cur;

  return {
    ...cur,
    importAction: undefined,
    forceCreateNew: false,
    targetBookId: null,
    replaceExistingEbook: false,
    title: emb.title,
    subtitle: emb.subtitle,
    authors: [...emb.authors],
    narrators: [...emb.narrators],
    series: emb.series,
    seriesIndex: emb.seriesIndex,
    publishedYear: emb.publishedYear,
    publishedDate: emb.publishedDate,
    publisher: emb.publisher,
    description: emb.description,
    genres: [...emb.genres],
    tags: [...emb.tags],
    language: emb.language,
    asin: emb.asin,
    isbn: emb.isbn,
    explicit: emb.explicit,
    abridged: emb.abridged,
    dramatized: emb.dramatized,
    coverUrl: null,
    matchStatus: 'unmatched',
    matchConfidence: null,
    matchBreakdown: null,
    matchedSource: null,
    matchedSourceUrl: null,
    matchedMethod: null,
    matchedAt: null,
  };
}
