import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { releaseActivePlayerIfTargetingBooks } from '../../../context/player/release-audio-handle';
import { ApiError, api } from '../../../lib/api';
import { formatPublishedDate } from '../../../lib/format';
import {
  type MatchFieldDiffRow,
  type MatchFieldKey,
  buildMatchDiffRow,
  formatSeriesList,
  formatSeriesSummary,
  getDefaultMatchSelection,
  isRectangularDimensions,
} from '../../../lib/match-field-diff';
import { formatMatchSourceLabel } from '../../../lib/match-sources';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  readStoredExcludeTranslators,
  writeStoredExcludeTranslators,
} from '../../../lib/quick-match-fields';
import type {
  ApplyAudibleMatchInput,
  AudibleBookMatch,
  BookDetail,
  BookSummary,
  EmbedJob,
} from '../../../types/api';
import type { SelectedAudioMetadata } from '../../shared/AudioIdentifyPanel';
import { showFeedbackSonnerToast } from '../../ui/AppToaster';

export interface BookMatchAppliedResult {
  book: BookSummary;
  sidecarWritten: boolean;
  coverUpdated: boolean;
  coverError: string | null;
  embedJob: EmbedJob | null;
  keepOpen?: boolean;
  statusLabel?: string;
}

const INITIAL_SELECTED_FIELDS: Record<MatchFieldKey, boolean> = {
  cover: true,
  title: true,
  subtitle: true,
  authors: true,
  narrators: true,
  series: true,
  publisher: true,
  published: true,
  genres: true,
  tags: true,
  language: true,
  asin: true,
  isbn: true,
  explicit: true,
  abridged: true,
  dramatized: true,
  description: true,
};

export interface UseBookMatchApplyParams {
  detail: BookDetail;
  isEbookOnly: boolean;
  isEbookMode: boolean;
  baseProviderLabel: string;
  onApplied: (result: BookMatchAppliedResult) => void;
  onAudioCreditsApplied: (selection: SelectedAudioMetadata) => void;
  onSearchError: (message: string | null) => void;
}

