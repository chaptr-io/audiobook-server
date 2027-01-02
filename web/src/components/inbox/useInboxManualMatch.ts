import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuickMatchProviderOptions } from '../../hooks/useQuickMatchProviderOptions';
import { ApiError } from '../../lib/api/client';
import { inboxApi } from '../../lib/api/inbox';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  InboxStagedItem,
  QuickMatchProvider,
} from '../../types/api';
import type { SelectedAudioMetadata } from '../shared/AudioIdentifyPanel';
import { applyAudioCreditsToItem, applyManualMatchToItem } from './inbox-item-mutations';
import type { InboxManualMatchFieldKey } from './InboxManualMatchModal';

interface UseInboxManualMatchOptions {
  isInboxLocked: boolean;
  defaultRegion: AudibleRegion;
  excludeTranslators: boolean;
  updateItemAndPreview: (
    itemId: string,
    updater: (item: InboxStagedItem) => InboxStagedItem,
    debounceMs?: number
  ) => void;
}

export interface ManualMatchSearchOverrides {
  title?: string;
  author?: string;
  narrator?: string;
  publisher?: string;
  series?: string;
  seriesIndex?: string;
  asin?: string;
}

export function useInboxManualMatch({
  isInboxLocked,
  defaultRegion,
  excludeTranslators,
  updateItemAndPreview,
}: UseInboxManualMatchOptions) {
  const [matchingItem, setMatchingItem] = useState<InboxStagedItem | null>(null);
  const [matchMediaType, setMatchMediaType] = useState<'audiobook' | 'ebook'>('audiobook');
  const [matchProvider, setMatchProvider] = useState<QuickMatchProvider>('auto');
  const [matchRegion, setMatchRegion] = useState<AudibleRegion>('us');
  const matchProviderOptions = useQuickMatchProviderOptions(matchingItem !== null, matchMediaType);
  const [matchQueryTitle, setMatchQueryTitle] = useState('');
  const [matchQueryAuthor, setMatchQueryAuthor] = useState('');
  const [matchQueryNarrator, setMatchQueryNarrator] = useState('');
  const [matchQueryPublisher, setMatchQueryPublisher] = useState('');
  const [matchQuerySeries, setMatchQuerySeries] = useState('');
  const [matchQuerySeriesIndex, setMatchQuerySeriesIndex] = useState('');
  const [matchQueryAsin, setMatchQueryAsin] = useState('');
  const [matchResults, setMatchResults] = useState<AudibleBookMatch[]>([]);
  const [matchConfidences, setMatchConfidences] = useState<Record<string, AudibleMatchConfidence>>(
    {}
  );
  const [matchSearchInfo, setMatchSearchInfo] = useState<AudibleSearchInfo | null>(null);
  const [matchSearching, setMatchSearching] = useState(false);
  const [matchHasSearched, setMatchHasSearched] = useState(false);
  const [matchSearchError, setMatchSearchError] = useState<string | null>(null);
  const matchSearchSeqRef = useRef(0);
  const matchSearchAbortRef = useRef<AbortController | null>(null);
  const initialMatchNarratorRef = useRef<string>('');

  const cancelInFlightMatchSearch = useCallback(() => {
    matchSearchSeqRef.current += 1;
    matchSearchAbortRef.current?.abort();
    matchSearchAbortRef.current = null;
    setMatchSearching(false);
  }, []);

  const closeAudibleSearchModal = useCallback(() => {
    cancelInFlightMatchSearch();
    setMatchingItem(null);
  }, [cancelInFlightMatchSearch]);

  useEffect(() => {
    return () => {
      matchSearchAbortRef.current?.abort();
      matchSearchAbortRef.current = null;
    };
  }, []);

  const openAudibleSearchModal = useCallback(
    (item: InboxStagedItem) => {
      if (isInboxLocked) return;
      const initialNarrator = item.narrators.join(', ');
      initialMatchNarratorRef.current = initialNarrator;
      setMatchingItem(item);
      setMatchMediaType(item.mediaKind === 'ebook' ? 'ebook' : 'audiobook');
      setMatchProvider('auto');
      setMatchRegion(defaultRegion);
      setMatchQueryTitle(item.title);
      setMatchQueryAuthor(item.authors[0] ?? '');
      setMatchQueryNarrator(initialNarrator);
      setMatchQueryPublisher(item.publisher ?? '');
      setMatchQuerySeries(item.series ?? '');
      setMatchQuerySeriesIndex(item.seriesIndex ?? '');
      setMatchQueryAsin(item.asin ?? '');
      setMatchResults([]);
      setMatchConfidences({});
      setMatchSearchInfo(null);
      setMatchHasSearched(false);
      setMatchSearchError(null);
    },
    [defaultRegion, isInboxLocked]
  );

  const runAudibleSearch = useCallback(
    async (
      title: string,
      author: string,
      asin: string,
      provider: QuickMatchProvider = matchProvider,
      itemContext: InboxStagedItem | null = matchingItem,
      narrator: string = matchQueryNarrator,
      region: AudibleRegion = matchRegion,
      publisher: string = matchQueryPublisher,
      series: string = matchQuerySeries,
      seriesIndex: string = matchQuerySeriesIndex,
      mediaType: 'audiobook' | 'ebook' = matchMediaType
    ) => {
      const effectiveMediaType: 'audiobook' | 'ebook' =
        itemContext?.mediaKind === 'ebook' ? 'ebook' : mediaType;
      const isEbookSearch = effectiveMediaType === 'ebook';
      if (
        !title.trim() &&
        !author.trim() &&
        !narrator.trim() &&
        !publisher.trim() &&
        !series.trim() &&
        !asin.trim() &&
        !itemContext?.isbn?.trim()
      ) {
        return;
      }
      const seq = ++matchSearchSeqRef.current;
      matchSearchAbortRef.current?.abort();
      const controller = new AbortController();
      matchSearchAbortRef.current = controller;
      setMatchSearching(true);
      setMatchHasSearched(true);
      setMatchSearchError(null);
      const parsedNarrators = isEbookSearch
        ? []
        : narrator
            .split(/[,;]+/)
            .map((n) => n.trim())
            .filter(Boolean);
      const narratorExplicitlyEdited =
        parsedNarrators.length > 0 && narrator.trim() !== initialMatchNarratorRef.current.trim();
      try {
        const res = await inboxApi.searchInboxAudible(
          {
            title: title.trim() || undefined,
            author: author.trim() || undefined,
            publisher: publisher.trim() || undefined,
            series: series.trim() || undefined,
            seriesIndex: seriesIndex.trim() || undefined,
            asin: asin.trim() || undefined,
            isbn: itemContext?.isbn?.trim() || undefined,
            durationSec: isEbookSearch ? undefined : itemContext?.durationSec,
            narrators: parsedNarrators.length > 0 ? parsedNarrators : undefined,
            explicitNarrator: narratorExplicitlyEdited,
            relativePath: itemContext?.sourceRelativePath,
            region,
            provider,
            mediaType: isEbookSearch ? 'ebook' : undefined,
          },
          { signal: controller.signal }
        );
        if (seq !== matchSearchSeqRef.current || controller.signal.aborted) return;
        setMatchResults(res.items);
        setMatchConfidences(res.confidences ?? {});
        setMatchSearchInfo(res.searchInfo ?? null);
      } catch (err) {
        if (seq !== matchSearchSeqRef.current || controller.signal.aborted) return;
        setMatchResults([]);
        setMatchConfidences({});
        setMatchSearchInfo(null);
        setMatchSearchError(err instanceof ApiError ? err.message : 'Metadata search failed');
      } finally {
        if (seq === matchSearchSeqRef.current) {
          if (matchSearchAbortRef.current === controller) {
            matchSearchAbortRef.current = null;
          }
          setMatchSearching(false);
        }
      }
    },
    [
      matchMediaType,
      matchProvider,
      matchQueryNarrator,
      matchQueryPublisher,
      matchQuerySeries,
      matchQuerySeriesIndex,
      matchRegion,
      matchingItem,
    ]
  );

  const applyAudibleMatch = useCallback(
    (match: AudibleBookMatch, selectedFields?: Set<InboxManualMatchFieldKey>) => {
      if (!matchingItem) return;
      const targetId = matchingItem.id;
      closeAudibleSearchModal();
      updateItemAndPreview(targetId, (item) =>
        applyManualMatchToItem(item, {
          match,
          selectedFields,
          matchMediaType,
          excludeTranslators,
        })
      );
    },
    [
      closeAudibleSearchModal,
      excludeTranslators,
      matchMediaType,
      matchingItem,
      updateItemAndPreview,
    ]
  );

  const handleMediaTypeChange = useCallback(
    (nextMediaType: 'audiobook' | 'ebook') => {
      const nextProvider: QuickMatchProvider =
        nextMediaType === 'ebook' &&
        (matchProvider === 'audible' ||
          matchProvider === 'librivox' ||
          matchProvider === 'internet_archive')
          ? 'auto'
          : matchProvider;
      setMatchMediaType(nextMediaType);
      setMatchProvider(nextProvider);
      setMatchResults([]);
      setMatchConfidences({});
      setMatchSearchInfo(null);
      void runAudibleSearch(
        matchQueryTitle,
        matchQueryAuthor,
        matchQueryAsin,
        nextProvider,
        matchingItem,
        matchQueryNarrator,
        matchRegion,
        matchQueryPublisher,
        matchQuerySeries,
        matchQuerySeriesIndex,
        nextMediaType
      );
    },
    [
      matchProvider,
      matchQueryAsin,
      matchQueryAuthor,
      matchQueryNarrator,
      matchQueryPublisher,
      matchQuerySeries,
      matchQuerySeriesIndex,
      matchQueryTitle,
      matchRegion,
      matchingItem,
      runAudibleSearch,
    ]
  );

  const handleProviderChange = useCallback(
    (nextProvider: QuickMatchProvider) => {
      setMatchProvider(nextProvider);
      if (matchHasSearched) {
        void runAudibleSearch(
          matchQueryTitle,
          matchQueryAuthor,
          matchQueryAsin,
          nextProvider,
          matchingItem,
          matchQueryNarrator,
          matchRegion,
          matchQueryPublisher,
          matchQuerySeries,
          matchQuerySeriesIndex
        );
      }
    },
    [
      matchHasSearched,
      matchQueryAsin,
      matchQueryAuthor,
      matchQueryNarrator,
      matchQueryPublisher,
      matchQuerySeries,
      matchQuerySeriesIndex,
      matchQueryTitle,
      matchRegion,
      matchingItem,
      runAudibleSearch,
    ]
  );

  const handleRegionChange = useCallback(
    (nextRegion: AudibleRegion) => {
      setMatchRegion(nextRegion);
      if (matchHasSearched) {
        void runAudibleSearch(
          matchQueryTitle,
          matchQueryAuthor,
          matchQueryAsin,
          matchProvider,
          matchingItem,
          matchQueryNarrator,
          nextRegion,
          matchQueryPublisher,
          matchQuerySeries,
          matchQuerySeriesIndex
        );
      }
    },
    [
      matchHasSearched,
      matchProvider,
      matchQueryAsin,
      matchQueryAuthor,
      matchQueryNarrator,
      matchQueryPublisher,
      matchQuerySeries,
      matchQuerySeriesIndex,
      matchQueryTitle,
      matchingItem,
      runAudibleSearch,
    ]
  );

  const handleSearch = useCallback(
    (overrides?: ManualMatchSearchOverrides) => {
      void runAudibleSearch(
        overrides?.title ?? matchQueryTitle,
        overrides?.author ?? matchQueryAuthor,
        overrides?.asin ?? matchQueryAsin,
        matchProvider,
        matchingItem,
        overrides?.narrator ?? matchQueryNarrator,
        matchRegion,
        overrides?.publisher ?? matchQueryPublisher,
        overrides?.series ?? matchQuerySeries,
        overrides?.seriesIndex ?? matchQuerySeriesIndex
      );
    },
    [
      matchProvider,
      matchQueryAsin,
      matchQueryAuthor,
      matchQueryNarrator,
      matchQueryPublisher,
      matchQuerySeries,
      matchQuerySeriesIndex,
      matchQueryTitle,
      matchRegion,
      matchingItem,
      runAudibleSearch,
    ]
  );

  const handleApplyAudioCredits = useCallback(
    (selection: SelectedAudioMetadata) => {
      if (!matchingItem || selection.fields.length === 0) return;
      updateItemAndPreview(matchingItem.id, (prev) => applyAudioCreditsToItem(prev, selection));
    },
    [matchingItem, updateItemAndPreview]
  );

  const handleAudioTranscriptDetected = useCallback(
    (transcript: string) => {
      if (!matchingItem) return;
      updateItemAndPreview(matchingItem.id, (prev) => ({
        ...prev,
        audioTranscript: transcript,
      }));
    },
    [matchingItem, updateItemAndPreview]
  );

  return {
    matchingItem,
    matchMediaType,
    matchProvider,
    matchRegion,
    matchProviderOptions,
    matchQueryTitle,
    setMatchQueryTitle,
    matchQueryAuthor,
    setMatchQueryAuthor,
    matchQueryNarrator,
    setMatchQueryNarrator,
    matchQueryPublisher,
    setMatchQueryPublisher,
    matchQuerySeries,
    setMatchQuerySeries,
    matchQuerySeriesIndex,
    setMatchQuerySeriesIndex,
    matchQueryAsin,
    setMatchQueryAsin,
    matchResults,
    matchConfidences,
    matchSearchInfo,
    matchSearching,
    matchHasSearched,
    matchSearchError,
    cancelInFlightMatchSearch,
    openAudibleSearchModal,
    closeAudibleSearchModal,
    applyAudibleMatch,
    handleMediaTypeChange,
    handleProviderChange,
    handleRegionChange,
    handleSearch,
    handleApplyAudioCredits,
    handleAudioTranscriptDetected,
  };
}
