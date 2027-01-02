import {
  type MatchFieldDiffRow,
  type MatchFieldKey,
  buildMatchDiffRow,
  formatSeriesSummary,
  stripHtmlToText,
} from '../../lib/match-field-diff';
import { QUICK_MATCH_FIELD_OPTIONS } from '../../lib/quick-match-fields';
import type { AudibleBookMatch, InboxStagedItem } from '../../types/api';

export type InboxManualMatchFieldKey = MatchFieldKey;

export type ManualMatchFieldPreview = MatchFieldDiffRow<InboxManualMatchFieldKey>;

export interface StagedMatchDraft {
  title: string;
  subtitle: string;
  authors: string;
  narrators: string;
  series: string;
  seriesIndex: string;
  publisher: string;
  published: string;
  genres: string;
  tags: string;
  language: string;
  asin: string;
  isbn: string;
  description: string;
  explicit: boolean;
  abridged: boolean;
  dramatized: boolean;
}

export interface StagedInboxMatch {
  key: string;
  match: AudibleBookMatch;
  sourceLabel: string;
  initialDescription: string;
}

export function buildInitialDraft(cand: AudibleBookMatch): {
  draft: StagedMatchDraft;
  initialDescription: string;
} {
  const initialDescription = stripHtmlToText(cand.description);
  return {
    initialDescription,
    draft: {
      title: cand.title.trim(),
      subtitle: (cand.subtitle ?? '').trim(),
      authors: cand.authors.join(', '),
      narrators: cand.narrators.join(', '),
      series: (cand.seriesList[0]?.name ?? '').trim(),
      seriesIndex: (cand.seriesList[0]?.sequence ?? '').trim(),
      publisher: (cand.publisher ?? '').trim(),
      published:
        cand.publishedDate?.trim() || (cand.publishedYear ? String(cand.publishedYear) : ''),
      genres: cand.genres.join(', '),
      tags: cand.tags.join(', '),
      language: (cand.language ?? '').trim(),
      asin: (cand.asin ?? '').trim(),
      isbn: (cand.isbn ?? '').trim(),
      description: initialDescription,
      explicit: Boolean(cand.explicit),
      abridged: Boolean(cand.abridged),
      dramatized: Boolean(cand.dramatized),
    },
  };
}

