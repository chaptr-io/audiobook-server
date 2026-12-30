import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Check,
  FileAudio,
  Info,
  Loader2,
  Play,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { RadioButtonOption, RadioGroup, RadioIndicator } from '../components/ui/RadioGroup';
import { Select } from '../components/ui/Select';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { releaseActivePlayerIfTargetingBooks } from '../context/player/release-audio-handle';
import { api } from '../lib/api';
import { ensureFreshSession, refreshAuthCookieDetailed } from '../lib/api/client';
import {
  type ConvertOriginalHandling,
  type ConvertSourceInfo,
  type ConvertTargetFormat,
  estimateOutputSize,
  formatChannelLabel,
  formatSampleRate,
  formatSourceBitrate,
  getLowBitrateOpusWarning,
  getM4bRecommendation,
  getOpusRecommendation,
  isAlreadySingleFileTarget,
  M4B_BITRATES,
  type M4bBitratePreset,
  OPUS_BITRATES,
  type OpusBitratePreset,
} from '../lib/convert-estimation';
import { parseConvertSearchParams } from '../lib/convert-route';
import { formatBytes, formatDuration } from '../lib/format';
import { useAppQuery } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { BatchJob, BookDetail, BookSummary, BookVersion } from '../types/api';

interface ConvertAudioPageProps {
  books: BookSummary[];
  onStarted: (job: BatchJob, wasSelection: boolean) => void;
}

interface PreviewState {
  bookId: string;
  bookTitle: string;
  convertedUrl: string;
  trackId: string;
  trackOffsetSec: number;
  previewDurationSec: number;
}

