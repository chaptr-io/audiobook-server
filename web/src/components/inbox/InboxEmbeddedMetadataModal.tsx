import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Disc3,
  FileCode2,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Tag,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { inboxApi } from '../../lib/api/inbox';
import { ApiError } from '../../lib/api/client';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import type { InboxFileMetadataResponse, InboxStagedItem } from '../../types/api';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface InboxEmbeddedMetadataModalProps {
  item: InboxStagedItem;
  locked?: boolean;
  onResetToEmbedded?: (item: InboxStagedItem) => void;
  onClose: () => void;
}

interface ComparisonRow {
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

export function InboxEmbeddedMetadataModal({
  item,
  locked = false,
  onResetToEmbedded,
  onClose,
}: InboxEmbeddedMetadataModalProps) {
  const tracks = item.tracks;
  const defaultTrackPath =
    tracks[0]?.sourceRelativePath ?? item.ebook?.sourceRelativePath ?? item.sourceRelativePath;
  const [selectedTrackPath, setSelectedTrackPath] = useState<string>(defaultTrackPath);
  const [fileMeta, setFileMeta] = useState<InboxFileMetadataResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rawTagsExpanded, setRawTagsExpanded] = useState(true);
  const [chaptersExpanded, setChaptersExpanded] = useState(false);
  const [tagFilter, setTagFilter] = useState('');

  useEffect(() => {
    setSelectedTrackPath(
      tracks[0]?.sourceRelativePath ?? item.ebook?.sourceRelativePath ?? item.sourceRelativePath
    );
  }, [item.id, item.ebook?.sourceRelativePath, item.sourceRelativePath, tracks]);

  useEffect(() => {
    if (!selectedTrackPath) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    inboxApi
      .getInboxFileMetadata(selectedTrackPath, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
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
  }, [selectedTrackPath]);

  const embedded = item.embeddedMetadata ?? null;

  const comparisonRows = useMemo<ComparisonRow[]>(() => {
    if (!embedded) return [];
    const rawRows: Array<{
      label: string;
      embedded: string;
      staged: string;
      multiline?: boolean;
    }> = [
      { label: 'Title', embedded: embedded.title || '', staged: item.title || '' },
      { label: 'Subtitle', embedded: embedded.subtitle ?? '', staged: item.subtitle ?? '' },
      {
        label: 'Authors',
        embedded: embedded.authors.join(', '),
        staged: item.authors.join(', '),
      },
      {
        label: 'Narrators',
        embedded: embedded.narrators.join(', '),
        staged: item.narrators.join(', '),
      },
      {
        label: 'Series',
        embedded: formatSeries(embedded.series, embedded.seriesIndex),
        staged: formatSeries(item.series, item.seriesIndex),
      },
      {
        label: 'Year',
        embedded: embedded.publishedYear ? String(embedded.publishedYear) : '',
        staged: item.publishedYear ? String(item.publishedYear) : '',
      },
      { label: 'Publisher', embedded: embedded.publisher ?? '', staged: item.publisher ?? '' },
      { label: 'Language', embedded: embedded.language ?? '', staged: item.language ?? '' },
      { label: 'ASIN', embedded: embedded.asin ?? '', staged: item.asin ?? '' },
      { label: 'ISBN', embedded: embedded.isbn ?? '', staged: item.isbn ?? '' },
      {
        label: 'Genres',
        embedded: embedded.genres.join(', '),
        staged: item.genres.join(', '),
      },
      {
        label: 'Tags',
        embedded: embedded.tags.join(', '),
        staged: item.tags.join(', '),
      },
      {
        label: 'Flags',
        embedded: formatFlags(embedded),
        staged: formatFlags(item),
      },
      {
        label: 'Description',
        embedded: embedded.description ?? '',
        staged: item.description ?? '',
        multiline: true,
      },
    ];

    return rawRows
      .filter((row) => row.embedded.trim() !== '' || row.staged.trim() !== '')
      .map((row) => ({
        ...row,
        differs: normalizeCompare(row.embedded) !== normalizeCompare(row.staged),
      }));
  }, [embedded, item]);

  const diffCount = useMemo(
    () => comparisonRows.filter((row) => row.differs).length,
    [comparisonRows]
  );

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
      panelClassName="flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-700 bg-stone-900 shadow-2xl"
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

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 sm:px-5">
        {/* Section 1: Embedded vs Staged Comparison */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Tag className="h-3.5 w-3.5 text-amber-400" />
              <h3 className="text-xs font-semibold tracking-wide text-stone-200 uppercase">
                File Tags vs. Staged Values
              </h3>
              {embedded && diffCount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                  {diffCount} {diffCount === 1 ? 'difference' : 'differences'}
                </span>
              )}
              {embedded?.hasSidecar && (
                <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/30">
                  Includes metadata.json
                </span>
              )}
            </div>
          </div>

          {!embedded ? (
            <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 text-xs text-stone-400">
              No pre-match snapshot is cached for this item yet. Re-scan the inbox to enable
              side-by-side comparison and one-click revert. Live raw file tags are shown below.
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
              <div className="grid grid-cols-[minmax(80px,110px)_1fr_1fr] border-b border-stone-800 bg-stone-900/70 px-3 py-1.5 text-[10px] font-semibold tracking-wide text-stone-400 uppercase">
                <span>Field</span>
                <span>Embedded / Local</span>
                <span>Current Staged</span>
              </div>
              <div className="divide-y divide-stone-800/70">
                {comparisonRows.map((row) => (
                  <div
                    key={row.label}
                    className={`grid grid-cols-[minmax(80px,110px)_1fr_1fr] gap-2 px-3 py-1.5 text-xs ${
                      row.differs ? 'bg-amber-500/[0.06]' : ''
                    }`}
                  >
                    <span className="font-medium text-stone-400">{row.label}</span>
                    <span
                      className={`min-w-0 break-words ${
                        row.multiline ? 'line-clamp-4 whitespace-pre-wrap' : ''
                      } ${row.embedded ? 'text-stone-200' : 'text-stone-600 italic'}`}
                    >
                      {row.embedded || '—'}
                    </span>
                    <span
                      className={`min-w-0 break-words ${
                        row.multiline ? 'line-clamp-4 whitespace-pre-wrap' : ''
                      } ${
                        row.differs
                          ? 'font-medium text-amber-200'
                          : row.staged
                            ? 'text-stone-300'
                            : 'text-stone-600 italic'
                      }`}
                    >
                      {row.staged || '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Section 2: On-Demand Audio Info, Raw Tags & Chapters */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Disc3 className="h-3.5 w-3.5 text-amber-400" />
              <h3 className="text-xs font-semibold tracking-wide text-stone-200 uppercase">
                Raw File Inspection
              </h3>
            </div>
            {tracks.length > 1 && (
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
          </div>

          {loading ? (
            <div className="flex items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Probing embedded file tags…</span>
            </div>
          ) : error ? (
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
                        <input
                          id="inbox-embedded-raw-tags-filter"
                          name="rawTagsFilter"
                          type="text"
                          value={tagFilter}
                          onChange={(e) => setTagFilter(e.target.value)}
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
          {embedded && onResetToEmbedded && (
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
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700"
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
