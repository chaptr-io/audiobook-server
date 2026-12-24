import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  FileAudio,
  FileJson,
  GitCompare,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import {
  countDiffs,
  formatResolution,
  isCoverDifferent,
  isFieldDifferent,
  METADATA_FIELDS,
} from '../../lib/metadata-diff';
import type {
  BookSummary,
  CoverImageInfo,
  MetadataSnapshot,
  MetadataSourcesResponse,
  Track,
} from '../../types/api';
import { Modal } from '../ui/Modal';
import { RichText } from '../ui/RichText';
import { Select } from '../ui/Select';

type InspectorTab = 'database' | 'sidecar' | 'file' | 'compare';

function formatFieldValue(
  key: keyof MetadataSnapshot,
  snapshot: MetadataSnapshot | null | undefined
): string | null {
  if (!snapshot) return null;
  const val = snapshot[key];
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    return val.length > 0 ? val.join(', ') : null;
  }
  if (typeof val === 'boolean') {
    if (key === 'hasCover') return val ? 'Present' : 'None';
    return val ? 'Yes' : 'No';
  }
  const str = String(val).trim();
  return str.length > 0 ? str : null;
}

interface MetadataInspectorAccordionProps {
  bookId: string;
  tracks: Track[];
  refreshTrigger: number;
  defaultOpen?: boolean;
  onImported?: (
    book: BookSummary,
    coverUpdated: boolean,
    meta?: { source: 'sidecar' | 'file'; sidecarWritten: boolean }
  ) => void;
}

