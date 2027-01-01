import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { EBOOK_FILE_INPUT_ACCEPT, getEbookFormatLabel } from '../../lib/ebook-formats';
import { deleteOfflineEbook } from '../../lib/offline-db';
import type { BookEbook } from '../../types/api';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';

export type BookEbookAlignEstimates = Awaited<
  ReturnType<typeof api.getBookEbookAlignEstimates>
>['estimates'];

export function formatAlignEstimate(estimatedSec: number): string {
  if (!Number.isFinite(estimatedSec) || estimatedSec <= 0) return '< 1 min';
  if (estimatedSec < 45) return '< 1 min';
  const totalMins = Math.round(estimatedSec / 60);
  if (totalMins < 60) return `~${Math.max(1, totalMins)} min`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `~${hours}h ${mins}m` : `~${hours}h`;
}

interface UseBookEbookActionsOptions {
  bookId: string | undefined;
  initialEbooks: BookEbook[];
  selectedVersionId?: string | null;
  onEbooksChanged?: (nextEbooks: BookEbook[]) => void;
}

export function useBookEbookActions({
  bookId,
  initialEbooks,
  selectedVersionId = null,
  onEbooksChanged,
}: UseBookEbookActionsOptions) {
  const epubInputRef = useRef<HTMLInputElement | null>(null);
  const [ebooks, setEbooks] = useState<BookEbook[]>(initialEbooks);
  const [ebookBusy, setEbookBusy] = useState(false);
  const [alignTargetEbook, setAlignTargetEbook] = useState<BookEbook | null>(null);
  const [removeTargetEbook, setRemoveTargetEbook] = useState<BookEbook | null>(null);
  const [alignModel, setAlignModel] = useState<'tiny' | 'base'>('tiny');
  const [alignEstimates, setAlignEstimates] = useState<BookEbookAlignEstimates | null>(null);

  useEffect(() => {
    setEbooks((prev) =>
      prev === initialEbooks || (prev.length === 0 && initialEbooks.length === 0)
        ? prev
        : initialEbooks
    );
  }, [initialEbooks, bookId]);

  useEffect(() => {
    setAlignTargetEbook(null);
    setRemoveTargetEbook(null);
    setAlignEstimates(null);
  }, [bookId]);

  const alignTargetId = alignTargetEbook?.id ?? null;

  useEffect(() => {
    if (!alignTargetId || !bookId) return;
    const controller = new AbortController();
    let cancelled = false;
    void api
      .getBookEbookAlignEstimates(bookId, alignTargetId, selectedVersionId, controller.signal)
      .then((res) => {
        if (!cancelled) setAlignEstimates(res.estimates);
      })
      .catch(() => {
        if (!cancelled) setAlignEstimates(null);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [alignTargetId, bookId, selectedVersionId]);

  const triggerUploadEbook = useCallback(() => {
    epubInputRef.current?.click();
  }, []);

  const handleUploadEbook = useCallback(
    async (file: File) => {
      if (!bookId) return;
      setEbookBusy(true);
      try {
        const res = await api.uploadBookEbook(bookId, file);
        setEbooks(res.ebooks);
        onEbooksChanged?.(res.ebooks);
        const formatLabel = getEbookFormatLabel(res.ebook);
        showFeedbackSonnerToast({
          title: `${formatLabel} added`,
          description: res.fellBackToManaged
            ? `"${res.ebook.filename}" stored in server data directory`
            : res.ebook.filename,
          tone: 'success',
        });
      } catch (err) {
        showFeedbackSonnerToast({
          title: 'Failed to upload ebook',
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setEbookBusy(false);
      }
    },
    [bookId, onEbooksChanged]
  );

  const handleSetPrimaryEbook = useCallback(
    async (target: BookEbook) => {
      if (!bookId) return;
      setEbookBusy(true);
      try {
        const res = await api.updateBookEbook(bookId, target.id, { isPrimary: true });
        setEbooks(res.ebooks);
        onEbooksChanged?.(res.ebooks);
        showFeedbackSonnerToast({
          title: 'Primary ebook updated',
          description: target.label || target.filename,
          tone: 'success',
        });
      } catch (err) {
        showFeedbackSonnerToast({
          title: 'Failed to set primary ebook',
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setEbookBusy(false);
      }
    },
    [bookId, onEbooksChanged]
  );

  const handleUpdateEbookLabel = useCallback(
    async (target: BookEbook, label: string | null) => {
      if (!bookId) return;
      setEbookBusy(true);
      try {
        const res = await api.updateBookEbook(bookId, target.id, { label });
        setEbooks(res.ebooks);
        onEbooksChanged?.(res.ebooks);
        showFeedbackSonnerToast({
          title: 'Ebook label saved',
          tone: 'success',
        });
      } catch (err) {
        showFeedbackSonnerToast({
          title: 'Failed to update ebook label',
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setEbookBusy(false);
      }
    },
    [bookId, onEbooksChanged]
  );

  const handleConfirmRemoveEbook = useCallback(async () => {
    if (!bookId || !removeTargetEbook) return;
    const target = removeTargetEbook;
    setEbookBusy(true);
    try {
      const res = await api.deleteBookEbook(bookId, target.id, true);
      await deleteOfflineEbook(bookId, target.id);
      setEbooks(res.ebooks);
      onEbooksChanged?.(res.ebooks);
      setRemoveTargetEbook(null);
      showFeedbackSonnerToast({
        title: `${getEbookFormatLabel(target)} removed`,
        description: target.label || target.filename,
        tone: 'success',
      });
    } catch (err) {
      showFeedbackSonnerToast({
        title: 'Failed to remove ebook',
        description: err instanceof Error ? err.message : undefined,
        tone: 'error',
      });
    } finally {
      setEbookBusy(false);
    }
  }, [bookId, removeTargetEbook, onEbooksChanged]);

  const handleAlignEbook = useCallback(
    async (mode: 'fast' | 'full') => {
      if (!bookId || !alignTargetEbook) return;
      const targetId = alignTargetEbook.id;
      setAlignTargetEbook(null);
      setEbookBusy(true);
      try {
        await api.alignBookEbook(bookId, targetId, selectedVersionId, mode, alignModel);
      } catch (err) {
        showFeedbackSonnerToast({
          title: 'Failed to start alignment',
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setEbookBusy(false);
      }
    },
    [bookId, alignTargetEbook, selectedVersionId, alignModel]
  );

  return {
    epubInputRef,
    ebooks,
    ebookBusy,
    alignTargetEbook,
    setAlignTargetEbook,
    removeTargetEbook,
    setRemoveTargetEbook,
    alignModel,
    setAlignModel,
    alignEstimates,
    triggerUploadEbook,
    handleUploadEbook,
    handleSetPrimaryEbook,
    handleUpdateEbookLabel,
    handleConfirmRemoveEbook,
    handleAlignEbook,
  };
}

interface BookEbookModalsProps {
  bookId: string;
  epubInputRef: React.RefObject<HTMLInputElement | null>;
  alignTargetEbook: BookEbook | null;
  removeTargetEbook: BookEbook | null;
  ebookBusy: boolean;
  onCloseAlignModal: () => void;
  alignModel: 'tiny' | 'base';
  onChangeAlignModel: (model: 'tiny' | 'base') => void;
  alignEstimates?: BookEbookAlignEstimates | null;
  onAlign: (mode: 'fast' | 'full') => Promise<void>;
  onCloseConfirmRemove: () => void;
  onConfirmRemove: () => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
}

export function BookEbookModals({
  bookId,
  epubInputRef,
  alignTargetEbook,
  removeTargetEbook,
  ebookBusy,
  onCloseAlignModal,
  alignModel,
  onChangeAlignModel,
  alignEstimates = null,
  onAlign,
  onCloseConfirmRemove,
  onConfirmRemove,
  onUploadFile,
}: BookEbookModalsProps) {
  return (
    <>
      <input
        ref={epubInputRef}
        id={`ebook-upload-${bookId}`}
        name="ebookFile"
        type="file"
        accept={EBOOK_FILE_INPUT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onUploadFile(file);
        }}
      />

      {alignTargetEbook && (
        <Modal
          onClose={onCloseAlignModal}
          ariaLabel="Align Audio & EPUB"
          variant="dialog"
          backdropClassName="animate-backdrop-in"
          panelClassName="animate-modal-in max-w-md rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
        >
          <div className="shrink-0 border-b border-stone-800 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-stone-100">Align Audio &amp; EPUB Text</h2>
            <p className="mt-0.5 truncate text-xs text-stone-400">
              {alignTargetEbook.label || alignTargetEbook.filename} — choose how Whisper aligns
              timestamps for Read-Along highlighting.
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2">
              <span className="text-xs font-medium text-stone-300">Whisper Model</span>
              <div className="flex items-center gap-1">
                {(
                  [
                    ['tiny', 'tiny (Fastest)'],
                    ['base', 'base (Balanced)'],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeAlignModel(m)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      alignModel === m
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                        : 'text-stone-400 hover:bg-stone-800 hover:text-stone-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void onAlign('fast')}
              className="flex w-full cursor-pointer flex-col items-start rounded-2xl border border-stone-800 bg-stone-950/60 p-3.5 text-left transition hover:border-amber-500/50 hover:bg-stone-950"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-sm font-semibold text-stone-100">Fast Anchor Mode</span>
                {alignEstimates?.fast[alignModel] && (
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                    {formatAlignEstimate(alignEstimates.fast[alignModel].estimatedSec)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-stone-400">
                Samples a 15-second clip every 2 minutes and interpolates sentences in between.
                Great for quick setup; may drift ±1–2s between anchors.
              </p>
            </button>

            <button
              type="button"
              onClick={() => void onAlign('full')}
              className="flex w-full cursor-pointer flex-col items-start rounded-2xl border border-stone-800 bg-stone-950/60 p-3.5 text-left transition hover:border-amber-500/50 hover:bg-stone-950"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-sm font-semibold text-stone-100">Full Book Mode</span>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  {alignEstimates?.full[alignModel]
                    ? `Exact · ${formatAlignEstimate(alignEstimates.full[alignModel].estimatedSec)}`
                    : 'Exact'}
                </span>
              </div>
              <p className="mt-1 text-xs text-stone-400">
                Transcribes 100% of the audiobook in 15-minute chunks with Whisper{' '}
                <code className="text-stone-300">{alignModel}</code> so every sentence gets an exact
                timestamp with zero drift.
              </p>
            </button>
          </div>
          <div className="flex shrink-0 justify-end border-t border-stone-800 px-4 py-3">
            <button
              type="button"
              onClick={onCloseAlignModal}
              className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              Cancel
            </button>
          </div>
        </Modal>
      )}

      {removeTargetEbook && (
        <ConfirmModal
          title={`Remove ${getEbookFormatLabel(removeTargetEbook)}`}
          message={`Remove "${removeTargetEbook.label || removeTargetEbook.filename}" from this book?`}
          confirmLabel="Remove"
          tone="danger"
          busy={ebookBusy}
          onConfirm={() => void onConfirmRemove()}
          onClose={onCloseConfirmRemove}
        />
      )}
    </>
  );
}
