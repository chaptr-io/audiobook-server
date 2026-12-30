import { Loader2, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { areStringListsEqual } from '../../lib/form-dirty';
import { formatDelimitedList, parseDelimitedList } from '../../lib/format';
import type { BookDetail, BookSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { DateInput } from '../ui/DateInput';
import { LazyRichTextEditor } from '../ui/LazyRichTextEditor';
import { Modal } from '../ui/Modal';
import {
  arrayMove,
  SortableDragHandle,
  SortableListContext,
  SortableRow,
} from '../ui/SortableList';

interface SeriesFormRow {
  id: string;
  name: string;
  sequence: string;
}

interface BookMetadataEditorProps {
  detail: BookDetail;
  onCancel: () => void;
  onSaved: (book: BookSummary, sidecarWritten: boolean) => void;
  onStatusMsg?: (msg: string | null) => void;
}

export function BookMetadataEditor({
  detail,
  onCancel,
  onSaved,
  onStatusMsg,
}: BookMetadataEditorProps) {
  const [formTitle, setFormTitle] = useState(detail.title);
  const [formSubtitle, setFormSubtitle] = useState(detail.subtitle ?? '');
  const [formAuthor, setFormAuthor] = useState(detail.author ?? '');
  const [formNarrator, setFormNarrator] = useState(detail.narrator ?? '');
  const [formPublisher, setFormPublisher] = useState(detail.publisher ?? '');
  const nextSeriesRowIdRef = useRef(0);
  const createSeriesRowId = () => `series-row-${++nextSeriesRowIdRef.current}`;

  const [formSeriesRows, setFormSeriesRows] = useState<SeriesFormRow[]>(() =>
    detail.seriesList.length > 0
      ? detail.seriesList.map((s) => ({
          id: createSeriesRowId(),
          name: s.name,
          sequence: s.sequence ?? '',
        }))
      : detail.series
        ? [{ id: createSeriesRowId(), name: detail.series, sequence: detail.seriesIndex ?? '' }]
        : []
  );
  const [draggingSeries, setDraggingSeries] = useState(false);
  const seriesRowIds = useMemo(() => formSeriesRows.map((row) => row.id), [formSeriesRows]);
  const [formYear, setFormYear] = useState(
    detail.publishedYear ? String(detail.publishedYear) : ''
  );
  const [formPublishedDate, setFormPublishedDate] = useState(detail.publishedDate ?? '');
  const [formGenres, setFormGenres] = useState(() => formatDelimitedList(detail.genres));
  const [formTags, setFormTags] = useState(() => formatDelimitedList(detail.tags));
  const [formLanguage, setFormLanguage] = useState(detail.language ?? '');
  const [formAsin, setFormAsin] = useState(detail.asin ?? '');
  const [formIsbn, setFormIsbn] = useState(detail.isbn ?? '');
  const [formExplicit, setFormExplicit] = useState(detail.explicit);
  const [formAbridged, setFormAbridged] = useState(detail.abridged);
  const [formDramatized, setFormDramatized] = useState(Boolean(detail.dramatized));
  const [formDescription, setFormDescription] = useState(detail.description ?? '');
  const [savingMeta, setSavingMeta] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialSeriesList = useMemo(
    () =>
      detail.seriesList.length > 0
        ? detail.seriesList
            .map((s) => ({ name: s.name.trim(), sequence: (s.sequence ?? '').trim() || null }))
            .filter((s) => s.name.length > 0)
        : detail.series?.trim()
          ? [{ name: detail.series.trim(), sequence: (detail.seriesIndex ?? '').trim() || null }]
          : [],
    [detail.series, detail.seriesIndex, detail.seriesList]
  );

  const hasChanges = useMemo(() => {
    const nextTitle = formTitle.trim() || detail.title;
    const nextSubtitle = formSubtitle.trim() || null;
    const nextAuthor = formAuthor.trim() || null;
    const nextNarrator = formNarrator.trim() || null;
    const nextPublisher = formPublisher.trim() || null;
    const parsedYear = formYear.trim() ? Number.parseInt(formYear.trim(), 10) : null;
    const nextYear = parsedYear && Number.isFinite(parsedYear) ? parsedYear : null;
    const nextPublishedDate = formPublishedDate.trim() || null;
    const nextLanguage = formLanguage.trim() || null;
    const nextAsin = formAsin.trim() || null;
    const nextIsbn = formIsbn.trim() || null;
    const nextDescription = formDescription.trim() || null;

    if (nextTitle !== detail.title) return true;
    if (nextSubtitle !== (detail.subtitle?.trim() || null)) return true;
    if (nextAuthor !== (detail.author?.trim() || null)) return true;
    if (nextNarrator !== (detail.narrator?.trim() || null)) return true;
    if (nextPublisher !== (detail.publisher?.trim() || null)) return true;
    if (nextYear !== (detail.publishedYear ?? null)) return true;
    if (nextPublishedDate !== (detail.publishedDate?.trim() || null)) return true;
    if (nextLanguage !== (detail.language?.trim() || null)) return true;
    if (nextAsin !== (detail.asin?.trim() || null)) return true;
    if (nextIsbn !== (detail.isbn?.trim() || null)) return true;
    if (formExplicit !== detail.explicit) return true;
    if (formAbridged !== detail.abridged) return true;
    if (formDramatized !== Boolean(detail.dramatized)) return true;
    if (nextDescription !== (detail.description?.trim() || null)) return true;
    if (!areStringListsEqual(parseDelimitedList(formGenres), detail.genres)) return true;
    if (!areStringListsEqual(parseDelimitedList(formTags), detail.tags)) return true;

    const cleanedSeriesList = formSeriesRows
      .map((row) => ({ name: row.name.trim(), sequence: row.sequence.trim() || null }))
      .filter((row) => row.name.length > 0);
    if (cleanedSeriesList.length !== initialSeriesList.length) return true;
    for (let i = 0; i < cleanedSeriesList.length; i += 1) {
      if (
        cleanedSeriesList[i]?.name !== initialSeriesList[i]?.name ||
        cleanedSeriesList[i]?.sequence !== initialSeriesList[i]?.sequence
      ) {
        return true;
      }
    }
    return false;
  }, [
    detail,
    formAbridged,
    formAsin,
    formAuthor,
    formDescription,
    formDramatized,
    formExplicit,
    formGenres,
    formIsbn,
    formLanguage,
    formNarrator,
    formPublishedDate,
    formPublisher,
    formSeriesRows,
    formSubtitle,
    formTags,
    formTitle,
    formYear,
    initialSeriesList,
  ]);

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault();
    if (savingMeta || !hasChanges) return;
    setSavingMeta(true);
    setError(null);
    onStatusMsg?.(null);
    try {
      const parsedYear = formYear.trim() ? Number.parseInt(formYear.trim(), 10) : null;
      const cleanedSeriesList = formSeriesRows
        .map((row) => ({
          name: row.name.trim(),
          sequence: row.sequence.trim() || null,
        }))
        .filter((row) => row.name.length > 0);

      const cleanedGenres = parseDelimitedList(formGenres);
      const cleanedTags = parseDelimitedList(formTags);

      const res = await api.updateBook(detail.id, {
        title: formTitle.trim() || detail.title,
        subtitle: formSubtitle.trim() || null,
        author: formAuthor.trim() || null,
        narrator: formNarrator.trim() || null,
        publisher: formPublisher.trim() || null,
        seriesList: cleanedSeriesList,
        publishedYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
        publishedDate: formPublishedDate.trim() || null,
        genres: cleanedGenres,
        tags: cleanedTags,
        language: formLanguage.trim() || null,
        asin: formAsin.trim() || null,
        isbn: formIsbn.trim() || null,
        explicit: formExplicit,
        abridged: formAbridged,
        dramatized: formDramatized,
        description: formDescription.trim() || null,
        writeSidecar: true,
      });
      onSaved(res.book, Boolean(res.sidecarWritten));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save metadata');
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <Modal
      variant="dialog"
      onClose={onCancel}
      disableClose={savingMeta || draggingSeries}
      ariaLabelledBy="book-metadata-editor-title"
      panelClassName="max-w-3xl rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
    >
      <form onSubmit={handleSaveMetadata} className="flex min-h-0 flex-1 flex-col">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Pencil className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 id="book-metadata-editor-title" className="text-sm font-semibold text-stone-100">
                Edit Metadata
              </h2>
              <p className="truncate text-xs text-stone-400">{detail.title}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingMeta}
            onClick={onCancel}
            aria-label="Close metadata editor"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="book-edit-title" className="mb-1 block text-xs text-stone-400">
                Title
              </label>
              <ClearableInput
                id="book-edit-title"
                name="title"
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                onClear={() => setFormTitle('')}
                clearLabel="Clear title"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-subtitle" className="mb-1 block text-xs text-stone-400">
                Subtitle
              </label>
              <ClearableInput
                id="book-edit-subtitle"
                name="subtitle"
                type="text"
                value={formSubtitle}
                onChange={(e) => setFormSubtitle(e.target.value)}
                onClear={() => setFormSubtitle('')}
                clearLabel="Clear subtitle"
                placeholder="Optional subtitle"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-author" className="mb-1 block text-xs text-stone-400">
                Author(s) <span className="text-stone-400">(comma-separated)</span>
              </label>
              <ClearableInput
                id="book-edit-author"
                name="author"
                type="text"
                value={formAuthor}
                onChange={(e) => setFormAuthor(e.target.value)}
                onClear={() => setFormAuthor('')}
                clearLabel="Clear authors"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-narrator" className="mb-1 block text-xs text-stone-400">
                Narrator(s) <span className="text-stone-400">(comma-separated)</span>
              </label>
              <ClearableInput
                id="book-edit-narrator"
                name="narrator"
                type="text"
                value={formNarrator}
                onChange={(e) => setFormNarrator(e.target.value)}
                onClear={() => setFormNarrator('')}
                clearLabel="Clear narrators"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-publisher" className="mb-1 block text-xs text-stone-400">
                Publisher
              </label>
              <ClearableInput
                id="book-edit-publisher"
                name="publisher"
                type="text"
                value={formPublisher}
                onChange={(e) => setFormPublisher(e.target.value)}
                onClear={() => setFormPublisher('')}
                clearLabel="Clear publisher"
                placeholder="e.g. Podium Audio"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-language" className="mb-1 block text-xs text-stone-400">
                Language
              </label>
              <ClearableInput
                id="book-edit-language"
                name="language"
                type="text"
                value={formLanguage}
                onChange={(e) => setFormLanguage(e.target.value)}
                onClear={() => setFormLanguage('')}
                clearLabel="Clear language"
                placeholder="e.g. English"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-published-date" className="mb-1 block text-xs text-stone-400">
                Published Date <span className="text-stone-400">(YYYY-MM-DD)</span>
              </label>
              <DateInput
                id="book-published-date"
                name="publishedDate"
                value={formPublishedDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormPublishedDate(val);
                  const yr = val.match(/^(\d{4})/)?.[1];
                  if (yr) setFormYear(yr);
                }}
                className="min-h-[38px] w-full rounded-lg border border-stone-700 bg-stone-950 py-2 pl-3 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-year" className="mb-1 block text-xs text-stone-400">
                Published Year
              </label>
              <ClearableInput
                id="book-edit-year"
                name="publishedYear"
                type="number"
                min={1000}
                max={2999}
                value={formYear}
                onChange={(e) => setFormYear(e.target.value)}
                onClear={() => setFormYear('')}
                clearLabel="Clear published year"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-genres" className="mb-1 block text-xs text-stone-400">
                Genres <span className="text-stone-400">(; or , separated)</span>
              </label>
              <ClearableInput
                id="book-edit-genres"
                name="genres"
                type="text"
                value={formGenres}
                onChange={(e) => setFormGenres(e.target.value)}
                onClear={() => setFormGenres('')}
                clearLabel="Clear genres"
                placeholder="e.g. Fantasy, LitRPG"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-tags" className="mb-1 block text-xs text-stone-400">
                Tags <span className="text-stone-400">(; or , separated)</span>
              </label>
              <ClearableInput
                id="book-edit-tags"
                name="tags"
                type="text"
                value={formTags}
                onChange={(e) => setFormTags(e.target.value)}
                onClear={() => setFormTags('')}
                clearLabel="Clear tags"
                placeholder="e.g. Favorites, Progression"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-asin" className="mb-1 block text-xs text-stone-400">
                ASIN
              </label>
              <ClearableInput
                id="book-edit-asin"
                name="asin"
                type="text"
                value={formAsin}
                onChange={(e) => setFormAsin(e.target.value)}
                onClear={() => setFormAsin('')}
                clearLabel="Clear ASIN"
                placeholder="e.g. B0C1234567"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label htmlFor="book-edit-isbn" className="mb-1 block text-xs text-stone-400">
                ISBN
              </label>
              <ClearableInput
                id="book-edit-isbn"
                name="isbn"
                type="text"
                value={formIsbn}
                onChange={(e) => setFormIsbn(e.target.value)}
                onClear={() => setFormIsbn('')}
                clearLabel="Clear ISBN"
                placeholder="e.g. 9781234567890"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="book-explicit"
                name="explicit"
                type="checkbox"
                checked={formExplicit}
                onChange={(e) => setFormExplicit(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Explicit
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="book-abridged"
                name="abridged"
                type="checkbox"
                checked={formAbridged}
                onChange={(e) => setFormAbridged(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Abridged
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="book-dramatized"
                name="dramatized"
                type="checkbox"
                checked={formDramatized}
                onChange={(e) => setFormDramatized(e.target.checked)}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Dramatized
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <label className="text-xs text-stone-400">Series</label>
                {formSeriesRows.length > 1 && (
                  <span className="text-[11px] text-stone-500">
                    Drag to reorder · First is primary
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  setFormSeriesRows((prev) => [
                    ...prev,
                    { id: createSeriesRowId(), name: '', sequence: '' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500/20"
              >
                <Plus className="h-3 w-3" />
                Add Series
              </button>
            </div>
            {formSeriesRows.length === 0 ? (
              <p className="text-xs text-stone-600">Standalone book (no series assigned).</p>
            ) : (
              <SortableListContext
                items={seriesRowIds}
                disabled={savingMeta || formSeriesRows.length < 2}
                onReorder={(fromIndex, toIndex) =>
                  setFormSeriesRows((prev) => arrayMove(prev, fromIndex, toIndex))
                }
                onDragActiveChange={setDraggingSeries}
              >
                <div className="space-y-2">
                  {formSeriesRows.map((row, idx) => (
                    <SortableRow
                      key={row.id}
                      id={row.id}
                      disabled={savingMeta || formSeriesRows.length < 2}
                    >
                      {(sortable) => (
                        <div
                          ref={sortable.setNodeRef}
                          style={sortable.style}
                          className={`flex items-center gap-2 rounded-lg transition-shadow ${
                            sortable.isDragging
                              ? 'bg-stone-900/95 ring-1 ring-amber-500/40 shadow-lg'
                              : ''
                          }`}
                        >
                          {formSeriesRows.length > 1 && (
                            <SortableDragHandle
                              label={`Reorder series ${row.name.trim() || `#${idx + 1}`}`}
                              disabled={savingMeta}
                              activatorRef={sortable.setActivatorNodeRef}
                              handleProps={sortable.handleProps}
                            />
                          )}
                          <ClearableInput
                            id={`book-edit-series-name-${idx}`}
                            name={`seriesName-${idx}`}
                            aria-label={`Series ${idx + 1} name`}
                            type="text"
                            clearSize="sm"
                            wrapperClassName="flex-1"
                            placeholder="Series name"
                            value={row.name}
                            onChange={(e) =>
                              setFormSeriesRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, name: e.target.value } : r
                                )
                              )
                            }
                            onClear={() =>
                              setFormSeriesRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, name: '' } : r))
                              )
                            }
                            clearLabel="Clear series name"
                            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 outline-none focus:border-amber-500"
                          />
                          <ClearableInput
                            id={`book-edit-series-seq-${idx}`}
                            name={`seriesSequence-${idx}`}
                            aria-label={`Series ${idx + 1} number`}
                            type="text"
                            clearSize="sm"
                            wrapperClassName="w-24"
                            placeholder="#"
                            value={row.sequence}
                            onChange={(e) =>
                              setFormSeriesRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, sequence: e.target.value } : r
                                )
                              )
                            }
                            onClear={() =>
                              setFormSeriesRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, sequence: '' } : r))
                              )
                            }
                            clearLabel="Clear series number"
                            className="w-full rounded-lg border border-stone-700 bg-stone-950 py-1.5 pl-2.5 text-sm text-stone-100 outline-none focus:border-amber-500"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setFormSeriesRows((prev) => prev.filter((r) => r.id !== row.id))
                            }
                            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-800 hover:text-rose-300"
                            aria-label="Remove series"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </SortableRow>
                  ))}
                </div>
              </SortableListContext>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-stone-400">Description</label>
            <LazyRichTextEditor
              value={formDescription}
              onChange={setFormDescription}
              rows={5}
              disabled={savingMeta}
              placeholder="Optional book description..."
              ariaLabel="Book description"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-stone-800 bg-stone-950/90 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingMeta}
              onClick={onCancel}
              className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingMeta || !hasChanges}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingMeta ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {savingMeta ? 'Saving…' : 'Save Metadata'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