export function splitCommaList(value: string): string[] {
  return value
    .split(/[,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function buildManualMatchFieldPreviews(
  item: InboxStagedItem,
  cand: AudibleBookMatch,
  draft: StagedMatchDraft
): ManualMatchFieldPreview[] {
  const rows: ManualMatchFieldPreview[] = [];

  const titleVal = draft.title.trim();
  const subtitleVal = draft.subtitle.trim();
  const authorsVal = draft.authors.trim();
  const narratorsVal = draft.narrators.trim();
  const seriesVal = formatSeriesSummary(draft.series, draft.seriesIndex);
  const publisherVal = draft.publisher.trim();
  const publishedVal = draft.published.trim();
  const genresVal = draft.genres.trim();
  const tagsVal = draft.tags.trim();
  const languageVal = draft.language.trim();
  const asinVal = draft.asin.trim();
  const isbnVal = draft.isbn.trim();
  const descriptionVal = draft.description.trim();

  const pushIf = (
    key: InboxManualMatchFieldKey,
    label: string,
    include: boolean,
    current: string,
    incoming: string,
    opts?: { mono?: boolean; multiline?: boolean }
  ) => {
    if (!include) return;
    rows.push(
      buildMatchDiffRow({
        key,
        label,
        current,
        incoming,
        available: Boolean(incoming.trim()),
        mono: opts?.mono,
        multiline: opts?.multiline,
      })
    );
  };

  for (const opt of QUICK_MATCH_FIELD_OPTIONS) {
    switch (opt.key) {
      case 'title':
        pushIf('title', opt.label, Boolean(cand.title.trim() || titleVal), item.title, titleVal);
        break;
      case 'subtitle':
        pushIf(
          'subtitle',
          opt.label,
          Boolean(cand.subtitle?.trim() || item.subtitle?.trim() || subtitleVal),
          item.subtitle ?? '',
          subtitleVal
        );
        break;
      case 'authors':
        pushIf(
          'authors',
          opt.label,
          Boolean(cand.authors.length > 0 || authorsVal),
          (item.authors ?? []).join(', '),
          authorsVal
        );
        break;
      case 'narrators':
        pushIf(
          'narrators',
          opt.label,
          Boolean(cand.narrators.length > 0 || narratorsVal),
          (item.narrators ?? []).join(', '),
          narratorsVal
        );
        break;
      case 'series':
        pushIf(
          'series',
          opt.label,
          Boolean(cand.seriesList[0]?.name || seriesVal || item.series?.trim()),
          formatSeriesSummary(item.series, item.seriesIndex),
          seriesVal
        );
        break;
      case 'publisher':
        pushIf(
          'publisher',
          opt.label,
          Boolean(cand.publisher?.trim() || publisherVal),
          item.publisher ?? '',
          publisherVal
        );
        break;
      case 'published':
        pushIf(
          'published',
          opt.label,
          Boolean(cand.publishedDate?.trim() || cand.publishedYear || publishedVal),
          item.publishedDate?.trim() || (item.publishedYear ? String(item.publishedYear) : ''),
          publishedVal
        );
        break;
      case 'genres':
        pushIf(
          'genres',
          opt.label,
          Boolean(cand.genres.length > 0 || genresVal),
          (item.genres ?? []).join(', '),
          genresVal
        );
        break;
      case 'tags':
        pushIf(
          'tags',
          opt.label,
          Boolean(cand.tags.length > 0 || tagsVal),
          (item.tags ?? []).join(', '),
          tagsVal
        );
        break;
      case 'language':
        pushIf(
          'language',
          opt.label,
          Boolean(cand.language?.trim() || languageVal),
          item.language ?? '',
          languageVal
        );
        break;
      case 'asin':
        pushIf('asin', opt.label, Boolean(cand.asin?.trim() || asinVal), item.asin ?? '', asinVal, {
          mono: true,
        });
        break;
      case 'isbn':
        pushIf('isbn', opt.label, Boolean(cand.isbn?.trim() || isbnVal), item.isbn ?? '', isbnVal, {
          mono: true,
        });
        break;
      case 'explicit':
        pushIf(
          'explicit',
          opt.label,
          Boolean(cand.explicit) !== Boolean(item.explicit) ||
            draft.explicit !== Boolean(item.explicit),
          item.explicit ? 'Yes' : 'No',
          draft.explicit ? 'Yes' : 'No'
        );
        break;
      case 'abridged':
        pushIf(
          'abridged',
          opt.label,
          Boolean(cand.abridged) !== Boolean(item.abridged) ||
            draft.abridged !== Boolean(item.abridged),
          item.abridged ? 'Yes' : 'No',
          draft.abridged ? 'Yes' : 'No'
        );
        break;
      case 'dramatized':
        pushIf(
          'dramatized',
          opt.label,
          Boolean(cand.dramatized) !== Boolean(item.dramatized) ||
            draft.dramatized !== Boolean(item.dramatized),
          item.dramatized ? 'Yes' : 'No',
          draft.dramatized ? 'Yes' : 'No'
        );
        break;
      case 'description':
        pushIf(
          'description',
          opt.label,
          Boolean(cand.description?.trim() || descriptionVal),
          stripHtmlToText(item.description),
          descriptionVal,
          { multiline: true }
        );
        break;
    }
  }

  if (cand.coverUrl?.trim()) {
    pushIf('cover', 'Cover', true, item.coverUrl ?? '', cand.coverUrl);
  }

  return rows;
}

export function getDefaultInboxSelectedFields(
  cand: AudibleBookMatch,
  previews: ReadonlyArray<ManualMatchFieldPreview>
): Set<InboxManualMatchFieldKey> {
  return new Set(
    previews
      .filter((f) => {
        if (!f.differs) return false;
        if (f.key === 'explicit' || f.key === 'abridged' || f.key === 'dramatized') {
          return cand[f.key] !== null && cand[f.key] !== undefined;
        }
        return Boolean(f.incoming);
      })
      .map((f) => f.key)
  );
}

export function buildStagedMatchPayload(
  base: AudibleBookMatch,
  draft: StagedMatchDraft,
  initialDescription: string
): AudibleBookMatch {
  const trimmedSeries = draft.series.trim();
  const trimmedSeriesIndex = draft.seriesIndex.trim();
  const nextSeriesList = trimmedSeries
    ? [{ name: trimmedSeries, sequence: trimmedSeriesIndex || null }, ...base.seriesList.slice(1)]
    : [];
  const trimmedPublished = draft.published.trim();
  const initialPublished = (
    base.publishedDate?.trim() || (base.publishedYear ? String(base.publishedYear) : '')
  ).trim();
  const publishedEdited = trimmedPublished !== initialPublished;
  let publishedYear: number | null;
  let publishedDate: string | null;
  if (!publishedEdited) {
    publishedYear = base.publishedYear ?? null;
    const isoPrefix = base.publishedDate?.trim().match(/^(\d{4}-\d{2}(?:-\d{2})?)/);
    publishedDate = isoPrefix ? isoPrefix[1]! : base.publishedDate?.trim() || null;
  } else if (!trimmedPublished) {
    publishedYear = null;
    publishedDate = null;
  } else {
    const isoMatch = trimmedPublished.match(/^(\d{4}-\d{2}(?:-\d{2})?)/);
    const yearMatch = trimmedPublished.match(/\b(\d{4})\b/);
    publishedYear = yearMatch ? Number(yearMatch[1]) : null;
    publishedDate = isoMatch ? isoMatch[1]! : null;
  }
  const descriptionEdited = draft.description !== initialDescription;

  return {
    ...base,
    title: draft.title.trim() || base.title,
    subtitle: draft.subtitle.trim() || null,
    authors: splitCommaList(draft.authors),
    narrators: splitCommaList(draft.narrators),
    seriesList: nextSeriesList,
    publisher: draft.publisher.trim() || null,
    publishedYear,
    publishedDate,
    genres: splitCommaList(draft.genres),
    tags: splitCommaList(draft.tags),
    language: draft.language.trim() || null,
    asin: draft.asin.trim(),
    isbn: draft.isbn.trim() || null,
    description: descriptionEdited ? draft.description.trim() || null : base.description,
    explicit: draft.explicit,
    abridged: draft.abridged,
    dramatized: draft.dramatized,
  };
}
