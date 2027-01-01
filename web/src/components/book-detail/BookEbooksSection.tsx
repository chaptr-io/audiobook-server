import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getEbookFormatLabel, isEpubEbook } from '../../lib/ebook-formats';
import { formatBytes } from '../../lib/format';
import type { BookEbook } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';

interface BookEbooksSectionProps {
  bookId: string;
  ebooks: BookEbook[];
  hasAudio: boolean;
  isAdmin: boolean;
  canDownload: boolean;
  busy: boolean;
  onAddEbook: () => void;
  onSetPrimary: (ebook: BookEbook) => Promise<void>;
  onUpdateLabel: (ebook: BookEbook, label: string | null) => Promise<void>;
  onAlignEbook: (ebook: BookEbook) => void;
  onRequestRemoveEbook: (ebook: BookEbook) => void;
}

export function BookEbooksSection({
  bookId,
  ebooks,
  hasAudio,
  isAdmin,
  canDownload,
  busy,
  onAddEbook,
  onSetPrimary,
  onUpdateLabel,
  onAlignEbook,
  onRequestRemoveEbook,
}: BookEbooksSectionProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(ebooks.length > 1);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [editingEbook, setEditingEbook] = useState<BookEbook | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [savingLabel, setSavingLabel] = useState(false);

  useEffect(() => {
    setOpen(ebooks.length > 1);
    setEditingEbook(null);
  }, [bookId]);

  useEffect(() => {
    if (ebooks.length > 1) {
      setOpen(true);
    }
  }, [ebooks.length]);

  if (ebooks.length === 0) {
    return null;
  }

  const initialEditLabel = editingEbook?.label ?? '';
  const isLabelDirty = editingEbook !== null && labelDraft.trim() !== initialEditLabel.trim();

  async function handlePromote(ebook: BookEbook) {
    setRowBusyId(ebook.id);
    try {
      await onSetPrimary(ebook);
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleSaveLabel() {
    if (!editingEbook || !isLabelDirty) return;
    setSavingLabel(true);
    try {
      const cleaned = labelDraft.trim();
      await onUpdateLabel(editingEbook, cleaned.length > 0 ? cleaned : null);
      setEditingEbook(null);
    } finally {
      setSavingLabel(false);
    }
  }

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <div className="flex items-stretch">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
            open ? 'rounded-t-xl' : 'rounded-xl'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <BookOpen className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="text-sm font-semibold text-stone-100">Ebooks</span>
            <span className="theme-accent-2-pill rounded-full px-2.5 py-0.5 text-xs font-medium">
              {ebooks.length}
            </span>
          </div>
          {open ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
          )}
        </button>
      </div>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          <div className="space-y-2">
            {ebooks.map((eb) => {
              const isRowBusy = busy || rowBusyId === eb.id;
              const formatLabel = getEbookFormatLabel(eb);
              const displayTitle = eb.label?.trim() || eb.filename;
              const rpPct =
                eb.readingProgress && eb.readingProgress.fraction > 0
                  ? Math.min(100, Math.max(1, Math.round(eb.readingProgress.fraction * 100)))
                  : 0;
              const canDelete = hasAudio || ebooks.length > 1;
              const canAlign = hasAudio && isEpubEbook(eb);

              return (
                <div
                  key={eb.id}
                  className={`flex flex-col gap-2.5 rounded-xl border px-3 py-2.5 transition sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${
                    eb.isPrimary
                      ? 'border-amber-500/45 bg-amber-500/5'
                      : 'border-stone-800 bg-stone-950/50 hover:border-stone-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => navigate(`/books/${bookId}/read/${eb.id}`)}
                    className="w-full min-w-0 cursor-pointer text-left sm:flex-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-stone-100">
                        {displayTitle}
                      </span>
                      <span className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-stone-300">
                        {formatLabel}
                      </span>
                      {eb.isPrimary && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          <Star className="h-2.5 w-2.5 fill-current" />
                          Primary
                        </span>
                      )}
                      {eb.alignment?.status === 'ready' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <Sparkles className="h-2.5 w-2.5" />
                          {Math.round(eb.alignment.matchedRatio * 100)}% aligned
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-400">
                      {eb.label && <span className="truncate">{eb.filename}</span>}
                      <span>{formatBytes(eb.sizeBytes)}</span>
                      {rpPct > 0 && (
                        <span className="text-amber-300/90">
                          {rpPct}% read
                          {eb.readingProgress?.chapterTitle
                            ? ` · ${eb.readingProgress.chapterTitle}`
                            : ''}
                        </span>
                      )}
                      {eb.storageKind === 'managed' && (
                        <span className="text-stone-500">Server-managed</span>
                      )}
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/books/${bookId}/read/${eb.id}`)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>{rpPct > 0 ? 'Continue' : 'Read'}</span>
                    </button>

                    {canDownload && (
                      <a
                        href={`${eb.downloadUrl}${eb.downloadUrl.includes('?') ? '&' : '?'}download=1`}
                        download={eb.filename}
                        title={`Download ${eb.filename}`}
                        aria-label={`Download ${eb.filename}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700/80 bg-stone-900 text-stone-300 transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {isAdmin && !eb.isPrimary && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => void handlePromote(eb)}
                        title="Set as primary ebook"
                        aria-label={`Set ${displayTitle} as primary`}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-900 px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
                      >
                        {rowBusyId === eb.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Star className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">Primary</span>
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => {
                          setEditingEbook(eb);
                          setLabelDraft(eb.label ?? '');
                        }}
                        title="Edit label"
                        aria-label={`Edit label for ${displayTitle}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700/80 bg-stone-900 text-stone-300 transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {isAdmin && canAlign && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => onAlignEbook(eb)}
                        title={
                          eb.alignment?.status === 'ready'
                            ? 'Re-align audio & EPUB'
                            : 'Align audio & EPUB for Read-Along'
                        }
                        aria-label={`Align ${displayTitle}`}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                          eb.alignment?.status === 'ready'
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                            : 'border-stone-700/80 bg-stone-900 text-stone-300 hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        type="button"
                        disabled={isRowBusy || !canDelete}
                        onClick={() => onRequestRemoveEbook(eb)}
                        title={
                          canDelete
                            ? `Remove ${displayTitle}`
                            : 'Cannot remove the only ebook from an ebook-only book'
                        }
                        aria-label={`Remove ${displayTitle}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700/80 bg-stone-900 text-stone-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {isAdmin && (
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={onAddEbook}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-950/70 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                <span>Add Ebook</span>
              </button>
            </div>
          )}
        </div>
      )}

      {editingEbook && (
        <Modal
          onClose={() => {
            if (!savingLabel) setEditingEbook(null);
          }}
          disableClose={savingLabel}
          ariaLabel="Edit Ebook Label"
          variant="dialog"
          backdropClassName="animate-backdrop-in"
          panelClassName="animate-modal-in max-w-sm rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
        >
          <div className="shrink-0 border-b border-stone-800 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-stone-100">Edit Ebook Label</h2>
            <p className="mt-0.5 truncate text-xs text-stone-400">{editingEbook.filename}</p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveLabel();
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-5">
              <label
                htmlFor={`ebook-label-${editingEbook.id}`}
                className="block text-xs font-medium text-stone-300"
              >
                Label (optional)
              </label>
              <ClearableInput
                id={`ebook-label-${editingEbook.id}`}
                name="ebookLabel"
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onClear={() => setLabelDraft('')}
                maxLength={120}
                placeholder="e.g. Illustrated PDF, 2nd Edition"
                autoFocus
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
              <p className="text-[11px] text-stone-400">
                Leave empty to display the filename ({editingEbook.filename}).
              </p>
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t border-stone-800 px-4 py-3">
              <button
                type="button"
                disabled={savingLabel}
                onClick={() => setEditingEbook(null)}
                className="rounded-xl px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingLabel || !isLabelDirty}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {savingLabel && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