export function MetadataInspectorAccordion({
  bookId,
  tracks,
  refreshTrigger,
  defaultOpen = false,
  onImported,
}: MetadataInspectorAccordionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const prevBookIdRef = useRef(bookId);
  const [activeTab, setActiveTab] = useState<InspectorTab>('database');
  const [selectedTrackId, setSelectedTrackId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<MetadataSourcesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRawSidecar, setShowRawSidecar] = useState(false);
  const [showRawTags, setShowRawTags] = useState(false);
  const [confirmImportSource, setConfirmImportSource] = useState<'sidecar' | 'file' | null>(null);
  const [importCover, setImportCover] = useState(true);
  const [writeSidecarOnFileImport, setWriteSidecarOnFileImport] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);

  // Reset to collapsed when navigating to a different book
  useEffect(() => {
    if (prevBookIdRef.current === bookId) return;
    prevBookIdRef.current = bookId;
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    ++fetchSeqRef.current;
    setLoading(false);
    setOpen(false);
    setData(null);
    setError(null);
    setSelectedTrackId(undefined);
    setShowRawSidecar(false);
    setShowRawTags(false);
    setConfirmImportSource(null);
    setImportError(null);
  }, [bookId]);

  const fetchSources = useCallback(
    async (trackId?: string) => {
      const seq = ++fetchSeqRef.current;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const res = await api.refreshMetadataSources(bookId, trackId, controller.signal);
        if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
        setData(res);
      } catch (err) {
        if (seq !== fetchSeqRef.current || controller.signal.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Failed to load metadata sources');
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [bookId]
  );

  // Lazy-load on first expand or when track selection / book changes while open
  useEffect(() => {
    if (!open) return;
    void fetchSources(selectedTrackId);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [open, selectedTrackId, refreshTrigger, fetchSources]);

  const handleConfirmImport = async () => {
    if (!confirmImportSource) return;
    const targetBookId = bookId;
    const source = confirmImportSource;
    const targetTrackId = selectedTrackId;
    setImporting(true);
    setImportError(null);
    try {
      const res = await api.importMetadataSource(targetBookId, {
        source,
        trackId: source === 'file' ? (targetTrackId ?? data?.file.trackId ?? undefined) : undefined,
        importCover,
        writeSidecar: source === 'file' ? writeSidecarOnFileImport : false,
      });
      if (prevBookIdRef.current !== targetBookId) return;
      setConfirmImportSource(null);
      onImported?.(res.book, res.coverUpdated, { source, sidecarWritten: res.sidecarWritten });
      await fetchSources(targetTrackId);
    } catch (err) {
      if (prevBookIdRef.current !== targetBookId) return;
      setImportError(
        err instanceof ApiError ? err.message : 'Failed to overwrite database metadata'
      );
    } finally {
      if (prevBookIdRef.current === targetBookId) {
        setImporting(false);
      }
    }
  };

  const sidecarDiffs = useMemo(
    () =>
      data
        ? countDiffs(data.database, data.sidecar.metadata, data.databaseCover, data.sidecar.cover)
        : 0,
    [data]
  );
  const fileDiffs = useMemo(
    () =>
      data
        ? countDiffs(data.database, data.file.metadata, data.databaseCover, data.file.cover, true)
        : 0,
    [data]
  );

  const totalDiffs = sidecarDiffs + fileDiffs;
  const hasAnyLoadedSources = Boolean(data && (data.sidecar.metadata || data.file.metadata));
  const hasSourceError = Boolean(
    data &&
    ((data.sidecar.exists && !data.sidecar.metadata) ||
      (data.file.exists && !data.file.metadata) ||
      data.sidecar.error ||
      data.file.error)
  );

  const renderBadge = (exists: boolean, diffs: number, hasData: boolean) => {
    if (!exists) {
      return (
        <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
          Not found
        </span>
      );
    }
    if (!hasData) {
      return (
        <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-medium text-rose-300">
          Error
        </span>
      );
    }
    if (diffs === 0) {
      return (
        <span className="rounded-full px-2 py-0.5 text-[10px] font-medium theme-accent-2-pill">
          In sync
        </span>
      );
    }
    return (
      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-300">
        {diffs} {diffs === 1 ? 'diff' : 'diffs'}
      </span>
    );
  };

  const renderCoverCell = (
    cover: CoverImageInfo | null,
    opts?: {
      compareToDb?: CoverImageInfo | null;
      compact?: boolean;
      showFilename?: boolean;
    }
  ) => {
    if (!cover?.url) {
      const diff = opts?.compareToDb ? isCoverDifferent(opts.compareToDb, null) : null;
      return (
        <div className="space-y-1">
          <span className="text-stone-500">No cover</span>
          {diff?.different && diff.reason && (
            <div className="text-[11px] text-amber-300/85">{diff.reason}</div>
          )}
        </div>
      );
    }

    const diff = opts?.compareToDb !== undefined ? isCoverDifferent(opts.compareToDb, cover) : null;
    const isByteIdentical = Boolean(
      opts?.compareToDb?.sha256 && cover.sha256 && opts.compareToDb.sha256 === cover.sha256
    );

    return (
      <div className="flex items-start gap-3">
        <a
          href={cover.url}
          target="_blank"
          rel="noreferrer"
          title="Open full-resolution cover in new tab"
          className={`shrink-0 overflow-hidden rounded-lg border border-stone-700/80 bg-stone-950 transition hover:border-amber-400 ${
            opts?.compact ? 'h-14 w-14' : 'h-20 w-20'
          }`}
        >
          <img
            src={cover.url}
            alt="Cover art preview"
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </a>

        <div className="min-w-0 space-y-0.5">
          <div className="font-mono text-xs font-semibold text-stone-100">
            {formatResolution(cover)}
          </div>
          <div className="text-[11px] text-stone-400">
            {cover.format ?? 'Image'} • {formatBytes(cover.sizeBytes)}
            {opts?.showFilename && cover.filename ? ` • ${cover.filename}` : ''}
          </div>
          {cover.sha256 && (
            <div
              title={`SHA-256: ${cover.sha256}`}
              className="font-mono text-[10px] text-stone-500"
            >
              sha256: {cover.sha256.slice(0, 12)}
            </div>
          )}
          {isByteIdentical && (
            <div className="inline-flex items-center gap-1 pt-0.5 text-[11px] font-medium theme-accent-2-text">
              <CheckCircle2 className="h-3 w-3" />
              Byte-for-byte identical
            </div>
          )}
          {diff?.different && diff.reason && (
            <div className="pt-0.5 text-[11px] text-amber-300/90">{diff.reason}</div>
          )}
        </div>
      </div>
    );
  };

  const renderListPills = (items: string[], opts?: { highlight?: boolean; subtle?: boolean }) => {
    if (items.length === 0) {
      return <span className="text-stone-500">—</span>;
    }
    const pillClass = opts?.highlight
      ? 'border-amber-500/35 bg-amber-500/15 text-amber-100'
      : opts?.subtle
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200/95'
        : 'border-stone-700/80 bg-stone-800/80 text-stone-200';
    return (
      <div className="flex flex-wrap gap-1.5">
        {items.map((item, idx) => (
          <span
            key={`${item}-${idx}`}
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-normal leading-snug ${pillClass}`}
          >
            {item}
          </span>
        ))}
      </div>
    );
  };

  const renderDescriptionValue = (
    content: string,
    opts?: { highlight?: boolean; subtle?: boolean }
  ) => {
    const strongClass = opts?.highlight
      ? '[&_strong]:text-amber-50'
      : opts?.subtle
        ? '[&_strong]:text-amber-100'
        : '[&_strong]:text-stone-100';
    return <RichText content={content} className={`leading-relaxed font-normal ${strongClass}`} />;
  };

  const renderSingleSourceTable = (
    snapshot: MetadataSnapshot,
    sourceCover: CoverImageInfo | null,
    compareToDb?: { db: MetadataSnapshot; dbCover: CoverImageInfo | null; isSidecar: boolean }
  ) => (
    <div className="overflow-x-auto">
      <table
        className={`w-full border-collapse text-left text-xs ${
          compareToDb ? 'min-w-[600px]' : 'min-w-[460px]'
        }`}
      >
        <thead>
          <tr className="border-b border-stone-800/80 bg-stone-950/50 text-[11px] font-semibold text-stone-400">
            <th className="w-32 whitespace-nowrap px-4 py-2.5 sm:w-44">Field</th>
            <th className="min-w-[280px] px-4 py-2.5">Value</th>
            {compareToDb && <th className="w-24 whitespace-nowrap px-4 py-2.5 text-right">Sync</th>}
          </tr>
        </thead>
        <tbody>
          {METADATA_FIELDS.map((field) => {
            const isCover = field.key === 'hasCover';
            const isDescription = field.key === 'description';
            const rawVal = snapshot[field.key];
            const isPillList = Boolean(field.unorderedList && Array.isArray(rawVal));
            const formatted = formatFieldValue(field.key, snapshot);
            const diff = compareToDb
              ? isFieldDifferent(
                  field,
                  compareToDb.db,
                  snapshot,
                  compareToDb.dbCover,
                  sourceCover,
                  !compareToDb.isSidecar
                )
              : false;
            const dbRawVal = compareToDb ? compareToDb.db[field.key] : null;
            const dbFormatted = compareToDb ? formatFieldValue(field.key, compareToDb.db) : null;

            return (
              <tr
                key={field.key}
                className={`border-b border-stone-800/40 last:border-b-0 ${
                  diff
                    ? 'bg-amber-500/10 text-amber-100'
                    : 'text-stone-200 odd:bg-stone-950/30 even:bg-stone-900/30'
                }`}
              >
                <td className="whitespace-nowrap px-4 py-2.5 align-top text-[11px] font-medium uppercase tracking-wider text-stone-400">
                  {field.label}
                </td>
                <td
                  className={`min-w-[280px] px-4 py-2.5 align-top ${field.mono ? 'font-mono' : ''} ${
                    isDescription
                      ? 'break-words'
                      : field.multiline
                        ? 'whitespace-pre-line leading-relaxed'
                        : 'break-words'
                  }`}
                >
                  {isCover ? (
                    renderCoverCell(sourceCover, {
                      compareToDb: compareToDb ? compareToDb.dbCover : undefined,
                      showFilename: compareToDb?.isSidecar,
                    })
                  ) : (
                    <>
                      {isPillList ? (
                        renderListPills(rawVal as string[], { highlight: diff })
                      ) : formatted ? (
                        isDescription ? (
                          renderDescriptionValue(formatted, { highlight: diff })
                        ) : (
                          <span>{formatted}</span>
                        )
                      ) : (
                        <span className="text-stone-500">—</span>
                      )}
                      {diff &&
                        (isDescription ? (
                          <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
                            <div className="mb-1 font-medium text-amber-300/85">Database:</div>
                            {dbFormatted ? (
                              renderDescriptionValue(dbFormatted, { subtle: true })
                            ) : (
                              <span className="text-amber-300/70">—</span>
                            )}
                          </div>
                        ) : (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-amber-300/85">
                            <span>Database:</span>
                            {isPillList && Array.isArray(dbRawVal) ? (
                              renderListPills(dbRawVal as string[], { subtle: true })
                            ) : (
                              <span className="font-medium">{dbFormatted ?? '—'}</span>
                            )}
                          </div>
                        ))}
                    </>
                  )}
                </td>
                {compareToDb && (
                  <td className="whitespace-nowrap px-4 py-2.5 text-right align-top">
                    {diff ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        Differs
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] theme-accent-2-text opacity-80">
                        <CheckCircle2 className="h-3 w-3" />
                        Match
                      </span>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <div
        className={`flex items-stretch justify-between transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-4 py-3.5 text-left"
        >
          <Database className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Metadata</span>
          {data && (hasAnyLoadedSources || hasSourceError) ? (
            hasSourceError ? (
              <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-medium text-rose-300">
                Error
              </span>
            ) : totalDiffs === 0 &&
              data.sidecar.exists &&
              data.sidecar.metadata &&
              data.file.exists &&
              data.file.metadata ? (
              <span className="rounded-full px-2.5 py-0.5 text-xs font-medium theme-accent-2-pill">
                All In Sync
              </span>
            ) : totalDiffs > 0 ? (
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-medium text-amber-300">
                {totalDiffs} {totalDiffs === 1 ? 'difference' : 'differences'}
              </span>
            ) : (
              <span className="rounded-full px-2.5 py-0.5 text-xs font-medium theme-accent-2-pill">
                3 sources
              </span>
            )
          ) : (
            <span className="rounded-full px-2.5 py-0.5 text-xs font-medium theme-accent-2-pill">
              3 sources
            </span>
          )}
        </button>

        <div
          onClick={() => setOpen((v) => !v)}
          className="flex shrink-0 cursor-pointer items-center gap-2 py-3.5 pl-2 pr-4"
        >
          {open && (
            <button
              type="button"
              disabled={loading}
              onClick={(e) => {
                e.stopPropagation();
                void fetchSources(selectedTrackId);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950/60 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-60"
              title="Re-read metadata from Database, metadata.json, and Audio File"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-amber-400' : ''}`} />
              Refresh
            </button>
          )}
          {open ? (
            <ChevronUp className="h-4 w-4 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-stone-400" />
          )}
        </div>
      </div>

      {open && (
        <div className="border-t border-stone-800/80">
          {/* Tab bar */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-stone-800/80 bg-stone-950/40 px-4 py-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('database')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'database'
                  ? 'bg-stone-800 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/50 hover:text-stone-200'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              Database Metadata
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sidecar')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'sidecar'
                  ? 'bg-stone-800 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/50 hover:text-stone-200'
              }`}
            >
              <FileJson className="h-3.5 w-3.5" />
              metadata.json
              {data &&
                renderBadge(data.sidecar.exists, sidecarDiffs, Boolean(data.sidecar.metadata))}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('file')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'file'
                  ? 'bg-stone-800 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/50 hover:text-stone-200'
              }`}
            >
              <FileAudio className="h-3.5 w-3.5" />
              File Metadata
              {data && renderBadge(data.file.exists, fileDiffs, Boolean(data.file.metadata))}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('compare')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'compare'
                  ? 'bg-stone-800 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/50 hover:text-stone-200'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              Compare All
            </button>
          </div>

          {/* Content */}
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-stone-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              Reading database, metadata.json, and audio file tags...
            </div>
          ) : error ? (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </div>
          ) : data ? (
            <div>
              {/* TAB 1: Database Metadata */}
              {activeTab === 'database' && (
                <div>
                  <div className="border-b border-stone-800/60 bg-stone-950/20 px-4 py-2 text-[11px] text-stone-400">
                    Current values stored in SQLite &amp; local cover cache (
                    <code className="text-stone-300">/data/covers</code>, up to 2400 × 2400 px).
                  </div>
                  {renderSingleSourceTable(data.database, data.databaseCover)}
                </div>
              )}

              {/* TAB 2: metadata.json Sidecar */}
              {activeTab === 'sidecar' && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/60 bg-stone-950/20 px-4 py-2 text-[11px] text-stone-400">
                    <span className="break-all font-mono">
                      {data.sidecar.fullPath ?? 'No sidecar path available'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {data.sidecar.exists && data.sidecar.metadata && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmImportSource('sidecar');
                            setImportCover(Boolean(data.sidecar.cover));
                            setImportError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
                        >
                          <ArrowDownToLine className="h-3 w-3" />
                          Overwrite Database
                        </button>
                      )}
                      {data.sidecar.rawJson && (
                        <button
                          type="button"
                          onClick={() => setShowRawSidecar((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950/60 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                        >
                          <Code2 className="h-3 w-3" />
                          {showRawSidecar ? 'Hide Raw JSON' : 'Show Raw JSON'}
                        </button>
                      )}
                    </div>
                  </div>

                  {!data.sidecar.exists ? (
                    <div className="px-4 py-6 text-xs text-stone-400">
                      No <code className="text-amber-300">metadata.json</code> sidecar file exists
                      yet. Click <strong>Edit Metadata</strong> and save with &ldquo;Also save
                      sidecar metadata.json&rdquo; checked to create one.
                    </div>
                  ) : data.sidecar.error || !data.sidecar.metadata ? (
                    <div className="flex items-center gap-2 px-4 py-4 text-xs text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {data.sidecar.error ?? 'Unable to parse metadata.json'}
                    </div>
                  ) : (
                    renderSingleSourceTable(data.sidecar.metadata, data.sidecar.cover, {
                      db: data.database,
                      dbCover: data.databaseCover,
                      isSidecar: true,
                    })
                  )}

                  {showRawSidecar && data.sidecar.rawJson && (
                    <div className="border-t border-stone-800/80 bg-stone-950/70 p-4">
                      <pre className="max-h-72 overflow-auto rounded-lg border border-stone-800 bg-stone-950 p-3 font-mono text-[11px] leading-relaxed text-stone-300">
                        {data.sidecar.rawJson}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Audio File Metadata */}
              {activeTab === 'file' && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/60 bg-stone-950/20 px-4 py-2 text-[11px] text-stone-400">
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                      {tracks.length > 1 ? (
                        <Select
                          id="metadata-inspector-file-track"
                          ariaLabel="Select audio track"
                          value={selectedTrackId ?? data.file.trackId ?? tracks[0]?.id ?? ''}
                          onChange={setSelectedTrackId}
                          variant="surface"
                          className="w-full min-w-0 max-w-full sm:w-auto"
                          triggerClassName="rounded-md border-stone-700 px-2 py-1"
                          options={tracks.map((t, idx) => ({
                            value: t.id,
                            label: `#${idx + 1} — ${t.filename}`,
                          }))}
                        />
                      ) : (
                        <span className="break-all font-mono">
                          {data.file.fullPath ?? 'No audio track'}
                        </span>
                      )}
                      {data.file.codec && (
                        <span className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-stone-300">
                          {data.file.codec}
                        </span>
                      )}
                      {data.file.chapterCount > 0 && (
                        <span className="text-stone-400">
                          • {data.file.chapterCount} embedded chapters
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {data.file.exists && data.file.metadata && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmImportSource('file');
                            setImportCover(
                              Boolean(data.file.cover) &&
                                isCoverDifferent(data.databaseCover, data.file.cover).different
                            );
                            setWriteSidecarOnFileImport(true);
                            setImportError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
                        >
                          <ArrowDownToLine className="h-3 w-3" />
                          Overwrite Database
                        </button>
                      )}
                      {Object.keys(data.file.rawTags).length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowRawTags((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950/60 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                        >
                          <Code2 className="h-3 w-3" />
                          {showRawTags
                            ? 'Hide Raw Tags'
                            : `Raw Tags (${Object.keys(data.file.rawTags).length})`}
                        </button>
                      )}
                    </div>
                  </div>

                  {!data.file.exists || data.file.error || !data.file.metadata ? (
                    <div className="flex items-center gap-2 px-4 py-4 text-xs text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {data.file.error ?? 'Audio file could not be probed.'}
                    </div>
                  ) : (
                    renderSingleSourceTable(data.file.metadata, data.file.cover, {
                      db: data.database,
                      dbCover: data.databaseCover,
                      isSidecar: false,
                    })
                  )}

                  {showRawTags && Object.keys(data.file.rawTags).length > 0 && (
                    <div className="border-t border-stone-800/80 bg-stone-950/70 p-4">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        Raw Embedded Container Tags (ffprobe)
                      </p>
                      <div className="max-h-72 overflow-auto rounded-lg border border-stone-800 bg-stone-950">
                        <table className="w-full border-collapse text-left font-mono text-[11px]">
                          <tbody>
                            {Object.entries(data.file.rawTags)
                              .sort(([a], [b]) => a.localeCompare(b))
                              .map(([key, val]) => (
                                <tr
                                  key={key}
                                  className="border-b border-stone-800/60 last:border-b-0"
                                >
                                  <td className="w-44 px-3 py-1.5 align-top text-amber-300/90">
                                    {key}
                                  </td>
                                  <td className="break-all whitespace-pre-wrap px-3 py-1.5 text-stone-300">
                                    {val}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: Compare All Side-by-Side */}
              {activeTab === 'compare' && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/60 bg-stone-950/20 px-4 py-2 text-[11px] text-stone-400">
                    <span>
                      Side-by-side comparison — highlighted cells differ from Database Metadata
                      (cover art compared by resolution &amp; SHA-256).
                    </span>
                    {tracks.length > 1 && (
                      <Select
                        id="metadata-inspector-compare-track"
                        ariaLabel="Select audio track to compare"
                        value={selectedTrackId ?? data.file.trackId ?? tracks[0]?.id ?? ''}
                        onChange={setSelectedTrackId}
                        variant="surface"
                        align="right"
                        className="w-full min-w-0 max-w-full sm:w-auto"
                        triggerClassName="rounded-md border-stone-700 px-2 py-0.5"
                        options={tracks.map((t, idx) => ({
                          value: t.id,
                          label: `File #${idx + 1}: ${t.filename}`,
                        }))}
                      />
                    )}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-800/80 bg-stone-950/50 text-[11px] font-semibold text-stone-400">
                          <th className="w-32 whitespace-nowrap px-3 py-2.5">Field</th>
                          <th className="min-w-[240px] px-3 py-2.5">Database</th>
                          <th className="min-w-[240px] px-3 py-2.5">
                            metadata.json / Sidecar{' '}
                            {!data.sidecar.exists && (
                              <span className="font-normal text-stone-500">(missing)</span>
                            )}
                          </th>
                          <th className="min-w-[240px] px-3 py-2.5">
                            Audio File{' '}
                            {!data.file.exists && (
                              <span className="font-normal text-stone-500">(missing)</span>
                            )}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {METADATA_FIELDS.map((field) => {
                          const isCover = field.key === 'hasCover';
                          const isDescription = field.key === 'description';
                          const dbRaw = data.database[field.key];
                          const isPillList = Boolean(field.unorderedList && Array.isArray(dbRaw));
                          const scRaw = data.sidecar.metadata?.[field.key];
                          const fileRaw = data.file.metadata?.[field.key];
                          const dbText = formatFieldValue(field.key, data.database);
                          const scText = data.sidecar.metadata
                            ? formatFieldValue(field.key, data.sidecar.metadata)
                            : null;
                          const fileText = data.file.metadata
                            ? formatFieldValue(field.key, data.file.metadata)
                            : null;

                          const scDiff = isFieldDifferent(
                            field,
                            data.database,
                            data.sidecar.metadata,
                            data.databaseCover,
                            data.sidecar.cover
                          );
                          const fileDiff = isFieldDifferent(
                            field,
                            data.database,
                            data.file.metadata,
                            data.databaseCover,
                            data.file.cover,
                            true
                          );
                          const rowDiff = scDiff || fileDiff;

                          return (
                            <tr
                              key={field.key}
                              className={`border-b border-stone-800/40 last:border-b-0 ${
                                rowDiff
                                  ? 'bg-amber-500/[0.06]'
                                  : 'odd:bg-stone-950/30 even:bg-stone-900/30'
                              }`}
                            >
                              <td className="whitespace-nowrap px-3 py-2.5 align-top text-[11px] font-medium uppercase tracking-wider text-stone-400">
                                {field.label}
                              </td>
                              <td
                                className={`min-w-[240px] max-w-xs px-3 py-2.5 align-top text-stone-200 ${
                                  field.mono ? 'font-mono' : ''
                                } ${
                                  isDescription
                                    ? 'break-words'
                                    : field.multiline
                                      ? 'whitespace-pre-line leading-relaxed'
                                      : 'break-words'
                                }`}
                              >
                                {isCover ? (
                                  renderCoverCell(data.databaseCover, { compact: true })
                                ) : isPillList ? (
                                  renderListPills(dbRaw as string[])
                                ) : dbText ? (
                                  isDescription ? (
                                    renderDescriptionValue(dbText)
                                  ) : (
                                    dbText
                                  )
                                ) : (
                                  <span className="text-stone-500">—</span>
                                )}
                              </td>
                              <td
                                className={`min-w-[240px] max-w-xs px-3 py-2.5 align-top ${
                                  field.mono ? 'font-mono' : ''
                                } ${
                                  scDiff
                                    ? 'bg-amber-500/15 font-medium text-amber-200'
                                    : 'text-stone-300'
                                } ${
                                  isDescription
                                    ? 'break-words'
                                    : field.multiline
                                      ? 'whitespace-pre-line leading-relaxed'
                                      : 'break-words'
                                }`}
                              >
                                {isCover ? (
                                  renderCoverCell(data.sidecar.cover, {
                                    compareToDb: data.databaseCover,
                                    compact: true,
                                    showFilename: true,
                                  })
                                ) : !data.sidecar.exists ? (
                                  <span className="text-stone-600">—</span>
                                ) : isPillList && Array.isArray(scRaw) ? (
                                  renderListPills(scRaw as string[], { highlight: scDiff })
                                ) : scText ? (
                                  isDescription ? (
                                    renderDescriptionValue(scText, { highlight: scDiff })
                                  ) : (
                                    scText
                                  )
                                ) : (
                                  <span className="text-stone-500">—</span>
                                )}
                              </td>
                              <td
                                className={`min-w-[240px] max-w-xs px-3 py-2.5 align-top ${
                                  field.mono ? 'font-mono' : ''
                                } ${
                                  fileDiff
                                    ? 'bg-amber-500/15 font-medium text-amber-200'
                                    : 'text-stone-300'
                                } ${
                                  isDescription
                                    ? 'break-words'
                                    : field.multiline
                                      ? 'whitespace-pre-line leading-relaxed'
                                      : 'break-words'
                                }`}
                              >
                                {isCover ? (
                                  renderCoverCell(data.file.cover, {
                                    compareToDb: data.databaseCover,
                                    compact: true,
                                  })
                                ) : !data.file.exists ? (
                                  <span className="text-stone-600">—</span>
                                ) : isPillList && Array.isArray(fileRaw) ? (
                                  renderListPills(fileRaw as string[], { highlight: fileDiff })
                                ) : fileText ? (
                                  isDescription ? (
                                    renderDescriptionValue(fileText, { highlight: fileDiff })
                                  ) : (
                                    fileText
                                  )
                                ) : (
                                  <span className="text-stone-500">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Overwrite Database Confirmation Popup Modal */}
      {confirmImportSource && data && (
        <Modal
          onClose={() => setConfirmImportSource(null)}
          disableClose={importing}
          ariaLabelledBy="overwrite-db-dialog-title"
          panelClassName="max-w-md rounded-2xl border border-stone-700/90 bg-stone-900 shadow-2xl"
        >
          <div className="space-y-4 overflow-y-auto p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                  <ArrowDownToLine className="h-4 w-4" />
                </div>
                <div>
                  <h3
                    id="overwrite-db-dialog-title"
                    className="text-sm font-semibold text-stone-100"
                  >
                    Overwrite Database Metadata?
                  </h3>
                  <p className="text-[11px] text-stone-400">
                    Source:{' '}
                    {confirmImportSource === 'file' ? (
                      <code className="text-amber-300">
                        {data.file.filename ?? 'Embedded Audio File'}
                      </code>
                    ) : (
                      <code className="text-amber-300">metadata.json</code>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={() => setConfirmImportSource(null)}
                aria-label="Close confirmation dialog"
                className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {confirmImportSource === 'file' ? (
              <p className="text-xs leading-relaxed text-stone-300">
                This will overwrite database metadata fields with all populated tags from the
                embedded audio file. Tags absent from the audio file will keep their current
                database values. Chapters and listening progress stay untouched.
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-stone-300">
                This will replace all database metadata fields with the values from{' '}
                <code className="text-amber-300">metadata.json</code>. Any fields omitted in that
                source will be cleared in the database so both match. Your chapters and listening
                progress stay untouched.
              </p>
            )}

            {confirmImportSource === 'file' && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-xs">
                <input
                  id="metadata-inspector-write-sidecar"
                  name="writeSidecarOnFileImport"
                  type="checkbox"
                  checked={writeSidecarOnFileImport}
                  onChange={(e) => setWriteSidecarOnFileImport(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Also update sidecar <code className="text-amber-300">metadata.json</code>
                  </strong>
                  <span className="text-[11px] text-stone-400">
                    Writes the updated metadata back to{' '}
                    <code className="text-stone-300">metadata.json</code> while preserving any extra
                    fields (such as chapters).
                  </span>
                </span>
              </label>
            )}

            {(() => {
              const sourceCover =
                confirmImportSource === 'file' ? data.file.cover : data.sidecar.cover;
              if (!sourceCover?.url) {
                return (
                  <p className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-400">
                    No cover art found in this source — your existing database cover will be kept.
                  </p>
                );
              }
              return (
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
                  <input
                    id="metadata-inspector-import-cover"
                    name="importCover"
                    type="checkbox"
                    checked={importCover}
                    onChange={(e) => setImportCover(e.target.checked)}
                    className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                  />
                  <img
                    src={sourceCover.url}
                    alt="Source cover preview"
                    loading="lazy"
                    decoding="async"
                    className="h-11 w-11 shrink-0 rounded-lg border border-stone-800 object-cover"
                  />
                  <div className="min-w-0 text-xs">
                    <div className="font-medium text-stone-200">
                      Also import{' '}
                      {confirmImportSource === 'file'
                        ? 'embedded cover art'
                        : (sourceCover.filename ?? 'sidecar cover')}
                    </div>
                    <div className="font-mono text-[11px] text-stone-400">
                      {formatResolution(sourceCover)} · {formatBytes(sourceCover.sizeBytes)}
                    </div>
                  </div>
                </label>
              );
            })()}

            {importError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {importError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={importing}
                onClick={() => setConfirmImportSource(null)}
                className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                )}
                Overwrite Database
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
