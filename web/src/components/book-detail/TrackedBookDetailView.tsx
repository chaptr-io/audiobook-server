import { Eye, EyeOff, Loader2, Pencil, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsOnline } from '../../context/DownloadsContext';
import { usePlayerShallow } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  buildMissingBookExternalLinks,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../../lib/external-links';
import { areStringListsEqual } from '../../lib/form-dirty';
import { libraryPaths } from '../../lib/library-routes';
import { buildTrackedBookMissingItem, getMissingBookUnmonitorKey } from '../../lib/series-missing';
import { useUnmonitoredMissingBooks } from '../../lib/useUnmonitoredMissingBooks';
import type { AudibleRegion, LibrarySummary, TrackedBookSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { DateInput } from '../ui/DateInput';
import { Select, type SelectOption } from '../ui/Select';
import { ToolbarMenu, ToolbarMenuSection } from '../ui/ToolbarMenu';
import { MissingBookDetailShell } from './MissingBookDetailShell';

export interface TrackedBookDetailViewProps {
  book: TrackedBookSummary;
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  isAdmin: boolean;
  onUpdated: (updated: TrackedBookSummary) => void;
  onDeleted: () => void;
}

export function TrackedBookDetailView({
  book,
  activeLibraryId,
  libraries,
  isAdmin,
  onUpdated,
  onDeleted,
}: TrackedBookDetailViewProps) {
  const navigate = useNavigate();
  const isOnline = useIsOnline();
  const { customSearchLinks, searchLinksLayout } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
  }));

  const targetLibraryId = book.libraryId ?? activeLibraryId;
  const paths = useMemo(() => libraryPaths(targetLibraryId), [targetLibraryId]);
  const assignedLibrary = useMemo(
    () => libraries.find((l) => l.id === book.libraryId) ?? null,
    [book.libraryId, libraries]
  );

  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(
    () => book.region ?? readStoredAudibleRegion()
  );
  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks(isAdmin);

  // Edit form fields
  const [title, setTitle] = useState(book.title);
  const [subtitle, setSubtitle] = useState(book.subtitle ?? '');
  const [authorsInput, setAuthorsInput] = useState(book.authors.join(', '));
  const [narratorsInput, setNarratorsInput] = useState(book.narrators.join(', '));
  const [seriesName, setSeriesName] = useState(book.seriesName ?? '');
  const [seriesSequence, setSeriesSequence] = useState(book.seriesSequence ?? '');
  const [publishedDate, setPublishedDate] = useState(book.publishedDate ?? '');
  const [description, setDescription] = useState(book.description ?? '');
  const [selectedLibraryId, setSelectedLibraryId] = useState(
    () => book.libraryId ?? activeLibraryId ?? libraries[0]?.id ?? ''
  );

  const syncFormFromBook = useCallback(
    (source: TrackedBookSummary) => {
      setTitle(source.title);
      setSubtitle(source.subtitle ?? '');
      setAuthorsInput(source.authors.join(', '));
      setNarratorsInput(source.narrators.join(', '));
      setSeriesName(source.seriesName ?? '');
      setSeriesSequence(source.seriesSequence ?? '');
      setPublishedDate(source.publishedDate ?? '');
      setDescription(source.description ?? '');
      setSelectedLibraryId(source.libraryId ?? activeLibraryId ?? libraries[0]?.id ?? '');
    },
    [activeLibraryId, libraries]
  );

  const latestBookRef = useRef(book);
  latestBookRef.current = book;
  const syncFormFromBookRef = useRef(syncFormFromBook);
  syncFormFromBookRef.current = syncFormFromBook;
  const prevBookIdRef = useRef(book.id);

  useEffect(() => {
    if (prevBookIdRef.current !== book.id) {
      prevBookIdRef.current = book.id;
      syncFormFromBookRef.current(latestBookRef.current);
      setManageMenuOpen(false);
      setEditing(false);
      setEditError(null);
      setConfirmDeleteOpen(false);
      setAudibleRegion(latestBookRef.current.region ?? readStoredAudibleRegion());
    }
  }, [book.id]);

  const missingItem = useMemo(
    () => buildTrackedBookMissingItem(book, customSearchLinks),
    [book, customSearchLinks]
  );
  const unmonitorKey = useMemo(
    () => getMissingBookUnmonitorKey(missingItem, book.existingSeriesId),
    [missingItem, book.existingSeriesId]
  );
  const isUnmonitored = unmonitoredKeys.has(unmonitorKey);
  const isTogglingUnmonitor = togglingKey === unmonitorKey;

  const externalLinks = useMemo(
    () =>
      buildMissingBookExternalLinks(missingItem, {
        region: audibleRegion,
        seriesName: book.seriesName,
        searchLinksLayout,
      }),
    [missingItem, audibleRegion, book.seriesName, searchLinksLayout]
  );

  const libraryOptions = useMemo<SelectOption<string>[]>(
    () => libraries.map((lib) => ({ value: lib.id, label: lib.name })),
    [libraries]
  );

  const initialLibraryId = book.libraryId ?? activeLibraryId ?? libraries[0]?.id ?? '';
  const hasChanges = useMemo(() => {
    const authors = authorsInput
      .split(/[,;]+/)
      .map((a) => a.trim())
      .filter(Boolean);
    const narrators = narratorsInput
      .split(/[,;]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    return (
      title.trim() !== book.title.trim() ||
      (subtitle.trim() || null) !== (book.subtitle?.trim() || null) ||
      !areStringListsEqual(authors, book.authors) ||
      !areStringListsEqual(narrators, book.narrators) ||
      (seriesName.trim() || null) !== (book.seriesName?.trim() || null) ||
      (seriesSequence.trim() || null) !== (book.seriesSequence?.trim() || null) ||
      (publishedDate.trim() || null) !== (book.publishedDate?.trim() || null) ||
      (description.trim() || null) !== (book.description?.trim() || null) ||
      selectedLibraryId !== initialLibraryId
    );
  }, [
    authorsInput,
    book,
    description,
    initialLibraryId,
    narratorsInput,
    publishedDate,
    selectedLibraryId,
    seriesName,
    seriesSequence,
    subtitle,
    title,
  ]);

  const handleToggleEdit = () => {
    setEditError(null);
    if (!editing) {
      syncFormFromBook(book);
      setEditing(true);
    } else {
      setEditing(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving || !isOnline || !hasChanges) return;
    setSaving(true);
    setEditError(null);
    try {
      const authors = authorsInput
        .split(/[,;]+/)
        .map((a) => a.trim())
        .filter(Boolean);
      const narrators = narratorsInput
        .split(/[,;]+/)
        .map((n) => n.trim())
        .filter(Boolean);
      const updated = await api.updateTrackedBook(book.id, {
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        authors,
        narrators,
        seriesName: seriesName.trim() || null,
        seriesSequence: seriesSequence.trim() || null,
        publishedDate: publishedDate.trim() || null,
        description: description.trim() || null,
        ...(selectedLibraryId ? { libraryId: selectedLibraryId } : {}),
      });
      onUpdated(updated);
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Failed to update tracked book');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting || !isOnline) return;
    setDeleting(true);
    try {
      await api.deleteTrackedBook(book.id);
      setConfirmDeleteOpen(false);
      onDeleted();
      void navigate(
        book.isUpcoming
          ? `${paths.books}?issue=recent_upcoming`
          : `${paths.books}?issue=missing_released`,
        { replace: true }
      );
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Failed to remove tracked book');
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const backTo = book.isUpcoming
    ? `${paths.books}?issue=recent_upcoming`
    : `${paths.books}?issue=missing_released`;
  const backLabel = book.isUpcoming ? 'Back to Releases' : 'Back to Missing Books';
  const sourceLabel =
    book.source === 'audible' ? 'Audible' : book.source === 'hardcover' ? 'Hardcover' : 'Manual';

  return (
    <MissingBookDetailShell
      backTo={backTo}
      backLabel={backLabel}
      manageMenu={
        isAdmin ? (
          <ToolbarMenu
            open={manageMenuOpen}
            onOpenChange={setManageMenuOpen}
            label="Manage"
            ariaLabel="Manage tracked book"
            menuAriaLabel={`Manage ${book.title}`}
            title="Manage tracked book (Edit, Unmonitor, Remove)"
            busy={isTogglingUnmonitor || deleting}
            active={editing}
            panelClassName="w-64 max-w-[90vw]"
          >
            <ToolbarMenuSection label="Metadata & Tracking" first />
            <button
              type="button"
              role="menuitem"
              disabled={!isOnline}
              onClick={() => {
                setManageMenuOpen(false);
                handleToggleEdit();
              }}
              className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                editing
                  ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                  : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                  editing
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                    : 'bg-stone-800 text-stone-300 ring-stone-700/80'
                }`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate text-xs font-medium transition ${
                    editing ? 'text-amber-200' : 'text-stone-100 group-hover:text-amber-200'
                  }`}
                >
                  {editing ? 'Close Editor' : 'Edit Metadata'}
                </span>
                <span className="block truncate text-[11px] text-stone-400">
                  {editing
                    ? 'Close the inline metadata editor'
                    : 'Edit title, authors, series, and release date'}
                </span>
              </span>
              {editing && (
                <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                  Open
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={!isOnline || isTogglingUnmonitor}
              onClick={() => {
                setManageMenuOpen(false);
                void toggleUnmonitor(missingItem, {
                  seriesId: book.existingSeriesId,
                  seriesName: book.seriesName,
                });
              }}
              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                  isUnmonitored
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                    : 'bg-stone-800 text-stone-300 ring-stone-700/80'
                }`}
              >
                {isTogglingUnmonitor ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isUnmonitored ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                  {isUnmonitored ? 'Re-monitor' : 'Unmonitor'}
                </span>
                <span className="block truncate text-[11px] text-stone-400">
                  {isUnmonitored
                    ? 'Show again in missing & upcoming lists'
                    : 'Hide from missing & upcoming lists'}
                </span>
              </span>
            </button>

            <ToolbarMenuSection label="Danger Zone" danger />
            <button
              type="button"
              role="menuitem"
              disabled={!isOnline || deleting}
              onClick={() => {
                setManageMenuOpen(false);
                setConfirmDeleteOpen(true);
              }}
              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-400 ring-1 ring-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200">
                  Remove Tracked Book
                </span>
                <span className="block truncate text-[11px] text-stone-400">
                  Stop tracking this audiobook
                </span>
              </span>
            </button>
          </ToolbarMenu>
        ) : undefined
      }
      title={book.title}
      subtitle={book.subtitle}
      coverUrl={book.coverUrl}
      coverBadgeLabel={isUnmonitored ? 'Unmonitored' : book.isUpcoming ? 'Upcoming' : 'Tracked'}
      coverBadgeTone={isUnmonitored ? 'muted' : book.isUpcoming ? 'accent2' : 'amber'}
      coverFallbackLabel={book.isUpcoming ? 'Upcoming release' : 'Tracked audiobook'}
      isUpcoming={book.isUpcoming}
      sourceLabel={sourceLabel}
      libraries={
        assignedLibrary
          ? [{ id: assignedLibrary.id, name: assignedLibrary.name, icon: assignedLibrary.icon }]
          : []
      }
      authors={book.authors.map((name) => ({ id: null, name }))}
      narrators={book.narrators}
      series={
        book.seriesName
          ? [
              {
                id: book.existingSeriesId,
                name: book.seriesName,
                sequence: book.seriesSequence,
                libraryId: targetLibraryId,
              },
            ]
          : []
      }
      publishedDate={book.publishedDate}
      publishedYear={book.publishedYear}
      durationSec={book.durationSec}
      rating={book.rating}
      ratingCount={book.ratingCount}
      asin={book.asin}
      isbn={book.isbn}
      region={audibleRegion}
      onRegionChange={handleAudibleRegionChange}
      externalLinks={externalLinks}
      customSearchLinks={customSearchLinks}
      description={book.description}
      descriptionResetKey={book.id}
      hideDescription={editing}
      activeLibraryId={targetLibraryId}
      isAdmin={isAdmin}
    >
      {/* Admin Edit Form */}
      {isAdmin && editing && (
        <form
          onSubmit={handleSave}
          className="theme-card-elevation relative space-y-4 rounded-2xl border border-stone-800 bg-stone-900/75 p-5"
        >
          <h2 className="text-sm font-semibold text-stone-100">Edit Tracked Book</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="tracked-book-edit-title" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Title *</span>
              <ClearableInput
                id="tracked-book-edit-title"
                name="title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onClear={() => setTitle('')}
                clearLabel="Clear title"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-subtitle" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Subtitle</span>
              <ClearableInput
                id="tracked-book-edit-subtitle"
                name="subtitle"
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                onClear={() => setSubtitle('')}
                clearLabel="Clear subtitle"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-authors" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Authors (comma-separated)</span>
              <ClearableInput
                id="tracked-book-edit-authors"
                name="authors"
                type="text"
                value={authorsInput}
                onChange={(e) => setAuthorsInput(e.target.value)}
                onClear={() => setAuthorsInput('')}
                clearLabel="Clear authors"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-narrators" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">
                Narrators (comma-separated)
              </span>
              <ClearableInput
                id="tracked-book-edit-narrators"
                name="narrators"
                type="text"
                value={narratorsInput}
                onChange={(e) => setNarratorsInput(e.target.value)}
                onClear={() => setNarratorsInput('')}
                clearLabel="Clear narrators"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-series" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Series Name</span>
              <ClearableInput
                id="tracked-book-edit-series"
                name="seriesName"
                type="text"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                onClear={() => setSeriesName('')}
                clearLabel="Clear series name"
                placeholder="Leave blank for standalone"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label htmlFor="tracked-book-edit-sequence" className="block space-y-1">
                <span className="text-xs font-medium text-stone-300">Book #</span>
                <ClearableInput
                  id="tracked-book-edit-sequence"
                  name="seriesSequence"
                  type="text"
                  value={seriesSequence}
                  onChange={(e) => setSeriesSequence(e.target.value)}
                  onClear={() => setSeriesSequence('')}
                  clearLabel="Clear book number"
                  className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
                />
              </label>
              <label htmlFor="tracked-book-edit-date" className="block space-y-1">
                <span className="text-xs font-medium text-stone-300">Release Date</span>
                <DateInput
                  id="tracked-book-edit-date"
                  name="publishedDate"
                  value={publishedDate}
                  onChange={(e) => setPublishedDate(e.target.value)}
                  className="min-h-[38px] w-full rounded-xl border border-stone-800 bg-stone-950/80 py-2 pl-3 text-sm text-stone-100 outline-none focus:border-amber-500/60"
                />
              </label>
            </div>
            {libraries.length > 1 && (
              <div className="space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-stone-300">Target Library</span>
                <Select
                  id="tracked-book-edit-library"
                  ariaLabel="Target library for tracked book"
                  size="sm"
                  placeholder="Select library..."
                  options={libraryOptions}
                  value={selectedLibraryId}
                  onChange={setSelectedLibraryId}
                />
              </div>
            )}
            <label
              htmlFor="tracked-book-edit-description"
              className="block space-y-1 sm:col-span-2"
            >
              <span className="text-xs font-medium text-stone-300">Description</span>
              <textarea
                id="tracked-book-edit-description"
                name="description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
          </div>
          {editError && <p className="text-xs text-rose-400">{editError}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isOnline || saving || !title.trim() || !hasChanges}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>Save Changes</span>
            </button>
          </div>
        </form>
      )}

      {editError && !editing && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          {editError}
        </div>
      )}

      {confirmDeleteOpen && (
        <ConfirmModal
          title="Remove Tracked Book?"
          message={`Stop tracking "${book.title}"?`}
          confirmLabel="Remove Tracked Book"
          confirmingLabel="Removing…"
          tone="danger"
          busy={deleting}
          onClose={() => setConfirmDeleteOpen(false)}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
    </MissingBookDetailShell>
  );
}
