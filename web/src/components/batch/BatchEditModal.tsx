import { Loader2, Pencil, Save, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { parseDelimitedList } from '../../lib/format';
import type { BatchListMode, BatchMetadataFieldsInput, BookSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface BatchEditModalProps {
  books: BookSummary[];
  onClose: () => void;
  onSaved: (updated: BookSummary[], sidecarsWritten: number) => void;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const MODE_LABELS: Record<BatchListMode, string> = {
  replace: 'Replace',
  add: 'Add',
  remove: 'Remove',
};

export function BatchEditModal({ books, onClose, onSaved }: BatchEditModalProps) {
  const [enableAuthors, setEnableAuthors] = useState(false);
  const [authorsMode, setAuthorsMode] = useState<BatchListMode>('replace');
  const [authorsText, setAuthorsText] = useState('');

  const [enableNarrators, setEnableNarrators] = useState(false);
  const [narratorsMode, setNarratorsMode] = useState<BatchListMode>('replace');
  const [narratorsText, setNarratorsText] = useState('');

  const [enableSeries, setEnableSeries] = useState(false);
  const [seriesMode, setSeriesMode] = useState<BatchListMode>('replace');
  const [seriesName, setSeriesName] = useState('');

  const [enablePublisher, setEnablePublisher] = useState(false);
  const [publisher, setPublisher] = useState('');

  const [enableYear, setEnableYear] = useState(false);
  const [publishedYear, setPublishedYear] = useState('');

  const [enableLanguage, setEnableLanguage] = useState(false);
  const [language, setLanguage] = useState('');

  const [enableGenres, setEnableGenres] = useState(false);
  const [genresMode, setGenresMode] = useState<BatchListMode>('add');
  const [genresText, setGenresText] = useState('');

  const [enableTags, setEnableTags] = useState(false);
  const [tagsMode, setTagsMode] = useState<BatchListMode>('add');
  const [tagsText, setTagsText] = useState('');

  const [enableExplicit, setEnableExplicit] = useState(false);
  const [explicit, setExplicit] = useState(false);

  const [enableAbridged, setEnableAbridged] = useState(false);
  const [abridged, setAbridged] = useState(false);

  const [enableDramatized, setEnableDramatized] = useState(false);
  const [dramatized, setDramatized] = useState(false);

  const [writeSidecar, setWriteSidecar] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabledCount = [
    enableAuthors,
    enableNarrators,
    enableSeries,
    enablePublisher,
    enableYear,
    enableLanguage,
    enableGenres,
    enableTags,
    enableExplicit,
    enableAbridged,
    enableDramatized,
  ].filter(Boolean).length;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (enabledCount === 0) return;

    const fields: BatchMetadataFieldsInput = {};
    if (enableAuthors) {
      fields.authors = { mode: authorsMode, values: splitCsv(authorsText) };
    }
    if (enableNarrators) {
      fields.narrators = { mode: narratorsMode, values: splitCsv(narratorsText) };
    }
    if (enableSeries) {
      fields.series = { mode: seriesMode, name: seriesName.trim() || null };
    }
    if (enablePublisher) {
      fields.publisher = publisher.trim() || null;
    }
    if (enableYear) {
      const trimmed = publishedYear.trim();
      if (trimmed === '') {
        fields.publishedYear = null;
      } else {
        const parsed = Number.parseInt(trimmed, 10);
        if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 2999) {
          setError(
            'Published year must be a 4-digit year between 1000 and 2999 (or blank to clear).'
          );
          return;
        }
        fields.publishedYear = parsed;
      }
    }
    if (enableLanguage) {
      fields.language = language.trim() || null;
    }
    if (enableGenres) {
      fields.genres = { mode: genresMode, values: parseDelimitedList(genresText) };
    }
    if (enableTags) {
      fields.tags = { mode: tagsMode, values: parseDelimitedList(tagsText) };
    }
    if (enableExplicit) {
      fields.explicit = explicit;
    }
    if (enableAbridged) {
      fields.abridged = abridged;
    }
    if (enableDramatized) {
      fields.dramatized = dramatized;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await api.batchUpdateMetadata(
        books.map((b) => b.id),
        fields,
        writeSidecar
      );
      onSaved(res.items, res.sidecarsWritten);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to batch update metadata');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={saving}
      ariaLabel={`Batch Edit Metadata (${books.length} ${books.length === 1 ? 'book' : 'books'})`}
      panelClassName="max-w-2xl rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Pencil className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-stone-100">
              Batch Edit Metadata ({books.length} {books.length === 1 ? 'book' : 'books'})
            </h2>
            <p className="text-xs text-stone-400">
              Check the boxes for fields you want to update. Unchecked fields stay untouched.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          aria-label="Close modal"
          className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Authors */}
          <FieldRow
            checked={enableAuthors}
            onToggle={setEnableAuthors}
            label="Authors"
            mode={authorsMode}
            onModeChange={setAuthorsMode}
          >
            <ClearableInput
              id="batch-edit-authors"
              name="authors"
              aria-label="Authors"
              type="text"
              disabled={!enableAuthors}
              value={authorsText}
              onChange={(e) => setAuthorsText(e.target.value)}
              onClear={() => setAuthorsText('')}
              clearLabel="Clear authors"
              placeholder="Comma-separated (e.g. L. M. Kerr, Co-Author)"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
            />
          </FieldRow>

          {/* Narrators */}
          <FieldRow
            checked={enableNarrators}
            onToggle={setEnableNarrators}
            label="Narrators"
            mode={narratorsMode}
            onModeChange={setNarratorsMode}
          >
            <ClearableInput
              id="batch-edit-narrators"
              name="narrators"
              aria-label="Narrators"
              type="text"
              disabled={!enableNarrators}
              value={narratorsText}
              onChange={(e) => setNarratorsText(e.target.value)}
              onClear={() => setNarratorsText('')}
              clearLabel="Clear narrators"
              placeholder="Comma-separated (e.g. Adam Verner)"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
            />
          </FieldRow>

          {/* Series */}
          <FieldRow
            checked={enableSeries}
            onToggle={setEnableSeries}
            label="Series"
            hint="Replace keeps each book's existing # sequence"
            mode={seriesMode}
            onModeChange={setSeriesMode}
          >
            <ClearableInput
              id="batch-edit-series"
              name="series"
              aria-label="Series"
              type="text"
              disabled={!enableSeries}
              value={seriesName}
              onChange={(e) => setSeriesName(e.target.value)}
              onClear={() => setSeriesName('')}
              clearLabel="Clear series"
              placeholder="Series name (leave blank with Replace to clear)"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
            />
          </FieldRow>

          {/* Publisher + Year + Language */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FieldRow checked={enablePublisher} onToggle={setEnablePublisher} label="Publisher">
              <ClearableInput
                id="batch-edit-publisher"
                name="publisher"
                aria-label="Publisher"
                type="text"
                disabled={!enablePublisher}
                value={publisher}
                onChange={(e) => setPublisher(e.target.value)}
                onClear={() => setPublisher('')}
                clearLabel="Clear publisher"
                placeholder="Publisher"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
              />
            </FieldRow>

            <FieldRow checked={enableYear} onToggle={setEnableYear} label="Published Year">
              <ClearableInput
                id="batch-edit-year"
                name="publishedYear"
                aria-label="Published year"
                type="text"
                inputMode="numeric"
                disabled={!enableYear}
                value={publishedYear}
                onChange={(e) => setPublishedYear(e.target.value)}
                onClear={() => setPublishedYear('')}
                clearLabel="Clear published year"
                placeholder="e.g. 2024"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
              />
            </FieldRow>

            <FieldRow checked={enableLanguage} onToggle={setEnableLanguage} label="Language">
              <ClearableInput
                id="batch-edit-language"
                name="language"
                aria-label="Language"
                type="text"
                disabled={!enableLanguage}
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                onClear={() => setLanguage('')}
                clearLabel="Clear language"
                placeholder="e.g. English"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
              />
            </FieldRow>
          </div>

          {/* Genres */}
          <FieldRow
            checked={enableGenres}
            onToggle={setEnableGenres}
            label="Genres"
            mode={genresMode}
            onModeChange={setGenresMode}
          >
            <ClearableInput
              id="batch-edit-genres"
              name="genres"
              aria-label="Genres"
              type="text"
              disabled={!enableGenres}
              value={genresText}
              onChange={(e) => setGenresText(e.target.value)}
              onClear={() => setGenresText('')}
              clearLabel="Clear genres"
              placeholder="Comma-separated (e.g. Sci-Fi, LitRPG, Fantasy)"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
            />
          </FieldRow>

          {/* Tags */}
          <FieldRow
            checked={enableTags}
            onToggle={setEnableTags}
            label="Tags"
            mode={tagsMode}
            onModeChange={setTagsMode}
          >
            <ClearableInput
              id="batch-edit-tags"
              name="tags"
              aria-label="Tags"
              type="text"
              disabled={!enableTags}
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              onClear={() => setTagsText('')}
              clearLabel="Clear tags"
              placeholder="Comma-separated tags"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500 disabled:opacity-40"
            />
          </FieldRow>

          {/* Explicit, Abridged & Dramatized */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FieldRow checked={enableExplicit} onToggle={setEnableExplicit} label="Explicit">
              <Select
                id="batch-edit-explicit"
                disabled={!enableExplicit}
                value={explicit ? 'true' : 'false'}
                onChange={(v) => setExplicit(v === 'true')}
                size="md"
                className="w-full"
                triggerClassName="rounded-lg disabled:opacity-40"
                options={[
                  { value: 'false', label: 'No' },
                  { value: 'true', label: 'Yes (Explicit)' },
                ]}
              />
            </FieldRow>

            <FieldRow checked={enableAbridged} onToggle={setEnableAbridged} label="Abridged">
              <Select
                id="batch-edit-abridged"
                disabled={!enableAbridged}
                value={abridged ? 'true' : 'false'}
                onChange={(v) => setAbridged(v === 'true')}
                size="md"
                className="w-full"
                triggerClassName="rounded-lg disabled:opacity-40"
                options={[
                  { value: 'false', label: 'Unabridged' },
                  { value: 'true', label: 'Abridged' },
                ]}
              />
            </FieldRow>

            <FieldRow checked={enableDramatized} onToggle={setEnableDramatized} label="Dramatized">
              <Select
                id="batch-edit-dramatized"
                disabled={!enableDramatized}
                value={dramatized ? 'true' : 'false'}
                onChange={(v) => setDramatized(v === 'true')}
                size="md"
                className="w-full"
                triggerClassName="rounded-lg disabled:opacity-40"
                options={[
                  { value: 'false', label: 'Standard' },
                  { value: 'true', label: 'Dramatized' },
                ]}
              />
            </FieldRow>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-300">
            <input
              id="batch-edit-write-sidecar"
              name="writeSidecar"
              type="checkbox"
              checked={writeSidecar}
              onChange={(e) => setWriteSidecar(e.target.checked)}
              className="h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
            />
            Write sidecar <code className="text-stone-400">metadata.json</code>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || enabledCount === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Apply {enabledCount > 0 ? `${enabledCount} ` : ''}
              {enabledCount === 1 ? 'Change' : 'Changes'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function FieldRow({
  checked,
  onToggle,
  label,
  hint,
  mode,
  onModeChange,
  children,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  label: string;
  hint?: string;
  mode?: BatchListMode;
  onModeChange?: (mode: BatchListMode) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border p-3 transition ${
        checked ? 'border-amber-500/40 bg-stone-950/60' : 'border-stone-800/80 bg-stone-950/25'
      }`}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-200">
          <input
            id={`batch-edit-toggle-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
            name={`enable_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`}
            type="checkbox"
            checked={checked}
            onChange={(e) => onToggle(e.target.checked)}
            className="h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
          />
          <span>{label}</span>
          {hint && <span className="font-normal text-stone-500">({hint})</span>}
        </label>

        {mode && onModeChange && (
          <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5 text-[11px]">
            {(['replace', 'add', 'remove'] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={!checked}
                onClick={() => onModeChange(m)}
                className={`rounded-md px-2 py-0.5 font-medium transition disabled:opacity-40 ${
                  mode === m ? 'bg-amber-500 text-stone-950' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