export function useBookMatchApply({
  detail,
  isEbookOnly,
  isEbookMode,
  baseProviderLabel,
  onApplied,
  onAudioCreditsApplied,
  onSearchError,
}: UseBookMatchApplyParams) {
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const resultsScrollYRef = useRef<number | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<AudibleBookMatch | null>(null);
  const [selectedFields, setSelectedFields] =
    useState<Record<MatchFieldKey, boolean>>(INITIAL_SELECTED_FIELDS);
  const [embedAudio, setEmbedAudio] = useState(false);
  const [excludeTranslators, setExcludeTranslators] = useState<boolean>(() =>
    readStoredExcludeTranslators()
  );
  const [applying, setApplying] = useState(false);
  const [applyingAudioCredits, setApplyingAudioCredits] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [currentCoverDims, setCurrentCoverDims] = useState<{ w: number; h: number } | null>(null);
  const [audibleCoverDims, setAudibleCoverDims] = useState<{ w: number; h: number } | null>(null);

  const providerLabel = selectedMatch
    ? formatMatchSourceLabel(selectedMatch.source === 'audnexus' ? 'audible' : selectedMatch.source)
    : baseProviderLabel;

  useEffect(() => {
    if (
      currentCoverDims &&
      !isRectangularDimensions(currentCoverDims) &&
      audibleCoverDims &&
      isRectangularDimensions(audibleCoverDims)
    ) {
      setSelectedFields((prev) => (prev.cover ? { ...prev, cover: false } : prev));
    }
  }, [currentCoverDims, audibleCoverDims]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    if (selectedMatch) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const savedY = resultsScrollYRef.current;
    if (savedY !== null) {
      resultsScrollYRef.current = null;
      window.scrollTo({ top: savedY, behavior: 'instant' });
    }
  }, [selectedMatch]);

  const resetForSearch = useCallback(() => {
    setSelectedMatch(null);
    setApplyError(null);
  }, []);

  const resetForBookChange = useCallback(() => {
    setCurrentCoverDims(null);
  }, []);

  const handleSelectCandidate = (match: AudibleBookMatch) => {
    if (typeof window !== 'undefined') {
      resultsScrollYRef.current = window.scrollY;
    }
    setSelectedMatch(match);
    setSelectedFields(getDefaultMatchSelection(match, excludeTranslators));
    setAudibleCoverDims(null);
    setApplyError(null);
  };

  const toggleField = (key: MatchFieldKey) => {
    setSelectedFields((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExcludeTranslatorsChange = (next: boolean) => {
    setExcludeTranslators(next);
    writeStoredExcludeTranslators(next);
  };

  const effectiveMatchAuthors = useMemo(() => {
    if (!selectedMatch) return [];
    const normalized = normalizeAuthorNames(selectedMatch.authors);
    return excludeTranslators ? filterTranslatorAuthors(normalized) : normalized;
  }, [selectedMatch, excludeTranslators]);

  const excludedTranslatorCount = selectedMatch
    ? normalizeAuthorNames(selectedMatch.authors).length - effectiveMatchAuthors.length
    : 0;

  const currentAuthors =
    detail.authors.length > 0
      ? detail.authors.map((a) => a.name).join(', ')
      : (detail.author ?? '');
  const currentNarrators =
    detail.narrators.length > 0
      ? detail.narrators.map((n) => n.name).join(', ')
      : (detail.narrator ?? '');
  const currentSeries =
    detail.seriesList.length > 0
      ? formatSeriesList(detail.seriesList)
      : formatSeriesSummary(detail.series, detail.seriesIndex);
  const currentPublished = formatPublishedDate(detail.publishedDate, detail.publishedYear) ?? '';

  const previewRows: MatchFieldDiffRow<MatchFieldKey>[] = selectedMatch
    ? [
        buildMatchDiffRow({
          key: 'title',
          label: 'Title',
          current: detail.title,
          incoming: selectedMatch.title,
          available: Boolean(selectedMatch.title),
        }),
        buildMatchDiffRow({
          key: 'subtitle',
          label: 'Subtitle',
          current: detail.subtitle ?? '',
          incoming: selectedMatch.subtitle ?? '',
          available: Boolean(selectedMatch.subtitle),
        }),
        buildMatchDiffRow({
          key: 'authors',
          label: 'Authors',
          current: currentAuthors,
          incoming: effectiveMatchAuthors.join(', '),
          available: effectiveMatchAuthors.length > 0,
        }),
        buildMatchDiffRow({
          key: 'narrators',
          label: 'Narrators',
          current: currentNarrators,
          incoming: selectedMatch.narrators.join(', '),
          available: selectedMatch.narrators.length > 0,
        }),
        buildMatchDiffRow({
          key: 'series',
          label: 'Series',
          current: currentSeries,
          incoming: formatSeriesList(selectedMatch.seriesList),
          available: selectedMatch.seriesList.length > 0,
        }),
        buildMatchDiffRow({
          key: 'publisher',
          label: 'Publisher',
          current: detail.publisher ?? '',
          incoming: selectedMatch.publisher ?? '',
          available: Boolean(selectedMatch.publisher),
        }),
        buildMatchDiffRow({
          key: 'published',
          label: 'Publish Date',
          current: currentPublished,
          incoming:
            formatPublishedDate(selectedMatch.publishedDate, selectedMatch.publishedYear) ?? '',
          available: Boolean(selectedMatch.publishedDate || selectedMatch.publishedYear),
        }),
        buildMatchDiffRow({
          key: 'genres',
          label: 'Genres',
          current: detail.genres.join(', '),
          incoming: selectedMatch.genres.join(', '),
          available: selectedMatch.genres.length > 0,
        }),
        buildMatchDiffRow({
          key: 'tags',
          label: 'Tags',
          current: detail.tags.join(', '),
          incoming: selectedMatch.tags.join(', '),
          available: selectedMatch.tags.length > 0,
        }),
        buildMatchDiffRow({
          key: 'language',
          label: 'Language',
          current: detail.language ?? '',
          incoming: selectedMatch.language ?? '',
          available: Boolean(selectedMatch.language),
        }),
        buildMatchDiffRow({
          key: 'asin',
          label: 'ASIN',
          current: detail.asin ?? '',
          incoming: selectedMatch.asin,
          available: Boolean(selectedMatch.asin),
          mono: true,
        }),
        buildMatchDiffRow({
          key: 'isbn',
          label: 'ISBN',
          current: detail.isbn ?? '',
          incoming: selectedMatch.isbn ?? '',
          available: Boolean(selectedMatch.isbn),
          mono: true,
        }),
        buildMatchDiffRow({
          key: 'explicit',
          label: 'Explicit',
          current: detail.explicit ? 'Yes' : 'No',
          incoming: selectedMatch.explicit ? 'Yes' : 'No',
          available: true,
        }),
        buildMatchDiffRow({
          key: 'abridged',
          label: 'Abridged',
          current: detail.abridged ? 'Yes' : 'No',
          incoming: selectedMatch.abridged ? 'Yes' : 'No',
          available: true,
        }),
        buildMatchDiffRow({
          key: 'dramatized',
          label: 'Dramatized',
          current: detail.dramatized ? 'Yes' : 'No',
          incoming: selectedMatch.dramatized ? 'Yes' : 'No',
          available: true,
        }),
        buildMatchDiffRow({
          key: 'description',
          label: 'Description',
          current: detail.description ?? '',
          incoming: selectedMatch.description ?? '',
          available: Boolean(selectedMatch.description),
          multiline: true,
        }),
      ]
    : [];

  const selectedCount = selectedMatch
    ? previewRows.filter((row) => selectedFields[row.key]).length +
      (selectedMatch.coverUrl && selectedFields.cover ? 1 : 0)
    : 0;

  const handleApply = async () => {
    if (!selectedMatch || selectedCount === 0) return;
    const targetBookId = detail.id;
    setApplying(true);
    setApplyError(null);

    const payload: ApplyAudibleMatchInput = {
      writeSidecar: true,
      embedAudio,
      excludeTranslators,
      ...(!isEbookMode || isEbookOnly
        ? {
            source: selectedMatch.source === 'audnexus' ? 'audible' : selectedMatch.source,
            sourceUrl: selectedMatch.sourceUrl?.trim() || null,
          }
        : {}),
    };

    if (selectedFields.title && selectedMatch.title) payload.title = selectedMatch.title;
    if (selectedFields.subtitle) payload.subtitle = selectedMatch.subtitle;
    if (selectedFields.authors) payload.authors = effectiveMatchAuthors;
    if (selectedFields.narrators) payload.narrators = selectedMatch.narrators;
    if (selectedFields.series) payload.seriesList = selectedMatch.seriesList;
    if (selectedFields.publisher) payload.publisher = selectedMatch.publisher;
    if (selectedFields.published) {
      payload.publishedDate = selectedMatch.publishedDate;
      payload.publishedYear = selectedMatch.publishedYear;
    }
    if (selectedFields.genres) payload.genres = selectedMatch.genres;
    if (selectedFields.tags) payload.tags = selectedMatch.tags;
    if (selectedFields.language) payload.language = selectedMatch.language;
    if (selectedFields.asin) payload.asin = selectedMatch.asin || null;
    if (selectedFields.isbn) payload.isbn = selectedMatch.isbn;
    if (selectedFields.explicit) payload.explicit = selectedMatch.explicit;
    if (selectedFields.abridged) payload.abridged = selectedMatch.abridged;
    if (selectedFields.dramatized) payload.dramatized = Boolean(selectedMatch.dramatized);
    if (selectedFields.description) payload.description = selectedMatch.description;
    if (selectedFields.cover && selectedMatch.coverUrl) payload.coverUrl = selectedMatch.coverUrl;
    if (
      (!isEbookMode || isEbookOnly || detail.rating == null) &&
      selectedMatch.rating != null &&
      selectedMatch.rating > 0
    ) {
      payload.rating = selectedMatch.rating;
      payload.ratingCount = selectedMatch.ratingCount ?? null;
    }

    try {
      if (embedAudio) {
        await releaseActivePlayerIfTargetingBooks([targetBookId]);
      }
      const res = await api.applyAudibleMatch(targetBookId, payload);
      if (detailRef.current.id !== targetBookId) return;
      onApplied(res);
    } catch (err) {
      if (detailRef.current.id !== targetBookId) return;
      setApplyError(
        err instanceof ApiError ? err.message : `Failed to apply ${providerLabel} metadata`
      );
    } finally {
      setApplying(false);
    }
  };

  const handleApplySelectedAudio = async (selection: SelectedAudioMetadata) => {
    if (selection.fields.length === 0) return;
    setApplyingAudioCredits(true);
    onSearchError(null);
    try {
      const updated = await api.updateBook(detail.id, {
        ...(selection.title !== undefined ? { title: selection.title } : {}),
        ...(selection.authors !== undefined ? { authors: selection.authors } : {}),
        ...(selection.narrators !== undefined ? { narrators: selection.narrators } : {}),
        ...(selection.series !== undefined
          ? {
              seriesList: [
                {
                  name: selection.series.name,
                  sequence: selection.series.sequence,
                },
              ],
            }
          : {}),
        ...(selection.publisher !== undefined ? { publisher: selection.publisher } : {}),
        ...(selection.publishedYear !== undefined
          ? { publishedYear: selection.publishedYear }
          : {}),
        ...(selection.dramatized !== undefined ? { dramatized: selection.dramatized } : {}),
        ...(selection.abridged !== undefined ? { abridged: selection.abridged } : {}),
        writeSidecar: true,
      });

      onAudioCreditsApplied(selection);

      const count = selection.fields.length;
      const appliedMessage = `Applied ${count} detected ${count === 1 ? 'field' : 'fields'} to book metadata`;

      onApplied({
        book: updated.book,
        sidecarWritten: updated.sidecarWritten,
        coverUpdated: false,
        coverError: null,
        embedJob: null,
        statusLabel: appliedMessage,
      });

      showFeedbackSonnerToast({
        title: appliedMessage,
        tone: 'success',
      });
    } catch (err) {
      onSearchError(err instanceof Error ? err.message : 'Failed to apply detected metadata');
    } finally {
      setApplyingAudioCredits(false);
    }
  };

  return {
    selectedMatch,
    setSelectedMatch,
    selectedFields,
    toggleField,
    embedAudio,
    setEmbedAudio,
    excludeTranslators,
    handleExcludeTranslatorsChange,
    applying,
    applyingAudioCredits,
    applyError,
    currentCoverDims,
    setCurrentCoverDims,
    audibleCoverDims,
    setAudibleCoverDims,
    providerLabel,
    excludedTranslatorCount,
    previewRows,
    selectedCount,
    resetForSearch,
    resetForBookChange,
    handleSelectCandidate,
    handleApply,
    handleApplySelectedAudio,
  };
}
