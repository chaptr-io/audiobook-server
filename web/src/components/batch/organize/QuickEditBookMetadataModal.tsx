import { AlertCircle, Loader2, Pencil, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../../../lib/api';
import { ClearableInput } from '../../ui/ClearableInput';
import { Modal } from '../../ui/Modal';

export interface QuickEditBookTarget {
  bookId: string;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
}

interface QuickEditBookMetadataModalProps {
  book: QuickEditBookTarget;
  onClose: () => void;
  onSaved: () => void;
}

export function QuickEditBookMetadataModal({
  book,
  onClose,
  onSaved,
}: QuickEditBookMetadataModalProps) {
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author ?? '');
  const [series, setSeries] = useState(book.series ?? '');
  const [seriesIndex, setSeriesIndex] = useState(book.seriesIndex ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedTitle = title.trim();
  const trimmedAuthor = author.trim();
  const trimmedSeries = series.trim();
  const trimmedSeriesIndex = seriesIndex.trim();

  const isDirty =
    trimmedTitle !== book.title.trim() ||
    trimmedAuthor !== (book.author ?? '').trim() ||
    trimmedSeries !== (book.series ?? '').trim() ||
    trimmedSeriesIndex !== (book.seriesIndex ?? '').trim();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !isDirty) return;
    if (!trimmedTitle) {
      setError('Title is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.updateBook(book.bookId, {
        title: trimmedTitle,
        author: trimmedAuthor || null,
        series: trimmedSeries || null,
        seriesIndex: trimmedSeries ? trimmedSeriesIndex || null : null,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update book metadata');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={saving}
      ariaLabel="Edit Book Metadata"
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Pencil className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-stone-100">Edit Book Metadata</h2>
              <p className="truncate text-xs text-stone-400" title={book.title}>
                Updates book metadata and recalculates the destination path
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close edit book metadata"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="quick-edit-book-title"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              Title
            </label>
            <ClearableInput
              id="quick-edit-book-title"
              name="title"
              type="text"
              required
              autoFocus
              disabled={saving}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onClear={() => setTitle('')}
              clearLabel="Clear title"
              className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="quick-edit-book-author"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              Author
            </label>
            <ClearableInput
              id="quick-edit-book-author"
              name="author"
              type="text"
              disabled={saving}
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              onClear={() => setAuthor('')}
              clearLabel="Clear author"
              placeholder="Unknown Author"
              className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="quick-edit-book-series"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Series
              </label>
              <ClearableInput
                id="quick-edit-book-series"
                name="series"
                type="text"
                disabled={saving}
                value={series}
                onChange={(e) => setSeries(e.target.value)}
                onClear={() => setSeries('')}
                clearLabel="Clear series"
                placeholder="Optional series"
                className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            <div>
              <label
                htmlFor="quick-edit-book-series-index"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Book #
              </label>
              <ClearableInput
                id="quick-edit-book-series-index"
                name="seriesIndex"
                type="text"
                disabled={saving || !trimmedSeries}
                value={seriesIndex}
                onChange={(e) => setSeriesIndex(e.target.value)}
                onClear={() => setSeriesIndex('')}
                clearLabel="Clear book number"
                placeholder="e.g. 1"
                className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/80 px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !isDirty || !trimmedTitle}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {saving ? 'Saving…' : 'Save Metadata'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
