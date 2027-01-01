import { AlertCircle, AlertTriangle, CheckCircle2, FileAudio, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { releaseActivePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError, api } from '../../lib/api';
import { getDiffFields, type MetadataFieldDef } from '../../lib/metadata-diff';
import type { EmbedJob, MetadataSourcesResponse } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface EmbedMetadataModalProps {
  open: boolean;
  bookId: string;
  trackCount: number;
  hasEbook?: boolean;
  epubCount?: number;
  hasCover: boolean;
  isEmbedding: boolean;
  fileMetadataSynced?: boolean | null;
  fileMetadataDiffCount?: number | null;
  onClose: () => void;
  onEmbedStarted: (job: EmbedJob) => void;
}

function formatCachedSyncSummary(
  synced: boolean | null | undefined,
  diffCount: number | null | undefined
): string | null {
  if (synced === true) return 'Last check: in sync with database';
  if (synced === false) {
    const count = diffCount ?? 1;
    return `Last check: ${count} ${count === 1 ? 'field' : 'fields'} out of sync`;
  }
  return null;
}

export function EmbedMetadataModal({
  open,
  bookId,
  trackCount,
  hasEbook = false,
  epubCount,
  hasCover,
  isEmbedding,
  fileMetadataSynced,
  fileMetadataDiffCount,
  onClose,
  onEmbedStarted,
}: EmbedMetadataModalProps) {
  const effectiveEpubCount = epubCount ?? (hasEbook ? 1 : 0);
  const hasEpubs = effectiveEpubCount > 0;
  const [embedCover, setEmbedCover] = useState(hasCover);
  const [startingEmbed, setStartingEmbed] = useState(false);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [sources, setSources] = useState<MetadataSourcesResponse | null>(null);
  const [checkingSync, setCheckingSync] = useState(false);
  const [syncCheckError, setSyncCheckError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmbedCover(hasCover);
    setEmbedError(null);
  }, [open, bookId, hasCover]);

  useEffect(() => {
    if (!open || isEmbedding) return;
    let active = true;
    setCheckingSync(true);
    setSyncCheckError(null);
    setSources(null);

    api
      .refreshMetadataSources(bookId)
      .then((res) => {
        if (!active) return;
        setSources(res);
      })
      .catch((err) => {
        if (!active) return;
        setSyncCheckError(
          err instanceof ApiError ? err.message : 'Could not inspect audio file metadata'
        );
      })
      .finally(() => {
        if (active) setCheckingSync(false);
      });

    return () => {
      active = false;
    };
  }, [open, bookId, isEmbedding]);

  const diffFields = useMemo<MetadataFieldDef[] | null>(() => {
    if (!sources?.file.exists || !sources.file.metadata) return null;
    return getDiffFields(
      sources.database,
      sources.file.metadata,
      sources.databaseCover,
      sources.file.cover,
      hasCover && embedCover
    );
  }, [sources, hasCover, embedCover]);

  if (!open || isEmbedding) {
    return null;
  }

  const fileMissing = Boolean(sources && !sources.file.exists);
  const isInSync = diffFields !== null && diffFields.length === 0;
  const cachedSummary = formatCachedSyncSummary(fileMetadataSynced, fileMetadataDiffCount);

  const handleStartEmbed = async () => {
    setStartingEmbed(true);
    setEmbedError(null);
    try {
      await releaseActivePlayerIfTargetingBooks([bookId]);
      const job = await api.startEmbed(bookId, hasCover && embedCover);
      onEmbedStarted(job);
      onClose();
    } catch (err) {
      setEmbedError(err instanceof ApiError ? err.message : 'Failed to start embedding');
    } finally {
      setStartingEmbed(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={startingEmbed}
      ariaLabelledBy="embed-audio-dialog-title"
      backdropClassName="animate-backdrop-in"
      panelClassName="theme-modal-shadow animate-modal-in max-w-md rounded-2xl border border-stone-700/90 bg-stone-900"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800/80 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <FileAudio className="h-4 w-4" />
          </div>
          <div>
            <h3 id="embed-audio-dialog-title" className="text-sm font-semibold text-stone-100">
              {trackCount > 0 && hasEpubs
                ? 'Embed Metadata into Audio & EPUB'
                : trackCount === 0 && hasEpubs
                  ? `Embed Metadata into EPUB ${effectiveEpubCount === 1 ? 'File' : 'Files'}`
                  : `Embed Metadata into Audio ${trackCount === 1 ? 'File' : 'Files'}`}
            </h3>
            <p className="text-[11px] text-stone-400">
              {trackCount > 0 && hasEpubs
                ? `${trackCount === 1 ? '1 audio track' : `${trackCount} audio tracks`} + ${effectiveEpubCount === 1 ? '1 EPUB' : `${effectiveEpubCount} EPUBs`} will be tagged`
                : trackCount === 0 && hasEpubs
                  ? `${effectiveEpubCount === 1 ? '1 EPUB file' : `${effectiveEpubCount} EPUB files`} will be updated`
                  : trackCount === 1
                    ? '1 audio track will be tagged'
                    : `${trackCount} audio tracks will be tagged`}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={startingEmbed}
          onClick={onClose}
          aria-label="Close confirmation dialog"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <p className="text-xs leading-relaxed text-stone-300">
          {trackCount === 0 && hasEpubs ? (
            <>
              Updates{' '}
              {effectiveEpubCount === 1 ? 'the attached' : `all ${effectiveEpubCount} attached`}{' '}
              <code className="text-amber-300">.epub</code> OPF metadata (and optional cover art)
              atomically while preserving all chapter content, reading progress, and alignments.
            </>
          ) : (
            <>
              Tags {trackCount === 1 ? 'the audio file' : `all ${trackCount} audio files`} via local
              scratch using <code className="text-amber-300">mutagen</code> (no re-encoding,
              chapters preserved, atomic swap on completion)
              {hasEpubs ? (
                <>
                  {' '}
                  and updates{' '}
                  {effectiveEpubCount === 1
                    ? 'the attached'
                    : `all ${effectiveEpubCount} attached`}{' '}
                  <code className="text-amber-300">.epub</code> OPF metadata
                </>
              ) : null}{' '}
              with all current metadata — title, subtitle, author, narrator, series, publisher,
              publish date, genres, tags, language, ASIN, ISBN, explicit/abridged flags, and
              description. Your listening progress stays intact.
            </>
          )}
        </p>

        {/* Live Database vs. Embedded File Sync Status */}
        {checkingSync ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-xs">
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-amber-400" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium text-stone-200">
                Checking embedded file metadata against database…
              </p>
              {cachedSummary && <p className="text-[11px] text-stone-400">{cachedSummary}</p>}
            </div>
          </div>
        ) : fileMissing ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium">
                {trackCount === 0 && hasEpubs
                  ? 'EPUB file is missing on disk'
                  : 'Audio file is missing on disk'}
              </p>
              <p className="text-[11px] text-rose-300/80">
                Embedding is unavailable until the file is accessible again.
              </p>
            </div>
          </div>
        ) : diffFields !== null ? (
          isInSync ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">
                  {trackCount === 0 && hasEpubs
                    ? 'EPUB file metadata is in sync with database'
                    : 'Audio file metadata is in sync with database'}
                </p>
                <p className="text-[11px] text-emerald-200/80">
                  {trackCount === 1
                    ? 'Embedded tags and cover art already match the database. Re-embedding is not needed.'
                    : 'Primary audio file tags and cover art already match the database. Re-embedding is not needed unless other tracks differ.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="font-medium">
                  Out of sync with database — {diffFields.length}{' '}
                  {diffFields.length === 1 ? 'field differs' : 'fields differ'}
                </p>
                <p className="text-[11px] text-amber-200/80">
                  Embedding will update the following {diffFields.length === 1 ? 'field' : 'fields'}
                  :
                </p>
                <div className="flex flex-wrap gap-1">
                  {diffFields.map((field) => (
                    <span
                      key={field.key}
                      className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-200 ring-1 ring-amber-500/25"
                    >
                      {field.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="flex items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-xs text-stone-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium text-stone-200">
                {syncCheckError ??
                  sources?.file.error ??
                  'Could not inspect embedded audio file metadata'}
              </p>
              {cachedSummary && <p className="text-[11px] text-stone-400">{cachedSummary}</p>}
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-xs text-stone-200">
          <input
            id="embed-metadata-cover"
            name="embedCover"
            type="checkbox"
            checked={hasCover && embedCover}
            disabled={!hasCover}
            onChange={(e) => setEmbedCover(e.target.checked)}
            className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
          />
          <span>Also embed cover art{!hasCover ? ' (no cover available)' : ''}</span>
        </label>

        {embedError && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {embedError}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800/80 px-5 py-3.5">
        <button
          type="button"
          disabled={startingEmbed}
          onClick={onClose}
          className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={startingEmbed || checkingSync || fileMissing}
          onClick={() => void handleStartEmbed()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
        >
          {startingEmbed ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FileAudio className="h-3.5 w-3.5" />
          )}
          {isInSync ? 'Re-embed Anyway' : 'Start Embedding'}
        </button>
      </div>
    </Modal>
  );
}
