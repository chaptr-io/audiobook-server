import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerShallow } from '../../context/PlayerContext';
import { releaseActivePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError, api, apiRequest } from '../../lib/api';
import { formatBytes, formatDuration } from '../../lib/format';
import { formatExpiryCountdown } from '../../lib/recycle-bin-list';
import type { BookVersion } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';

interface BookVersionsSectionProps {
  bookId: string;
  versions: BookVersion[];
  activeVersionId: string | null;
  isAdmin: boolean;
  onSelectVersion: (versionId: string) => void;
  onPlayVersion: (versionId: string) => void;
  onConvertFromVersion?: (versionId: string) => void;
  onChanged: () => void | Promise<void>;
}

export function BookVersionsSection({
  bookId,
  versions,
  activeVersionId,
  isAdmin,
  onSelectVersion,
  onPlayVersion,
  onConvertFromVersion,
  onChanged,
}: BookVersionsSectionProps) {
  const player = usePlayerShallow((s) => ({
    bookId: s.book?.id ?? null,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playPreviewBook: s.playPreviewBook,
  }));
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [pendingRestoreVersion, setPendingRestoreVersion] = useState<BookVersion | null>(null);
  const [pendingPurgeVersion, setPendingPurgeVersion] = useState<BookVersion | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPendingRestoreVersion(null);
    setPendingPurgeVersion(null);
    setError(null);
  }, [bookId]);

  const activeVersions = versions.filter((v) => !v.trashedAt);
  const trashedVersions = versions.filter((v) => Boolean(v.trashedAt));

  // Hide section if there's only 1 active version and no recycled versions
  if (activeVersions.length <= 1 && trashedVersions.length === 0) {
    return null;
  }

  async function runAction(versionId: string, fn: () => Promise<void>) {
    setBusyId(versionId);
    setError(null);
    try {
      await releaseActivePlayerIfTargetingBooks([bookId, versionId]);
      await fn();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePlayRecycledVersion(version: BookVersion) {
    if (player.bookId === version.id) {
      void player.togglePlay();
      return;
    }
    setLoadingPreviewId(version.id);
    setError(null);
    try {
      const detail = await api.getRecycledVersionPlayback(version.id);
      await player.playPreviewBook(detail, { autoplay: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to play recycled audio version'
      );
    } finally {
      setLoadingPreviewId((prev) => (prev === version.id ? null : prev));
    }
  }

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Layers className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Audio Versions</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              activeVersions.length > 0 ? 'theme-accent-2-pill' : 'bg-stone-800 text-stone-300'
            }`}
          >
            {activeVersions.length}
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          {error && (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="space-y-2">
            {activeVersions.map((v) => {
              const isSelected = v.id === activeVersionId;
              const isBusy = busyId === v.id;
              return (
                <div
                  key={v.id}
                  className={`flex flex-col gap-2.5 rounded-xl border px-3 py-2.5 transition sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${
                    isSelected
                      ? 'border-amber-500/60 bg-amber-500/10'
                      : 'border-stone-800 bg-stone-950/50 hover:border-stone-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectVersion(v.id)}
                    className="w-full min-w-0 text-left sm:flex-1"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-stone-100">{v.label}</span>
                      <span className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-stone-300">
                        {v.format}
                      </span>
                      {v.isPrimary && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          <Star className="h-2.5 w-2.5" />
                          Primary
                        </span>
                      )}
                      {isSelected && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-200">
                          <Check className="h-2.5 w-2.5 text-amber-400" />
                          Selected
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-400">
                      <span>
                        {v.trackCount} {v.trackCount === 1 ? 'file' : 'files'}
                      </span>
                      <span>{formatBytes(v.totalSizeBytes)}</span>
                      {v.durationSec > 0 && <span>{formatDuration(v.durationSec)}</span>}
                      {v.codec && <span className="uppercase">{v.codec}</span>}
                      {v.bitrate && (
                        <span>
                          {Math.round(v.bitrate > 1000 ? v.bitrate / 1000 : v.bitrate)} kbps
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 sm:shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onPlayVersion(v.id)}
                      title="Play this version"
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Play</span>
                    </button>

                    {isAdmin && onConvertFromVersion && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onConvertFromVersion(v.id)}
                        aria-label="Convert from this version"
                        title="Convert from this version"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2 py-1.5 text-xs text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {isAdmin && !v.isPrimary && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(v.id, async () => {
                            await apiRequest(
                              `/api/books/${encodeURIComponent(bookId)}/versions/${encodeURIComponent(v.id)}/promote`,
                              { method: 'POST' }
                            );
                          })
                        }
                        title="Set as Primary version"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Star className="h-3 w-3" />
                        )}
                        <span>Set Primary</span>
                      </button>
                    )}

                    {isAdmin && activeVersions.length > 1 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(v.id, async () => {
                            await apiRequest(
                              `/api/books/${encodeURIComponent(bookId)}/versions/${encodeURIComponent(v.id)}`,
                              { method: 'DELETE' }
                            );
                          })
                        }
                        aria-label="Move version to Recycle Bin"
                        title="Move version to Recycle Bin"
                        className="inline-flex items-center rounded-lg border border-stone-700 p-1.5 text-stone-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {isAdmin && trashedVersions.length > 0 && (
            <div className="mt-4 border-t border-stone-800 pt-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-stone-400">
                  Recycled ({trashedVersions.length})
                </span>
                <Link
                  to="/admin?tab=recycle-bin"
                  className="text-[11px] font-medium text-amber-400/90 transition hover:text-amber-300"
                >
                  Manage in Recycle Bin
                </Link>
              </div>
              <div className="space-y-2">
                {trashedVersions.map((v) => {
                  const isBusy = busyId === v.id;
                  const isCurrentPreview = player.bookId === v.id;
                  const isPlayingPreview = isCurrentPreview && player.isPlaying;
                  const isLoadingPreview = loadingPreviewId === v.id;
                  const expiryText = formatExpiryCountdown(v.expiresAt);
                  return (
                    <div
                      key={v.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-stone-800/80 bg-stone-950/40 px-3 py-2.5 opacity-85 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                    >
                      <div className="min-w-0 sm:flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-stone-300">{v.label}</span>
                          <span className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] uppercase text-stone-400">
                            {v.format}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          {v.trackCount} {v.trackCount === 1 ? 'file' : 'files'} ·{' '}
                          {formatBytes(v.totalSizeBytes)}
                          {expiryText && (
                            <>
                              {' '}
                              · <span className="text-amber-400/90">{expiryText}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 sm:shrink-0">
                        <button
                          type="button"
                          disabled={isBusy || isLoadingPreview}
                          onClick={() => void handlePlayRecycledVersion(v)}
                          title={isPlayingPreview ? `Pause ${v.label}` : `Preview ${v.label}`}
                          aria-label={isPlayingPreview ? `Pause ${v.label}` : `Play ${v.label}`}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
                            isPlayingPreview
                              ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                              : 'border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                          }`}
                        >
                          {isLoadingPreview ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : isPlayingPreview ? (
                            <Pause className="h-3 w-3 fill-current" />
                          ) : (
                            <Play className="h-3 w-3 fill-current" />
                          )}
                          <span>
                            {isLoadingPreview ? 'Loading…' : isPlayingPreview ? 'Pause' : 'Play'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setPendingRestoreVersion(v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3 w-3" />
                          )}
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setPendingPurgeVersion(v)}
                          title="Delete permanently"
                          aria-label={`Delete ${v.label} permanently`}
                          className="inline-flex items-center rounded-lg border border-stone-700 p-1.5 text-stone-400 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {pendingRestoreVersion && (
        <ConfirmModal
          title="Restore Audio Version?"
          confirmLabel="Restore"
          confirmingLabel="Restoring…"
          busy={busyId === pendingRestoreVersion.id}
          message={
            <div className="space-y-2">
              <p>
                Restore{' '}
                <span className="font-semibold text-stone-100">{pendingRestoreVersion.label}</span>{' '}
                ({pendingRestoreVersion.trackCount}{' '}
                {pendingRestoreVersion.trackCount === 1 ? 'file' : 'files'} ·{' '}
                {formatBytes(pendingRestoreVersion.totalSizeBytes)})?
              </p>
              <p className="text-stone-400">
                The recycled audio files will be moved back and reattached to this audiobook.
              </p>
            </div>
          }
          onClose={() => setPendingRestoreVersion(null)}
          onConfirm={async () => {
            const target = pendingRestoreVersion;
            await runAction(target.id, async () => {
              await apiRequest(
                `/api/books/${encodeURIComponent(bookId)}/versions/${encodeURIComponent(target.id)}/restore`,
                { method: 'POST' }
              );
            });
            setPendingRestoreVersion(null);
          }}
        />
      )}

      {pendingPurgeVersion && (
        <ConfirmModal
          title="Delete Permanently?"
          tone="danger"
          confirmLabel="Delete Permanently"
          confirmingLabel="Deleting…"
          busy={busyId === pendingPurgeVersion.id}
          message={
            <div className="space-y-2">
              <p>
                Permanently delete{' '}
                <span className="font-semibold text-stone-100">{pendingPurgeVersion.label}</span> (
                {pendingPurgeVersion.trackCount}{' '}
                {pendingPurgeVersion.trackCount === 1 ? 'file' : 'files'} ·{' '}
                {formatBytes(pendingPurgeVersion.totalSizeBytes)})?
              </p>
              <p className="text-stone-400">
                The recycled audio files will be removed from disk immediately and cannot be
                restored.
              </p>
            </div>
          }
          onClose={() => setPendingPurgeVersion(null)}
          onConfirm={async () => {
            const target = pendingPurgeVersion;
            await runAction(target.id, async () => {
              await apiRequest(
                `/api/books/${encodeURIComponent(bookId)}/versions/${encodeURIComponent(target.id)}/purge`,
                { method: 'DELETE' }
              );
            });
            setPendingPurgeVersion(null);
          }}
        />
      )}
    </div>
  );
}
