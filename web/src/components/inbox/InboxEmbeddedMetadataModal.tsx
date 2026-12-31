import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Disc3,
  FileCode2,
  Headphones,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Tag,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { inboxApi } from '../../lib/api/inbox';
import { ApiError } from '../../lib/api/client';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import type { InboxFileMetadataResponse, InboxStagedItem } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { SegmentedTabs, type SegmentedTabItem } from '../ui/SegmentedTabs';
import { Select } from '../ui/Select';

export type EmbeddedMetadataFieldKey =
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'narrators'
  | 'series'
  | 'published'
  | 'publisher'
  | 'language'
  | 'asin'
  | 'isbn'
  | 'genres'
  | 'tags'
  | 'flags'
  | 'description';

export interface EmbeddedMetadataSource {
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
}

type FileMetadataTab = 'audiobook' | 'ebook';

interface InboxEmbeddedMetadataModalProps {
  item: InboxStagedItem;
  locked?: boolean;
  onResetToEmbedded?: (item: InboxStagedItem) => void;
  onRevertFields?: (
    item: InboxStagedItem,
    fields: EmbeddedMetadataFieldKey[],
    source?: EmbeddedMetadataSource
  ) => void;
  onClose: () => void;
}

interface ComparisonRow {
  key: EmbeddedMetadataFieldKey;
  label: string;
  embedded: string;
  staged: string;
  differs: boolean;
  multiline?: boolean;
}

function formatFlags(flags: {
  explicit?: boolean;
  abridged?: boolean;
  dramatized?: boolean;
}): string {
  const parts: string[] = [];
  if (flags.explicit) parts.push('Explicit');
  if (flags.abridged) parts.push('Abridged');
  if (flags.dramatized) parts.push('Dramatized');
  return parts.join(', ');
}

function formatSeries(series: string | null | undefined, index: string | null | undefined): string {
  const s = (series ?? '').trim();
  if (!s) return '';
  const idx = (index ?? '').trim();
  return idx ? `${s} #${idx}` : s;
}

