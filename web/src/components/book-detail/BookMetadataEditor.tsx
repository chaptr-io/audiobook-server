import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import {
  type CSSProperties,
  type FocusEvent,
  type FormEvent,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ApiError, api } from '../../lib/api';
import { formatDelimitedList, parseDelimitedList } from '../../lib/format';
import type { BookDetail, BookSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { DateInput } from '../ui/DateInput';
import { LazyRichTextEditor } from '../ui/LazyRichTextEditor';

interface BookMetadataEditorProps {
  detail: BookDetail;
  stickyHeaderHeight: number;
  formRef?: Ref<HTMLFormElement>;
  onCancel: () => void;
  onSaved: (book: BookSummary, sidecarWritten: boolean) => void;
  onStatusMsg: (msg: string | null) => void;
}

export function BookMetadataEditor({
  detail,
  stickyHeaderHeight,
  formRef,
  onCancel,
  onSaved,
  onStatusMsg,
}: BookMetadataEditorProps) {
  const [formTitle, setFormTitle] = useState(detail.title);
  const [formSubtitle, setFormSubtitle] = useState(detail.subtitle ?? '');
  const [formAuthor, setFormAuthor] = useState(detail.author ?? '');
  const [formNarrator, setFormNarrator] = useState(detail.narrator ?? '');
  const [formPublisher, setFormPublisher] = useState(detail.publisher ?? '');
  const [formSeriesRows, setFormSeriesRows] = useState<Array<{ name: string; sequence: string }>>(
    () =>
      detail.seriesList.length > 0
        ? detail.seriesList.map((s) => ({ name: s.name, sequence: s.sequence ?? '' }))
        : detail.series
          ? [{ name: detail.series, sequence: detail.seriesIndex ?? '' }]
          : []
  );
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
  const [writeSidecar, setWriteSidecar] = useState(true);
  const [savingMeta, setSavingMeta] = useState(false);
  const internalFormRef = useRef<HTMLFormElement | null>(null);
  const saveBarRef = useRef<HTMLDivElement | null>(null);
  const [saveBarHeight, setSaveBarHeight] = useState(0);

  const setMergedFormRef = useCallback(
    (node: HTMLFormElement | null) => {
      internalFormRef.current = node;
      if (typeof formRef === 'function') {
        formRef(node);
      } else if (formRef && typeof formRef === 'object') {
        (formRef as { current: HTMLFormElement | null }).current = node;
      }
    },
    [formRef]
  );

  useEffect(() => {
    const bar = saveBarRef.current;
    if (!bar) return;
    const updateHeight = () => {
      setSaveBarHeight(bar.getBoundingClientRect().height);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const scrollTimersRef = useRef<number[]>([]);

  const clearScrollTimers = useCallback(() => {
    for (const id of scrollTimersRef.current) {
      window.clearTimeout(id);
    }
    scrollTimersRef.current = [];
  }, []);

  useEffect(() => clearScrollTimers, [clearScrollTimers]);

  const ensureFieldNotObscured = useCallback((el: HTMLElement | null) => {
    if (!el || !internalFormRef.current?.contains(el)) return;
    if (saveBarRef.current?.contains(el)) return;
    const isEditableField =
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable;
    if (!isEditableField) return;
    const saveBarBottom = saveBarRef.current?.getBoundingClientRect().bottom ?? 0;
    const rect = el.getBoundingClientRect();
    const minTop = saveBarBottom + 28;
    if (saveBarBottom > 0 && rect.top < minTop) {
      window.scrollBy({ top: rect.top - minTop, behavior: 'smooth' });
    }
  }, []);

  const scheduleEnsureVisible = useCallback(
    (el: HTMLElement) => {
      clearScrollTimers();
      requestAnimationFrame(() => ensureFieldNotObscured(el));
      for (const delayMs of [150, 350]) {
        scrollTimersRef.current.push(
          window.setTimeout(() => {
            if (document.activeElement === el) {
              ensureFieldNotObscured(el);
            }
          }, delayMs)
        );
      }
    },
    [clearScrollTimers, ensureFieldNotObscured]
  );

  useEffect(() => {
    const handleViewportResize = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && internalFormRef.current?.contains(active)) {
        scheduleEnsureVisible(active);
      }
    };
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleViewportResize);
    window.addEventListener('resize', handleViewportResize);
    return () => {
      vv?.removeEventListener('resize', handleViewportResize);
      window.removeEventListener('resize', handleViewportResize);
    };
  }, [scheduleEnsureVisible]);

  const handleFormFocusCapture = useCallback(
    (e: FocusEvent<HTMLFormElement>) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      scheduleEnsureVisible(target);
    },
    [scheduleEnsureVisible]
  );

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault();
    setSavingMeta(true);
    onStatusMsg(null);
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
        writeSidecar,
      });
      onSaved(res.book, Boolean(res.sidecarWritten));
    } catch (err) {
      onStatusMsg(err instanceof ApiError ? err.message : 'Failed to save metadata');
    } finally {
      setSavingMeta(false);
    }
  };

  const fieldScrollMarginTop = `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + ${saveBarHeight}px + 2rem)`;

  return (
    <form
      ref={setMergedFormRef}
      style={
        {
          scrollMarginTop: `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + 1rem)`,
          '--editor-field-scroll-mt': fieldScrollMarginTop,
        } as CSSProperties
      }
      onSubmit={handleSaveMetadata}
      onFocusCapture={handleFormFocusCapture}
      className="space-y-4 rounded-2xl border border-stone-800 bg-stone-900/60 p-5 [&_input]:scroll-mt-[var(--editor-field-scroll-mt)] [&_input]:scroll-mb-6 [&_select]:scroll-mt-[var(--editor-field-scroll-mt)] [&_textarea]:scroll-mt-[var(--editor-field-scroll-mt)] [&_textarea]:scroll-mb-6 [&_[contenteditable]]:scroll-mt-[var(--editor-field-scroll-mt)]"
    >
      <div
        ref={saveBarRef}
        className="sticky z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-stone-950/95 px-3 py-2 theme-toolbar-shadow backdrop-blur-md sm:px-4 sm:py-2.5"
        style={{
          top: `calc(var(--app-sticky-top, 65px) + ${stickyHeaderHeight}px + 0.5rem)`,
        }}
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
          <input
            id="book-edit-write-sidecar"
            name="writeSidecar"
            type="checkbox"
            checked={writeSidecar}
            onChange={(e) => setWriteSidecar(e.target.checked)}
            className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
          />
          Also save sidecar <code className="text-amber-300">metadata.json</code>
        </label>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs text-stone-300 hover:bg-stone-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={savingMeta}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-60"
          >
            {savingMeta ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save Metadata
          </button>
        </div>
      </div>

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
          <label className="text-xs text-stone-400">Series</label>
          <button
            type="button"
            onClick={() => setFormSeriesRows((prev) => [...prev, { name: '', sequence: '' }])}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500/20"
          >
            <Plus className="h-3 w-3" />
            Add Series
          </button>
        </div>
        {formSeriesRows.length === 0 ? (
          <p className="text-xs text-stone-600">Standalone book (no series assigned).</p>
        ) : (
          <div className="space-y-2">
            {formSeriesRows.map((row, idx) => (
              <div key={idx} className="flex items-center gap-2">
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
                      prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                    )
                  }
                  onClear={() =>
                    setFormSeriesRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, name: '' } : r))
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
                      prev.map((r, i) => (i === idx ? { ...r, sequence: e.target.value } : r))
                    )
                  }
                  onClear={() =>
                    setFormSeriesRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, sequence: '' } : r))
                    )
                  }
                  clearLabel="Clear series number"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 py-1.5 pl-2.5 text-sm text-stone-100 outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setFormSeriesRows((prev) => prev.filter((_, i) => i !== idx))}
                  className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-800 hover:text-rose-300"
                  aria-label="Remove series"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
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
    </form>
  );
}
