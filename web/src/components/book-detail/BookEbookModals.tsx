import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { EBOOK_FILE_INPUT_ACCEPT, getEbookFormatLabel } from '../../lib/ebook-formats';
import { deleteOfflineEbook } from '../../lib/offline-db';
import type { BookDetail } from '../../types/api';

type BookEbook = NonNullable<BookDetail['ebook']>;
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
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';

interface UseBookEbookActionsOptions {
  bookId: string | undefined;
  initialEbook: BookEbook | null;
  selectedVersionId?: string | null;
  isEbookOnly?: boolean;
}

export function useBookEbookActions({
  bookId,
  initialEbook,
  selectedVersionId = null,
  isEbookOnly = false,
}: UseBookEbookActionsOptions) {
  const epubInputRef = useRef<HTMLInputElement | null>(null);
  const [ebook, setEbook] = useState<BookEbook | null>(initialEbook);
  const [ebookBusy, setEbookBusy] = useState(false);
  const [alignModalOpen, setAlignModalOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [alignModel, setAlignModel] = useState<'tiny' | 'base'>('tiny');
  const [alignEstimates, setAlignEstimates] = useState<BookEbookAlignEstimates | null>(null);

  useEffect(() => {
    setEbook(initialEbook);
  }, [initialEbook, bookId]);

  useEffect(() => {
    setAlignModalOpen(false);
    setConfirmRemoveOpen(false);
    setAlignEstimates(null);
  }, [bookId]);

  useEffect(() => {
    if (!alignModalOpen || !bookId) return;
    const controller = new AbortController();
    let cancelled = false;
    void api
      .getBookEbookAlignEstimates(bookId, selectedVersionId, controller.signal)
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
  }, [alignModalOpen, bookId, selectedVersionId]);

  const triggerUploadEbook = useCallback(() => {
    epubInputRef.current?.click();
  }, []);

  const handleUploadEbook = useCallback(
    async (file: File) => {
      if (!bookId) return;
      setEbookBusy(true);
      try {
        const res = await api.uploadBookEbook(bookId, file);
        setEbook(res.ebook);
        const formatLabel = getEbookFormatLabel(res.ebook);
        showFeedbackSonnerToast({
          title: isEbookOnly ? `${formatLabel} replaced` : `Companion ${formatLabel} attached`,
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
    [bookId, isEbookOnly]
  );

  const handleConfirmRemoveEbook = useCallback(async () => {
    if (!bookId) return;
    setEbookBusy(true);
    try {
      await api.deleteBookEbook(bookId, true);
      await deleteOfflineEbook(bookId);
      setEbook(null);
      setConfirmRemoveOpen(false);
      showFeedbackSonnerToast({
        title: 'Companion EPUB removed',
        tone: 'success',
      });
    } catch (err) {
      showFeedbackSonnerToast({
        title: 'Failed to remove EPUB',
        description: err instanceof Error ? err.message : undefined,
        tone: 'error',
      });
    } finally {
      setEbookBusy(false);
    }
  }, [bookId]);

  const handleAlignEbook = useCallback(
    async (mode: 'fast' | 'full') => {
      if (!bookId) return;
      setAlignModalOpen(false);
      setEbookBusy(true);
      try {
        await api.alignBookEbook(bookId, selectedVersionId, mode, alignModel);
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
    [bookId, selectedVersionId, alignModel]
  );

  return {
    epubInputRef,
    ebook,
    ebookBusy,
    alignModalOpen,
    setAlignModalOpen,
    confirmRemoveOpen,
    setConfirmRemoveOpen,
    alignModel,
    setAlignModel,
    alignEstimates,
    triggerUploadEbook,
    handleUploadEbook,
    handleConfirmRemoveEbook,
    handleAlignEbook,
  };
}

interface BookEbookModalsProps {
  bookId: string;
  epubInputRef: React.RefObject<HTMLInputElement | null>;
  ebook: BookEbook | null;
  ebookBusy: boolean;
  alignModalOpen: boolean;
  onCloseAlignModal: () => void;
  alignModel: 'tiny' | 'base';
  onChangeAlignModel: (model: 'tiny' | 'base') => void;
  alignEstimates?: BookEbookAlignEstimates | null;
  onAlign: (mode: 'fast' | 'full') => Promise<void>;
  confirmRemoveOpen: boolean;
  onCloseConfirmRemove: () => void;
  onConfirmRemove: () => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
}

export function BookEbookModals({
  bookId,
  epubInputRef,
  ebook,
  ebookBusy,
  alignModalOpen,
  onCloseAlignModal,
  alignModel,
  onChangeAlignModel,
  alignEstimates = null,
  onAlign,
  confirmRemoveOpen,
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

      {alignModalOpen && (
        <Modal
          onClose={onCloseAlignModal}
          ariaLabel="Align Audio & EPUB"
          variant="dialog"
          backdropClassName="animate-backdrop-in"
          panelClassName="animate-modal-in max-w-md rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
        >
          <div className="shrink-0 border-b border-stone-800 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-stone-100">Align Audio &amp; EPUB Text</h2>
            <p className="mt-0.5 text-xs text-stone-400">
              Choose how Whisper aligns timestamps for Read-Along highlighting.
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

      {confirmRemoveOpen && (
        <ConfirmModal
          title="Remove Companion EPUB"
          message={`Remove "${ebook?.filename ?? 'companion EPUB'}" from this book?`}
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