export function ConvertAudioPage({ books, onStarted }: ConvertAudioPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const parsedScope = useMemo(() => parseConvertSearchParams(searchParams), [searchParams]);

  // Load full detail (and versions) for single-book scope — also serves cross-library books
  // that are absent from the active library's `books` summary list.
  const singleBookDetailQuery = useAppQuery<BookDetail>({
    queryKey: queryKeys.books.detail(parsedScope.mode === 'book' ? parsedScope.bookId : ''),
    queryFn: () => api.getBook(parsedScope.mode === 'book' ? parsedScope.bookId : ''),
    enabled: parsedScope.mode === 'book' && Boolean(parsedScope.bookId),
  });

  // Resolve target books from workspace book list, falling back to singleBookDetailQuery
  const targetBooks = useMemo<BookSummary[]>(() => {
    if (parsedScope.mode === 'series') {
      const matched = books.filter(
        (b) => b.hasAudio !== false && b.seriesList?.some((s) => s.id === parsedScope.seriesId)
      );
      return matched.sort((a, b) => {
        const seqA = a.seriesList?.find((s) => s.id === parsedScope.seriesId)?.sequence ?? null;
        const seqB = b.seriesList?.find((s) => s.id === parsedScope.seriesId)?.sequence ?? null;
        if (seqA != null && seqB != null) {
          const numA = Number.parseFloat(seqA);
          const numB = Number.parseFloat(seqB);
          if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
            return numA - numB;
          }
          return seqA.localeCompare(seqB, undefined, { numeric: true });
        }
        if (seqA != null) return -1;
        if (seqB != null) return 1;
        return a.title.localeCompare(b.title);
      });
    }
    if (parsedScope.mode === 'book') {
      const found = books.find((b) => b.id === parsedScope.bookId);
      if (found) return found.hasAudio !== false ? [found] : [];
      return singleBookDetailQuery.data && singleBookDetailQuery.data.hasAudio !== false
        ? [singleBookDetailQuery.data]
        : [];
    }
    const byId = new Map(books.map((b) => [b.id, b]));
    return parsedScope.bookIds
      .map((id) => byId.get(id))
      .filter((b): b is BookSummary => Boolean(b && b.hasAudio !== false));
  }, [books, parsedScope, singleBookDetailQuery.data]);

  const seriesName = useMemo(() => {
    if (parsedScope.mode !== 'series') return null;
    for (const b of targetBooks) {
      const match = b.seriesList?.find((s) => s.id === parsedScope.seriesId);
      if (match?.name) return match.name;
    }
    return null;
  }, [parsedScope, targetBooks]);

  const singleBook = targetBooks.length === 1 ? targetBooks[0] : null;
  const isSingleBookMode = parsedScope.mode === 'book' || targetBooks.length === 1;

  // Selection state (all targeted books checked by default; already-matching lossless books auto-skipped)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const initializedTargetKeyRef = useRef<string>('');
  const userTouchedSelectionRef = useRef<boolean>(false);
  const targetKey = useMemo(() => targetBooks.map((b) => b.id).join(','), [targetBooks]);

  useEffect(() => {
    if (targetKey && targetKey !== initializedTargetKeyRef.current) {
      initializedTargetKeyRef.current = targetKey;
      userTouchedSelectionRef.current = false;
      setSelectedIds(new Set(targetBooks.map((b) => b.id)));
    }
  }, [targetKey, targetBooks]);

  // Conversion settings
  const [format, setFormat] = useState<ConvertTargetFormat>('opus');
  const [m4bBitrate, setM4bBitrate] = useState<M4bBitratePreset>('auto');
  const [opusBitrate, setOpusBitrate] = useState<OpusBitratePreset>('48k');
  const [autoPerBook, setAutoPerBook] = useState<boolean>(true);
  const [showOpusInfo, setShowOpusInfo] = useState<boolean>(false);
  const [mono, setMono] = useState<boolean>(true);
  const [originalHandling, setOriginalHandling] = useState<ConvertOriginalHandling>('recycle');

  // Single-book versions
  const [sourceVersionId, setSourceVersionId] = useState<string>(
    parsedScope.mode === 'book' ? (parsedScope.sourceVersionId ?? '') : ''
  );

  const singleBookVersions: BookVersion[] = useMemo(() => {
    if (parsedScope.mode !== 'book') return [];
    return (singleBookDetailQuery.data?.versions ?? []).filter((v) => !v.trashedAt);
  }, [parsedScope.mode, singleBookDetailQuery.data]);

  useEffect(() => {
    const initialVersionId = parsedScope.mode === 'book' ? (parsedScope.sourceVersionId ?? '') : '';
    setSourceVersionId(initialVersionId);
  }, [parsedScope]);

  useEffect(() => {
    if (parsedScope.mode !== 'book' || sourceVersionId || singleBookVersions.length === 0) return;
    const primary = singleBookVersions.find((v) => v.isPrimary) ?? singleBookVersions[0];
    if (primary) setSourceVersionId(primary.id);
  }, [parsedScope.mode, singleBookVersions, sourceVersionId]);

  // Load source info (probed for single book, fast DB batch for multiple books)
  const firstTargetBook = targetBooks.length === 1 ? targetBooks[0] : null;
  const sourceInfoQuery = useAppQuery<Record<string, ConvertSourceInfo>>({
    queryKey: firstTargetBook
      ? queryKeys.books.convertInfo(firstTargetBook.id, sourceVersionId || null)
      : queryKeys.books.batchConvertInfo(targetKey),
    queryFn: async () => {
      if (firstTargetBook) {
        const bookId = firstTargetBook.id;
        const info = await api.getConvertInfo(bookId, sourceVersionId || undefined);
        return { [bookId]: info };
      }
      const bookIds = targetBooks.map((b) => b.id);
      const res = await api.getBatchConvertInfo(bookIds);
      return res.items ?? {};
    },
    enabled: targetBooks.length > 0,
    staleTime: 0,
  });

  const sourceInfoByBook: Record<string, ConvertSourceInfo> = useMemo(
    () => sourceInfoQuery.data ?? {},
    [sourceInfoQuery.data]
  );
  const loadingSourceInfo = targetBooks.length > 0 && sourceInfoQuery.isFetching;

  // Preview state
  const [previewTargetBookId, setPreviewTargetBookId] = useState<string | null>(null);
  const [previewLoadingBookId, setPreviewLoadingBookId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [playingMode, setPlayingMode] = useState<'original' | 'converted' | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activeBitrate = format === 'm4b' ? m4bBitrate : opusBitrate;

  const resolveBookEncoding = useCallback(
    (
      bookId: string
    ): {
      bitrate: M4bBitratePreset | OpusBitratePreset;
      mono: boolean;
      isAutoRecommended: boolean;
    } => {
      if (autoPerBook) {
        if (format === 'opus') {
          const rec = getOpusRecommendation(sourceInfoByBook[bookId]);
          if (rec) {
            return { bitrate: rec.bitrate, mono: rec.mono, isAutoRecommended: true };
          }
        } else {
          const rec = getM4bRecommendation(sourceInfoByBook[bookId]);
          if (rec) {
            return { bitrate: rec.bitrate, mono: false, isAutoRecommended: true };
          }
        }
      }
      return {
        bitrate: activeBitrate,
        mono: format === 'opus' ? mono : false,
        isAutoRecommended: false,
      };
    },
    [activeBitrate, autoPerBook, format, mono, sourceInfoByBook]
  );

  const stopPreviewAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onloadedmetadata = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setPlayingMode(null);
  }, []);

  const previewUrlRef = useRef<string | null>(null);
  previewUrlRef.current = preview?.convertedUrl ?? null;

  const clearPreview = useCallback(() => {
    stopPreviewAudio();
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    setPreviewLoadingBookId(null);
    setPreviewTargetBookId(null);
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev.convertedUrl);
      return null;
    });
    previewUrlRef.current = null;
    setPreviewError(null);
  }, [stopPreviewAudio]);

  useEffect(() => {
    return () => {
      if (previewAbortRef.current) previewAbortRef.current.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      const audio = audioRef.current;
      if (audio) {
        audio.onloadedmetadata = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        audioRef.current = null;
      }
    };
  }, []);

  // Clear preview whenever encoding settings change
  useEffect(() => {
    clearPreview();
  }, [format, m4bBitrate, opusBitrate, autoPerBook, mono, sourceVersionId, clearPreview]);

  const handleBack = useCallback(() => {
    clearPreview();
    if (window.history.length > 1) {
      void navigate(-1);
    } else if (parsedScope.mode === 'series') {
      void navigate(`/series/${encodeURIComponent(parsedScope.seriesId)}`);
    } else if (parsedScope.mode === 'book') {
      void navigate(`/books/${encodeURIComponent(parsedScope.bookId)}`);
    } else {
      void navigate('/');
    }
  }, [clearPreview, navigate, parsedScope]);

  // Reset manual selection flag when switching target format so auto-skip re-evaluates cleanly
  useEffect(() => {
    userTouchedSelectionRef.current = false;
  }, [format]);

  // Auto-skip books that are already single-file in the target format and would only do a redundant lossless remux
  useEffect(() => {
    if (targetBooks.length <= 1 || userTouchedSelectionRef.current) return;
    if (Object.keys(sourceInfoByBook).length === 0) return;
    const next = new Set<string>();
    for (const book of targetBooks) {
      const info = sourceInfoByBook[book.id];
      const enc = resolveBookEncoding(book.id);
      const isRedundantRemux = isAlreadySingleFileTarget(info, format) && enc.bitrate === 'auto';
      if (!isRedundantRemux) {
        next.add(book.id);
      }
    }
    setSelectedIds(next);
  }, [targetBooks, sourceInfoByBook, format, resolveBookEncoding]);

  const toggleBook = useCallback((bookId: string) => {
    userTouchedSelectionRef.current = true;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    userTouchedSelectionRef.current = true;
    setSelectedIds(new Set(targetBooks.map((b) => b.id)));
  }, [targetBooks]);

  const deselectAll = useCallback(() => {
    userTouchedSelectionRef.current = true;
    setSelectedIds(new Set());
  }, []);

  const alreadyMatchingCount = useMemo(
    () =>
      targetBooks.filter((b) => isAlreadySingleFileTarget(sourceInfoByBook[b.id], format)).length,
    [targetBooks, sourceInfoByBook, format]
  );

  const deselectAlreadyMatching = useCallback(() => {
    userTouchedSelectionRef.current = true;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const b of targetBooks) {
        if (isAlreadySingleFileTarget(sourceInfoByBook[b.id], format)) {
          next.delete(b.id);
        }
      }
      return next;
    });
  }, [targetBooks, sourceInfoByBook, format]);

  // Aggregate size estimate across selected books
  const aggregateEstimate = useMemo(() => {
    let totalOriginalBytes = 0;
    let totalEstimatedBytes = 0;
    let losslessCount = 0;
    let estimatedCount = 0;

    for (const b of targetBooks) {
      if (!selectedIds.has(b.id)) continue;
      const info = sourceInfoByBook[b.id];
      const enc = resolveBookEncoding(b.id);
      const est = estimateOutputSize(info, format, enc.bitrate, enc.mono);
      if (info && est) {
        totalOriginalBytes += info.totalBytes;
        totalEstimatedBytes += est.estimatedBytes;
        if (est.isLosslessCopy) losslessCount++;
        estimatedCount++;
      }
    }
    if (estimatedCount === 0 || totalOriginalBytes <= 0) return null;
    const diffBytes = totalOriginalBytes - totalEstimatedBytes;
    const diffPercent = Math.round((Math.abs(diffBytes) / totalOriginalBytes) * 100);
    return {
      totalOriginalBytes,
      totalEstimatedBytes,
      diffBytes,
      diffPercent,
      losslessCount,
      estimatedCount,
    };
  }, [targetBooks, selectedIds, sourceInfoByBook, format, resolveBookEncoding]);

  const singleSourceInfo = singleBook ? (sourceInfoByBook[singleBook.id] ?? null) : null;
  const opusRecommendation = useMemo(
    () => (isSingleBookMode && format === 'opus' ? getOpusRecommendation(singleSourceInfo) : null),
    [isSingleBookMode, format, singleSourceInfo]
  );
  const m4bRecommendation = useMemo(
    () => (isSingleBookMode && format === 'm4b' ? getM4bRecommendation(singleSourceInfo) : null),
    [isSingleBookMode, format, singleSourceInfo]
  );
  const lowBitrateWarning = useMemo(
    () =>
      isSingleBookMode && format === 'opus' ? getLowBitrateOpusWarning(singleSourceInfo) : null,
    [isSingleBookMode, format, singleSourceInfo]
  );

  const handleGeneratePreview = useCallback(
    async (book: BookSummary) => {
      if (preview?.bookId === book.id && !previewLoadingBookId) {
        clearPreview();
        return;
      }
      clearPreview();
      setPreviewTargetBookId(book.id);
      setPreviewLoadingBookId(book.id);
      setPreviewError(null);

      const controller = new AbortController();
      previewAbortRef.current = controller;

      try {
        const enc = resolveBookEncoding(book.id);
        await ensureFreshSession();
        const fetchPreviewOnce = () =>
          fetch(`/api/books/${encodeURIComponent(book.id)}/convert-preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            signal: controller.signal,
            body: JSON.stringify({
              format,
              bitrate: enc.bitrate,
              mono: enc.mono,
              sourceVersionId: isSingleBookMode && sourceVersionId ? sourceVersionId : undefined,
            }),
          });
        let res = await fetchPreviewOnce();
        if (res.status === 401 && !controller.signal.aborted) {
          const refreshed = await refreshAuthCookieDetailed();
          if (refreshed === 'ok' && !controller.signal.aborted) {
            res = await fetchPreviewOnce();
          }
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error || `Preview failed (${res.status})`);
        }
        const trackId = res.headers.get('X-Preview-Track-Id') || '';
        const trackOffsetSec = Number(res.headers.get('X-Preview-Track-Offset-Sec') || '0') || 0;
        const previewDurationSec = Number(res.headers.get('X-Preview-Duration-Sec') || '30') || 30;
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const convertedUrl = URL.createObjectURL(blob);
        previewUrlRef.current = convertedUrl;
        setPreview({
          bookId: book.id,
          bookTitle: book.title,
          convertedUrl,
          trackId,
          trackOffsetSec,
          previewDurationSec,
        });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setPreviewError(err instanceof Error ? err.message : 'Failed to generate preview');
        }
      } finally {
        if (previewAbortRef.current === controller) {
          setPreviewLoadingBookId(null);
        }
      }
    },
    [
      clearPreview,
      format,
      isSingleBookMode,
      preview?.bookId,
      previewLoadingBookId,
      resolveBookEncoding,
      sourceVersionId,
    ]
  );

  const handlePlayPreview = useCallback(
    (mode: 'original' | 'converted') => {
      if (!preview) return;
      if (playingMode === mode) {
        stopPreviewAudio();
        return;
      }
      stopPreviewAudio();
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;

      if (mode === 'converted') {
        audio.onloadedmetadata = null;
        audio.src = preview.convertedUrl;
        audio.currentTime = 0;
      } else {
        audio.src = `/api/tracks/${encodeURIComponent(preview.trackId)}/stream`;
        const seekTarget = preview.trackOffsetSec;
        audio.onloadedmetadata = () => {
          audio.onloadedmetadata = null;
          if (seekTarget > 0) audio.currentTime = seekTarget;
        };
      }

      audio.onended = () => setPlayingMode(null);
      audio.onerror = () => setPlayingMode(null);
      setPlayingMode(mode);
      audio.play().catch(() => setPlayingMode(null));
    },
    [playingMode, preview, stopPreviewAudio]
  );

  const selectedBookIds = useMemo(
    () => targetBooks.filter((b) => selectedIds.has(b.id)).map((b) => b.id),
    [targetBooks, selectedIds]
  );

  const handleStartConversion = useCallback(async () => {
    if (selectedBookIds.length === 0 || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    clearPreview();

    try {
      await releaseActivePlayerIfTargetingBooks(selectedBookIds);
      const perBookOptions = autoPerBook
        ? Object.fromEntries(
            selectedBookIds.map((id) => {
              const enc = resolveBookEncoding(id);
              return [
                id,
                format === 'opus'
                  ? { bitrate: enc.bitrate, mono: enc.mono }
                  : { bitrate: enc.bitrate },
              ];
            })
          )
        : undefined;
      const job = await api.startBatchConvert({
        bookIds: selectedBookIds,
        format,
        bitrate: activeBitrate,
        mono: format === 'opus' ? mono : false,
        perBookOptions,
        sourceVersionId: isSingleBookMode && sourceVersionId ? sourceVersionId : undefined,
        originalHandling,
      });
      onStarted(job, parsedScope.mode === 'selection');
      handleBack();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to start conversion job');
      setSubmitting(false);
    }
  }, [
    activeBitrate,
    autoPerBook,
    clearPreview,
    format,
    handleBack,
    isSingleBookMode,
    mono,
    onStarted,
    originalHandling,
    parsedScope.mode,
    resolveBookEncoding,
    selectedBookIds,
    sourceVersionId,
    submitting,
  ]);

  const scopeLabel = useMemo(() => {
    if (parsedScope.mode === 'series') {
      return seriesName ? `Series: ${seriesName}` : 'Series';
    }
    if (parsedScope.mode === 'book' && singleBook) {
      return singleBook.title;
    }
    return `${targetBooks.length} selected ${targetBooks.length === 1 ? 'book' : 'books'}`;
  }, [parsedScope.mode, seriesName, singleBook, targetBooks.length]);

  const allSelected = targetBooks.length > 0 && selectedBookIds.length === targetBooks.length;

  useHeaderBackAction({ onClick: handleBack, label: 'Back' });

  return (
    <div className="space-y-5">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-lg font-bold text-stone-100">Merge / Convert Audio</h1>
            <span className="hidden truncate rounded-full bg-stone-800 px-2.5 py-0.5 text-[11px] font-medium text-stone-300 sm:inline-block">
              {scopeLabel}
            </span>
          </div>
        }
        controls={
          <button
            type="button"
            onClick={handleStartConversion}
            disabled={submitting || selectedBookIds.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-stone-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArrowRightLeft className="h-3.5 w-3.5" />
            )}
            <span>
              {selectedBookIds.length <= 1
                ? 'Start Conversion'
                : `Convert ${selectedBookIds.length} Books`}
            </span>
          </button>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5">
        {submitError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-sm text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{submitError}</span>
          </div>
        )}

        {targetBooks.length === 0 ? (
          parsedScope.mode === 'book' && singleBookDetailQuery.isPending ? (
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-stone-800 bg-stone-900/60 p-8 text-sm text-stone-300">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span>Loading audiobook…</span>
            </div>
          ) : (
            <div className="rounded-2xl border border-stone-800 bg-stone-900/60 p-8 text-center">
              <FileAudio className="mx-auto mb-3 h-10 w-10 text-stone-600" />
              <p className="text-base font-medium text-stone-200">
                No books selected for conversion
              </p>
              <p className="mt-1 text-sm text-stone-400">
                Select one or more books from a library or series page, then open Merge / Convert
                Audio.
              </p>
              <button
                type="button"
                onClick={handleBack}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-3.5 py-1.5 text-sm font-medium text-stone-200 hover:bg-stone-700"
              >
                <ArrowLeft className="h-4 w-4" />
                Go Back
              </button>
            </div>
          )
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(320px,380px)_1fr]">
            {/* Left column: Conversion Settings */}
            <div className="space-y-4">
              <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 space-y-4">
                <h2 className="text-sm font-semibold text-stone-100">Output Format</h2>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFormat('m4b')}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      format === 'm4b'
                        ? 'border-amber-500/70 bg-amber-500/10 text-stone-100'
                        : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <div className="text-sm font-semibold">M4B (AAC)</div>
                    <div className="mt-0.5 text-[11px] text-stone-400">Universal compatibility</div>
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setFormat('opus')}
                      className={`h-full w-full rounded-xl border p-3 pr-8 text-left transition-colors ${
                        format === 'opus'
                          ? 'border-amber-500/70 bg-amber-500/10 text-stone-100'
                          : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                      }`}
                    >
                      <div className="text-sm font-semibold">Opus (M4B)</div>
                      <div className="mt-0.5 text-[11px] text-stone-400">
                        Smallest size for speech
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowOpusInfo((v) => !v)}
                      aria-label="Opus device compatibility info"
                      aria-expanded={showOpusInfo}
                      aria-controls="convert-opus-compatibility-info"
                      title="Opus device compatibility"
                      className={`absolute top-2.5 right-2.5 inline-flex items-center justify-center rounded p-1 transition ${
                        showOpusInfo
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-stone-400 hover:bg-stone-800 hover:text-amber-300'
                      }`}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {showOpusInfo && (
                  <div
                    id="convert-opus-compatibility-info"
                    className="flex items-start gap-2 rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2.5 text-xs leading-relaxed text-stone-300"
                  >
                    <Info
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="font-medium text-stone-100">Opus (M4B) Device Compatibility</p>
                      <p>
                        <span className="font-medium text-emerald-300">Works well on:</span> this
                        app (Web &amp; Android / Android Auto), Chrome, Firefox, Edge, Safari 17+,
                        iOS 17+, VLC, and most modern audiobook players.
                      </p>
                      <p>
                        <span className="font-medium text-amber-300">Limited support on:</span>{' '}
                        Apple Books, older iOS/macOS (&lt; 17 / Sonoma), and legacy hardware or car
                        players. Choose{' '}
                        <span className="font-medium text-stone-100">M4B (AAC)</span> if you need
                        universal compatibility.
                      </p>
                    </div>
                  </div>
                )}

                {/* Auto-pick best settings per book */}
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <input
                    id="convert-auto-per-book"
                    name="autoPerBook"
                    type="checkbox"
                    checked={autoPerBook}
                    onChange={(e) => setAutoPerBook(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-emerald-700 bg-stone-900 accent-emerald-500"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-emerald-200">
                      {format === 'opus'
                        ? 'Auto-pick best Opus per book'
                        : 'Auto-pick best AAC per book'}
                    </div>
                    <div className="text-[11px] text-emerald-200/80">
                      {format === 'opus'
                        ? 'Automatically selects the recommended bitrate & mono setting for each book individually based on its source audio.'
                        : 'Automatically selects lossless copy or the recommended bitrate for each book individually based on its source audio.'}
                    </div>
                  </div>
                </label>

                {/* Bitrate presets */}
                {!autoPerBook && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-stone-300">Quality / Bitrate</div>
                    <div className="grid grid-cols-2 gap-2">
                      {(format === 'm4b' ? M4B_BITRATES : OPUS_BITRATES).map((preset) => {
                        const active = activeBitrate === preset.value;
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => {
                              if (format === 'm4b') {
                                setM4bBitrate(preset.value as M4bBitratePreset);
                              } else {
                                setOpusBitrate(preset.value as OpusBitratePreset);
                              }
                            }}
                            className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                              active
                                ? 'border-amber-500/70 bg-amber-500/10 text-stone-100'
                                : 'border-stone-800 bg-stone-950/50 text-stone-300 hover:border-stone-700'
                            }`}
                          >
                            <div className="text-xs font-semibold">{preset.label}</div>
                            <div className="text-[11px] text-stone-400">{preset.hint}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Mono toggle for Opus */}
                {format === 'opus' && !autoPerBook && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3">
                    <input
                      id="convert-opus-mono"
                      name="mono"
                      type="checkbox"
                      checked={mono}
                      onChange={(e) => setMono(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-stone-200">Downmix to Mono</div>
                      <div className="text-[11px] text-stone-400">
                        Recommended for spoken audiobooks; saves extra space at low bitrates.
                      </div>
                    </div>
                  </label>
                )}

                {m4bRecommendation && !autoPerBook && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                    <div className="font-medium">{m4bRecommendation.reason}</div>
                    {m4bBitrate !== m4bRecommendation.bitrate && (
                      <button
                        type="button"
                        onClick={() => setM4bBitrate(m4bRecommendation.bitrate)}
                        className="mt-1.5 text-[11px] font-semibold text-emerald-300 underline hover:text-emerald-200"
                      >
                        Apply recommended settings
                      </button>
                    )}
                  </div>
                )}

                {opusRecommendation && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                    <div className="font-medium">{opusRecommendation.reason}</div>
                    {(opusBitrate !== opusRecommendation.bitrate ||
                      mono !== opusRecommendation.mono) && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpusBitrate(opusRecommendation.bitrate);
                          setMono(opusRecommendation.mono);
                        }}
                        className="mt-1.5 text-[11px] font-semibold text-emerald-300 underline hover:text-emerald-200"
                      >
                        Apply recommended settings
                      </button>
                    )}
                  </div>
                )}

                {lowBitrateWarning && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div>
                      <div className="font-semibold">{lowBitrateWarning.title}</div>
                      <div className="mt-0.5 text-[11px] text-amber-200/80">
                        {lowBitrateWarning.detail}
                      </div>
                    </div>
                  </div>
                )}

                {/* Source version picker for single book with multiple versions */}
                {isSingleBookMode && singleBookVersions.length > 1 && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="convert-source-version"
                      className="block text-xs font-medium text-stone-300"
                    >
                      Source Version
                    </label>
                    <Select
                      id="convert-source-version"
                      value={sourceVersionId}
                      onChange={setSourceVersionId}
                      className="w-full"
                      triggerClassName="border-stone-800 py-2"
                      options={singleBookVersions.map((v) => ({
                        value: v.id,
                        label: `${v.label}${v.isPrimary ? ' (Primary)' : ''}`,
                      }))}
                    />
                  </div>
                )}

                {/* Original handling */}
                <div className="space-y-2 border-t border-stone-800/80 pt-3">
                  <div className="text-xs font-medium text-stone-300">Original Files</div>
                  <RadioGroup<ConvertOriginalHandling>
                    value={originalHandling}
                    onValueChange={setOriginalHandling}
                    ariaLabel="Original Files"
                    className="space-y-1.5"
                  >
                    <RadioButtonOption<ConvertOriginalHandling>
                      value="keep"
                      className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left transition ${
                        originalHandling === 'keep'
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-stone-800 bg-stone-950/50 hover:border-stone-700'
                      }`}
                    >
                      <RadioIndicator
                        checked={originalHandling === 'keep'}
                        tone="amber"
                        className="mt-0.5"
                      />
                      <div>
                        <div className="text-xs font-medium text-stone-200">
                          Keep originals as alternate version
                        </div>
                        <div className="text-[11px] text-stone-400">
                          Safest option; converted file becomes primary.
                        </div>
                      </div>
                    </RadioButtonOption>
                    <RadioButtonOption<ConvertOriginalHandling>
                      value="recycle"
                      className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left transition ${
                        originalHandling === 'recycle'
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-stone-800 bg-stone-950/50 hover:border-stone-700'
                      }`}
                    >
                      <RadioIndicator
                        checked={originalHandling === 'recycle'}
                        tone="amber"
                        className="mt-0.5"
                      />
                      <div>
                        <div className="text-xs font-medium text-stone-200">
                          Move originals to Recycle Bin
                        </div>
                        <div className="text-[11px] text-stone-400">
                          Frees library space once Recycle Bin is purged.
                        </div>
                      </div>
                    </RadioButtonOption>
                  </RadioGroup>
                </div>
              </section>

              {/* Aggregate Size Estimate */}
              {aggregateEstimate && (
                <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-stone-400">
                    <span>Estimated Output ({selectedBookIds.length} selected)</span>
                    {aggregateEstimate.losslessCount > 0 && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        {aggregateEstimate.losslessCount} stream copy
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-sm font-semibold text-stone-100">
                      {formatBytes(aggregateEstimate.totalOriginalBytes)} →{' '}
                      {formatBytes(aggregateEstimate.totalEstimatedBytes)}
                    </div>
                    <div
                      className={`text-xs font-semibold ${
                        aggregateEstimate.diffBytes >= 0 ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {aggregateEstimate.diffBytes >= 0
                        ? `-${aggregateEstimate.diffPercent}% (${formatBytes(aggregateEstimate.diffBytes)} saved)`
                        : `+${aggregateEstimate.diffPercent}%`}
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Right column: Books Queue */}
            <section className="rounded-2xl border border-stone-800 bg-stone-900/70 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 px-4 py-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-stone-100">
                    Books ({selectedBookIds.length}/{targetBooks.length})
                  </h2>
                  {loadingSourceInfo && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {alreadyMatchingCount > 0 && targetBooks.length > 1 && (
                    <button
                      type="button"
                      onClick={deselectAlreadyMatching}
                      className="rounded-lg border border-stone-700 bg-stone-950/60 px-2.5 py-1 text-xs font-medium text-stone-300 transition-colors hover:border-stone-600 hover:text-stone-100"
                    >
                      Skip already {format === 'm4b' ? 'M4B' : 'Opus'} ({alreadyMatchingCount})
                    </button>
                  )}
                  {targetBooks.length > 1 && (
                    <button
                      type="button"
                      onClick={allSelected ? deselectAll : selectAll}
                      className="rounded-lg border border-stone-700 bg-stone-950/60 px-2.5 py-1 text-xs font-medium text-stone-300 transition-colors hover:border-stone-600 hover:text-stone-100"
                    >
                      {allSelected ? 'Deselect All' : 'Select All'}
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-stone-800/70">
                {targetBooks.map((book) => {
                  const checked = selectedIds.has(book.id);
                  const info = sourceInfoByBook[book.id];
                  const enc = resolveBookEncoding(book.id);
                  const est = estimateOutputSize(info, format, enc.bitrate, enc.mono);
                  const alreadyTarget = isAlreadySingleFileTarget(info, format);
                  const bitrateLabel = info ? formatSourceBitrate(info) : null;
                  const channelLabel = info
                    ? formatChannelLabel(info.channels, info.channelLayout)
                    : null;
                  const sampleRateLabel = info ? formatSampleRate(info.sampleRate) : null;
                  const seq =
                    parsedScope.mode === 'series'
                      ? book.seriesList?.find((s) => s.id === parsedScope.seriesId)?.sequence
                      : null;
                  const isPreviewTarget =
                    previewTargetBookId === book.id &&
                    (previewLoadingBookId === book.id ||
                      preview?.bookId === book.id ||
                      Boolean(previewError));

                  return (
                    <div key={book.id} data-book-row={book.id}>
                      {isPreviewTarget && (
                        <div
                          data-testid={`ab-preview-${book.id}`}
                          className="border-b border-amber-500/20 bg-amber-500/5 px-4 py-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-200">
                              <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                              <span>30s A/B Preview</span>
                            </div>
                            <button
                              type="button"
                              onClick={clearPreview}
                              aria-label="Close audio preview"
                              title="Close preview"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-100"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {previewLoadingBookId === book.id ? (
                            <div className="flex items-center gap-2 text-xs text-stone-300">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                              <span>Generating 30-second preview…</span>
                            </div>
                          ) : previewError ? (
                            <div className="text-xs text-red-300">{previewError}</div>
                          ) : preview && preview.bookId === book.id ? (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handlePlayPreview('original')}
                                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                                  playingMode === 'original'
                                    ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                                    : 'border-stone-700 bg-stone-950/60 text-stone-200 hover:bg-stone-800'
                                }`}
                              >
                                {playingMode === 'original' ? (
                                  <Square className="h-3.5 w-3.5" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                Original
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePlayPreview('converted')}
                                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                                  playingMode === 'converted'
                                    ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                                    : 'border-stone-700 bg-stone-950/60 text-stone-200 hover:bg-stone-800'
                                }`}
                              >
                                {playingMode === 'converted' ? (
                                  <Square className="h-3.5 w-3.5" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                Converted
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )}
                      <div
                        className={`flex items-start gap-3 px-4 py-3 transition-colors ${
                          checked ? 'bg-transparent' : 'bg-stone-950/40 opacity-60'
                        }`}
                      >
                        {targetBooks.length > 1 && (
                          <button
                            type="button"
                            onClick={() => toggleBook(book.id)}
                            aria-label={checked ? `Exclude ${book.title}` : `Include ${book.title}`}
                            className={`mt-1 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition-colors ${
                              checked
                                ? 'border-amber-500 bg-amber-500 text-stone-950'
                                : 'border-stone-700 bg-stone-900 text-transparent hover:border-stone-500'
                            }`}
                          >
                            <Check className="h-3 w-3 stroke-[3]" />
                          </button>
                        )}

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-baseline gap-2">
                            {seq && (
                              <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                #{seq}
                              </span>
                            )}
                            <Link
                              to={`/books/${encodeURIComponent(book.id)}`}
                              className={`text-sm font-medium leading-snug break-words hover:underline ${
                                checked
                                  ? 'text-stone-100 hover:text-amber-300'
                                  : 'text-stone-400 line-through hover:text-stone-200'
                              }`}
                            >
                              {book.title}
                            </Link>
                          </div>

                          {book.authors && book.authors.length > 0 && (
                            <div className="truncate text-xs text-stone-400">
                              {book.authors.map((a) => a.name).join(', ')}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {!checked ? (
                              <span className="rounded-full border border-stone-700 bg-stone-800/90 px-2 py-0.5 text-[10px] font-semibold text-stone-300">
                                Skipped
                              </span>
                            ) : (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                                {est?.isLosslessCopy ? 'Will remux' : 'Will convert'}
                              </span>
                            )}
                            {alreadyTarget && (
                              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                                Already single-file {format === 'm4b' ? 'M4B' : 'Opus'}
                              </span>
                            )}
                            {checked && enc.isAutoRecommended && (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                                Auto: {enc.bitrate === 'auto' ? 'Lossless' : enc.bitrate}
                                {enc.mono ? ' Mono' : ''}
                              </span>
                            )}
                          </div>

                          {info && (
                            <div className="space-y-1 pt-0.5 text-[11px]">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-stone-400">
                                <span className="font-semibold text-stone-500">Current:</span>
                                <span>
                                  {info.fileCount} {info.fileCount === 1 ? 'file' : 'files'}
                                </span>
                                {info.extensions.length > 0 && (
                                  <span className="uppercase">
                                    {info.extensions.map((e) => e.replace(/^\./, '')).join(', ')}
                                  </span>
                                )}
                                {info.codecs.length > 0 && (
                                  <span className="uppercase">{info.codecs.join(', ')}</span>
                                )}
                                {bitrateLabel && <span>{bitrateLabel}</span>}
                                {channelLabel && <span>{channelLabel}</span>}
                                {sampleRateLabel && <span>{sampleRateLabel}</span>}
                                {info.totalDurationSec > 0 && (
                                  <span>{formatDuration(info.totalDurationSec)}</span>
                                )}
                                {info.totalBytes > 0 && (
                                  <span className="text-stone-300">
                                    {formatBytes(info.totalBytes)}
                                  </span>
                                )}
                              </div>

                              {checked && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-stone-300">
                                  <span className="font-semibold text-amber-400/90">Proposed:</span>
                                  <span>1 file</span>
                                  <span>M4B</span>
                                  <span>{format === 'm4b' ? 'AAC' : 'OPUS'}</span>
                                  {est?.isLosslessCopy ? (
                                    <span className="text-emerald-400">
                                      Lossless copy
                                      {est ? ` · ~${formatBytes(est.estimatedBytes)}` : ''}
                                    </span>
                                  ) : (
                                    <>
                                      <span>
                                        {enc.bitrate === 'auto'
                                          ? format === 'm4b'
                                            ? '64 kbps'
                                            : '48 kbps'
                                          : enc.bitrate.replace(/k$/i, ' kbps')}
                                      </span>
                                      {format === 'opus' && enc.mono && <span>Mono</span>}
                                      {est && (
                                        <span>
                                          ~{formatBytes(est.estimatedBytes)}{' '}
                                          <span
                                            className={
                                              est.diffBytes >= 0
                                                ? 'text-emerald-400'
                                                : 'text-amber-400'
                                            }
                                          >
                                            (
                                            {est.diffBytes >= 0
                                              ? `-${est.diffPercent}%`
                                              : `+${est.diffPercent}%`}
                                            )
                                          </span>
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleGeneratePreview(book)}
                          disabled={previewLoadingBookId !== null}
                          aria-label={`Preview audio for ${book.title}`}
                          aria-pressed={isPreviewTarget}
                          className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                            isPreviewTarget
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                              : 'border-stone-700 bg-stone-950/60 text-stone-300 hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100'
                          }`}
                          title={
                            preview?.bookId === book.id
                              ? 'Hide 30-second A/B audio preview'
                              : 'Generate a 30-second A/B audio preview for this book'
                          }
                        >
                          {previewLoadingBookId === book.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                          <span className="hidden sm:inline">Preview</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