function normalizeCompare(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getFileExtBadge(filename: string): string | null {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return null;
  return filename.slice(idx + 1).toUpperCase();
}

function buildEbookMetadataSource(fileMeta: InboxFileMetadataResponse): EmbeddedMetadataSource {
  const parsed = fileMeta.parsed;
  const authors =
    parsed.authors && parsed.authors.length > 0
      ? parsed.authors
      : parsed.artist
        ? parsed.artist
            .split(/,\s*/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
  return {
    title: parsed.title ?? '',
    subtitle: parsed.subtitle ?? null,
    authors,
    narrators: [],
    series: parsed.series ?? null,
    seriesIndex: parsed.seriesIndex ?? null,
    publishedYear: parsed.publishedYear ?? null,
    publishedDate: parsed.publishedDate ?? null,
    publisher: parsed.publisher ?? null,
    description: parsed.description ?? null,
    genres: parsed.genres ?? [],
    tags: parsed.tags ?? [],
    language: parsed.language ?? null,
    asin: parsed.asin ?? null,
    isbn: parsed.isbn ?? null,
    explicit: false,
    abridged: false,
    dramatized: false,
  };
}

export function InboxEmbeddedMetadataModal({
  item,
  locked = false,
  onResetToEmbedded,
  onRevertFields,
  onClose,
}: InboxEmbeddedMetadataModalProps) {
  const tracks = item.tracks;
  const hasAudio = tracks.length > 0;
  const hasEbook = Boolean(item.ebook);
  const isCombo = hasAudio && hasEbook;
  const defaultTrackPath =
    tracks[0]?.sourceRelativePath ?? item.ebook?.sourceRelativePath ?? item.sourceRelativePath;

  const [activeTab, setActiveTab] = useState<FileMetadataTab>('audiobook');
  const [selectedTrackPath, setSelectedTrackPath] = useState<string>(defaultTrackPath);
  const [fileMeta, setFileMeta] = useState<InboxFileMetadataResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawTagsExpanded, setRawTagsExpanded] = useState(false);
  const [chaptersExpanded, setChaptersExpanded] = useState(false);
  const [tagFilter, setTagFilter] = useState('');
  const [uncheckedByTab, setUncheckedByTab] = useState<
    Record<FileMetadataTab, Set<EmbeddedMetadataFieldKey>>
  >(() => ({
    audiobook: new Set(),
    ebook: new Set(),
  }));
  const fileMetaCacheRef = useRef<Map<string, InboxFileMetadataResponse>>(new Map());

  useEffect(() => {
    setActiveTab('audiobook');
    setSelectedTrackPath(
      tracks[0]?.sourceRelativePath ?? item.ebook?.sourceRelativePath ?? item.sourceRelativePath
    );
    setUncheckedByTab({ audiobook: new Set(), ebook: new Set() });
    setRawTagsExpanded(false);
    setChaptersExpanded(false);
    setTagFilter('');
    fileMetaCacheRef.current.clear();
  }, [item.id, item.ebook?.sourceRelativePath, item.sourceRelativePath, tracks]);

  const isEbookTab = isCombo && activeTab === 'ebook';
  const currentTabKey: FileMetadataTab = isEbookTab ? 'ebook' : 'audiobook';
  const activeFilePath = isEbookTab ? (item.ebook?.sourceRelativePath ?? '') : selectedTrackPath;

  useEffect(() => {
    if (!activeFilePath) return;
    const cached = fileMetaCacheRef.current.get(activeFilePath);
    if (cached) {
      setFileMeta(cached);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setFileMeta(null);
    inboxApi
      .getInboxFileMetadata(activeFilePath, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          fileMetaCacheRef.current.set(activeFilePath, res);
          setFileMeta(res);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setFileMeta(null);
        setError(err instanceof ApiError ? err.message : 'Failed to inspect embedded file tags');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [activeFilePath]);

  const handleTabChange = (nextTab: FileMetadataTab) => {
    setActiveTab(nextTab);
    setRawTagsExpanded(false);
    setChaptersExpanded(false);
    setTagFilter('');
  };

  const comboTabs = useMemo<SegmentedTabItem<FileMetadataTab>[]>(() => {
    if (!isCombo) return [];
    const ebookExt = item.ebook ? getFileExtBadge(item.ebook.filename) : null;
    return [
      {
        id: 'audiobook',
        label: 'Audiobook',
        icon: <Headphones className="h-3.5 w-3.5 shrink-0" />,
        badge:
          tracks.length > 1 ? (
            <span className="rounded bg-stone-700/80 px-1.5 py-0.5 text-[10px] font-mono text-stone-300 tabular-nums">
              {tracks.length}
            </span>
          ) : undefined,
      },
      {
        id: 'ebook',
        label: 'Ebook',
        icon: <BookOpen className="h-3.5 w-3.5 shrink-0" />,
        badge: ebookExt ? (
          <span className="rounded bg-stone-700/80 px-1.5 py-0.5 text-[10px] font-mono text-stone-300">
            {ebookExt}
          </span>
        ) : undefined,
      },
    ];
  }, [isCombo, item.ebook, tracks.length]);

  const embedded = item.embeddedMetadata ?? null;
  const ebookMetadataSource = useMemo<EmbeddedMetadataSource | null>(() => {
    if (!isEbookTab || !fileMeta) return null;
    return buildEbookMetadataSource(fileMeta);
  }, [isEbookTab, fileMeta]);

  const activeComparisonSource: EmbeddedMetadataSource | null = isEbookTab
    ? ebookMetadataSource
    : embedded;
  const uncheckedFields = uncheckedByTab[currentTabKey];

  const comparisonRows = useMemo<ComparisonRow[]>(() => {
    if (!activeComparisonSource) return [];
    const rawRows: Array<{
      key: EmbeddedMetadataFieldKey;
      label: string;
      embedded: string;
      staged: string;
      multiline?: boolean;
      audioOnly?: boolean;
    }> = [
      {
        key: 'title',
        label: 'Title',
        embedded: activeComparisonSource.title || '',
        staged: item.title || '',
      },
      {
        key: 'subtitle',
        label: 'Subtitle',
        embedded: activeComparisonSource.subtitle ?? '',
        staged: item.subtitle ?? '',
      },
      {
        key: 'authors',
        label: 'Authors',
        embedded: activeComparisonSource.authors.join(', '),
        staged: item.authors.join(', '),
      },
      {
        key: 'narrators',
        label: 'Narrators',
        embedded: activeComparisonSource.narrators.join(', '),
        staged: item.narrators.join(', '),
        audioOnly: true,
      },
      {
        key: 'series',
        label: 'Series',
        embedded: formatSeries(activeComparisonSource.series, activeComparisonSource.seriesIndex),
        staged: formatSeries(item.series, item.seriesIndex),
      },
      {
        key: 'published',
        label: 'Year',
        embedded: activeComparisonSource.publishedYear
          ? String(activeComparisonSource.publishedYear)
          : '',
        staged: item.publishedYear ? String(item.publishedYear) : '',
      },
      {
        key: 'publisher',
        label: 'Publisher',
        embedded: activeComparisonSource.publisher ?? '',
        staged: item.publisher ?? '',
      },
      {
        key: 'language',
        label: 'Language',
        embedded: activeComparisonSource.language ?? '',
        staged: item.language ?? '',
      },
      {
        key: 'asin',
        label: 'ASIN',
        embedded: activeComparisonSource.asin ?? '',
        staged: item.asin ?? '',
      },
      {
        key: 'isbn',
        label: 'ISBN',
        embedded: activeComparisonSource.isbn ?? '',
        staged: item.isbn ?? '',
      },
      {
        key: 'genres',
        label: 'Genres',
        embedded: activeComparisonSource.genres.join(', '),
        staged: item.genres.join(', '),
      },
      {
        key: 'tags',
        label: 'Tags',
        embedded: activeComparisonSource.tags.join(', '),
        staged: item.tags.join(', '),
        audioOnly: true,
      },
      {
        key: 'flags',
        label: 'Flags',
        embedded: formatFlags(activeComparisonSource),
        staged: formatFlags(item),
        audioOnly: true,
      },
      {
        key: 'description',
        label: 'Description',
        embedded: activeComparisonSource.description ?? '',
        staged: item.description ?? '',
        multiline: true,
      },
    ];

    return rawRows
      .filter((row) => !(isEbookTab && row.audioOnly))
      .filter((row) => row.embedded.trim() !== '' || row.staged.trim() !== '')
      .map((row) => ({
        ...row,
        differs: normalizeCompare(row.embedded) !== normalizeCompare(row.staged),
      }));
  }, [activeComparisonSource, isEbookTab, item]);

  const differingRows = useMemo(
    () => comparisonRows.filter((row) => row.differs),
    [comparisonRows]
  );
  const diffCount = differingRows.length;
  const canToggleFields = Boolean(
    activeComparisonSource && onRevertFields && diffCount > 0 && !locked
  );
  const activeUncheckedFields = useMemo(
    () => differingRows.map((row) => row.key).filter((key) => uncheckedFields.has(key)),
    [differingRows, uncheckedFields]
  );

  const toggleField = (key: EmbeddedMetadataFieldKey) => {
    setUncheckedByTab((prev) => {
      const nextSet = new Set(prev[currentTabKey]);
      if (nextSet.has(key)) nextSet.delete(key);
      else nextSet.add(key);
      return { ...prev, [currentTabKey]: nextSet };
    });
  };

  const filteredRawTags = useMemo(() => {
    if (!fileMeta) return [];
    const entries = Object.entries(fileMeta.rawTags);
    const q = tagFilter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q));
  }, [fileMeta, tagFilter]);

  return (
    <Modal
      onClose={onClose}
      ariaLabelledBy="inbox-embedded-metadata-title"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      {/* Header */}
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 shrink-0 text-amber-400" />
            <h2
              id="inbox-embedded-metadata-title"
              className="truncate text-sm font-semibold text-stone-100 sm:text-base"
            >
              Embedded File Metadata
            </h2>
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-stone-400">
            {item.sourceRelativePath}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close embedded metadata modal"
          className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Combo File Type Tabs */}
      {isCombo && (
        <div className="shrink-0 border-b border-stone-800 px-4 py-2.5 sm:px-5">
          <SegmentedTabs
            ariaLabel="Inspect combo import files"
            tabs={comboTabs}
            activeTab={activeTab}
            onChange={handleTabChange}
            listClassName="grid-cols-2"
          />
        </div>
      )}

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 sm:px-5">
        {/* Section 1: Embedded vs Staged Comparison */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Tag className="h-3.5 w-3.5 text-amber-400" />
              <h3 className="text-xs font-semibold tracking-wide text-stone-200 uppercase">
                {isEbookTab ? 'Ebook Tags vs. Staged Values' : 'File Tags vs. Staged Values'}
              </h3>
              {activeComparisonSource && diffCount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                  {diffCount} {diffCount === 1 ? 'difference' : 'differences'}
                </span>
              )}
              {!isEbookTab && embedded?.hasSidecar && (
                <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/30">
                  Includes metadata.json
                </span>
              )}
            </div>
            {canToggleFields && (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-stone-400">
                  {isEbookTab ? 'Uncheck to use ebook tag' : 'Uncheck to keep file tag'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setUncheckedByTab((prev) => ({
                      ...prev,
                      [currentTabKey]:
                        activeUncheckedFields.length === diffCount
                          ? new Set()
                          : new Set(differingRows.map((row) => row.key)),
                    }));
                  }}
                  className="text-amber-300 hover:text-amber-200 underline-offset-2 hover:underline"
                >
                  {activeUncheckedFields.length === diffCount ? 'Check all' : 'Uncheck all'}
                </button>
              </div>
            )}
          </div>

          {isEbookTab && loading ? (
            <div className="flex items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Reading ebook metadata…</span>
            </div>
          ) : isEbookTab && error ? (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !activeComparisonSource ? (
            <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 text-xs text-stone-400">
              No pre-match snapshot is cached for this item yet. Re-scan the inbox to enable
              side-by-side comparison and one-click revert. Live raw file tags are shown below.
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
              <div className="grid grid-cols-[minmax(96px,125px)_1fr_1fr] border-b border-stone-800 bg-stone-900/70 px-3 py-1.5 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
                <span>Field</span>
                <span>{isEbookTab ? 'Ebook File' : 'Embedded / Local'}</span>
                <span>Current Staged</span>
              </div>
              <div className="divide-y divide-stone-800/70">
                {comparisonRows.map((row) => {
                  const isReverting = row.differs && uncheckedFields.has(row.key);
                  const showCheckbox = canToggleFields && row.differs;
                  return (
                    <div
                      key={row.key}
                      className={`grid grid-cols-[minmax(96px,125px)_1fr_1fr] gap-2 px-3 py-1.5 text-xs ${
                        isReverting
                          ? 'bg-emerald-500/[0.06]'
                          : row.differs
                            ? 'bg-amber-500/[0.06]'
                            : ''
                      }`}
                    >
                      {showCheckbox ? (
                        <label className="flex cursor-pointer items-start gap-2 font-medium text-stone-300 select-none">
                          <input
                            type="checkbox"
                            name={`inbox-embedded-field-${row.key}`}
                            checked={!isReverting}
                            onChange={() => toggleField(row.key)}
                            aria-label={`Use staged ${row.label}`}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-amber-500"
                          />
                          <span>{row.label}</span>
                        </label>
                      ) : (
                        <span className="font-medium text-stone-400">{row.label}</span>
                      )}
                      <span
                        className={`min-w-0 break-words ${
                          row.multiline ? 'line-clamp-4 whitespace-pre-wrap' : ''
                        } ${
                          isReverting
                            ? row.embedded
                              ? 'font-medium text-emerald-300'
                              : 'text-emerald-300/80 italic'
                            : row.embedded
                              ? 'text-stone-200'
                              : 'text-stone-600 italic'
                        }`}
                      >
                        {row.embedded || '—'}
                      </span>
                      <span
                        className={`min-w-0 break-words ${
                          row.multiline ? 'line-clamp-4 whitespace-pre-wrap' : ''
                        } ${
                          isReverting
                            ? 'text-stone-500 line-through'
                            : row.differs
                              ? 'font-medium text-amber-200'
                              : row.staged
                                ? 'text-stone-300'
                                : 'text-stone-600 italic'
                        }`}
                      >
                        {row.staged || '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Section 2: On-Demand File Info, Raw Tags & Chapters */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {isEbookTab || (!hasAudio && hasEbook) ? (
                <BookOpen className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Disc3 className="h-3.5 w-3.5 text-amber-400" />
              )}
              <h3 className="text-xs font-semibold tracking-wide text-stone-200 uppercase">
                Raw File Inspection
              </h3>
            </div>
            {!isEbookTab && tracks.length > 1 && (
              <div className="w-full sm:w-72">
                <Select
                  id="inbox-embedded-track-select"
                  ariaLabel="Select track to inspect"
                  size="xs"
                  value={selectedTrackPath}
                  onChange={setSelectedTrackPath}
                  triggerClassName="font-mono text-stone-300"
                  options={tracks.map((t, idx) => ({
                    value: t.sourceRelativePath,
                    label: `${idx + 1}. ${t.filename}`,
                  }))}
                />
              </div>
            )}
            {(isEbookTab || (!hasAudio && hasEbook)) && item.ebook && (
              <span
                className="max-w-full truncate rounded-lg border border-stone-800 bg-stone-950/80 px-2 py-0.5 font-mono text-[11px] text-stone-300 sm:max-w-xs"
                title={item.ebook.filename}
              >
                {item.ebook.filename}
              </span>
            )}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Probing embedded file tags…</span>
            </div>
          ) : error && !isEbookTab ? (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : fileMeta ? (
            <div className="space-y-2.5">
              {/* Technical audio summary */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-300">
                {fileMeta.codec && (
                  <span className="rounded bg-stone-800 px-1.5 py-0.5 font-mono uppercase">
                    {fileMeta.codec}
                  </span>
                )}
                {fileMeta.bitrate != null && fileMeta.bitrate > 0 && (
                  <span className="rounded bg-stone-800 px-1.5 py-0.5 tabular-nums">
                    {Math.round(fileMeta.bitrate / 1000)} kbps
                  </span>
                )}
                {fileMeta.sampleRate != null && fileMeta.sampleRate > 0 && (
                  <span className="rounded bg-stone-800 px-1.5 py-0.5 tabular-nums">
                    {(fileMeta.sampleRate / 1000).toFixed(1)} kHz
                  </span>
                )}
                {fileMeta.channels != null && (
                  <span className="rounded bg-stone-800 px-1.5 py-0.5">
                    {fileMeta.channelLayout || `${fileMeta.channels} ch`}
                  </span>
                )}
                {fileMeta.durationSec > 0 && (
                  <span className="rounded bg-stone-800 px-1.5 py-0.5 tabular-nums">
                    {formatDuration(fileMeta.durationSec)}
                  </span>
                )}
                <span className="rounded bg-stone-800 px-1.5 py-0.5 tabular-nums">
                  {formatBytes(fileMeta.sizeBytes)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                    fileMeta.hasEmbeddedCover
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-stone-800 text-stone-500'
                  }`}
                >
                  <ImageIcon className="h-3 w-3" />
                  {fileMeta.hasEmbeddedCover ? 'Embedded cover' : 'No embedded cover'}
                </span>
              </div>

              {/* Raw Tags */}
              <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
                <button
                  type="button"
                  onClick={() => setRawTagsExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-stone-200 hover:bg-stone-900/60"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {rawTagsExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                    )}
                    Raw Tags ({Object.keys(fileMeta.rawTags).length})
                  </span>
                </button>
                {rawTagsExpanded && (
                  <div className="border-t border-stone-800">
                    {Object.keys(fileMeta.rawTags).length > 8 && (
                      <div className="border-b border-stone-800/80 px-3 py-1.5">
                        <ClearableInput
                          id="inbox-embedded-raw-tags-filter"
                          name="rawTagsFilter"
                          aria-label="Filter raw tags"
                          value={tagFilter}
                          onChange={(e) => setTagFilter(e.target.value)}
                          onClear={() => setTagFilter('')}
                          placeholder="Filter raw tags…"
                          className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    )}
                    {filteredRawTags.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-stone-500">
                        {Object.keys(fileMeta.rawTags).length === 0
                          ? 'No raw tags found in this file.'
                          : 'No tags match your filter.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-stone-800/60">
                        {filteredRawTags.map(([key, value]) => (
                          <div
                            key={key}
                            className="grid grid-cols-[minmax(100px,170px)_1fr] gap-2 px-3 py-1.5 text-[11px]"
                          >
                            <span className="truncate font-mono text-stone-400" title={key}>
                              {key}
                            </span>
                            <span className="min-w-0 break-words whitespace-pre-wrap font-mono text-stone-200">
                              {value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Chapters */}
              {fileMeta.chapters.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
                  <button
                    type="button"
                    onClick={() => setChaptersExpanded((v) => !v)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-stone-200 hover:bg-stone-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {chaptersExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                      )}
                      Chapters ({fileMeta.chapters.length})
                    </span>
                  </button>
                  {chaptersExpanded && (
                    <div className="divide-y divide-stone-800/60 border-t border-stone-800">
                      {fileMeta.chapters.map((ch) => (
                        <div
                          key={ch.index}
                          className="flex items-center justify-between gap-3 px-3 py-1.5 text-[11px]"
                        >
                          <span className="min-w-0 truncate text-stone-200">
                            <span className="mr-1.5 font-mono text-stone-500">{ch.index + 1}.</span>
                            {ch.title}
                          </span>
                          <span className="shrink-0 font-mono text-stone-400 tabular-nums">
                            {formatClock(ch.startSec)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-stone-800 px-4 py-3 sm:px-5">
        <div>
          {!isEbookTab && embedded && onResetToEmbedded && (
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                onResetToEmbedded(item);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset to file tags
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onRevertFields && activeUncheckedFields.length > 0 && activeComparisonSource && (
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                if (isEbookTab) {
                  onRevertFields(item, activeUncheckedFields, activeComparisonSource);
                } else {
                  onRevertFields(item, activeUncheckedFields);
                }
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {isEbookTab
                ? `Apply (${activeUncheckedFields.length} from ebook)`
                : `Apply (${activeUncheckedFields.length} ${
                    activeUncheckedFields.length === 1 ? 'revert' : 'reverts'
                  })`}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
