import {
  ArrowLeft,
  ArrowRight,
  BookDashed,
  CalendarClock,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  Mic,
  Pencil,
  SlidersHorizontal,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDownloads } from '../../context/DownloadsContext';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { usePageAmbientCover } from '../../context/PageAmbientContext';
import { usePlayerState } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  buildMissingBookExternalLinks,
  type ExternalLinkSiteId,
  readStoredAudibleRegion,
} from '../../lib/external-links';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { buildTrackedBookMissingItem } from '../../lib/series-missing';
import type { LibrarySummary, TrackedBookSummary } from '../../types/api';
import { EXTERNAL_LINK_SITE_VISUALS } from '../library/external-link-visuals';
import { RatingBadge } from '../shared/RatingBadge';
import { ConfirmModal } from '../ui/ConfirmModal';
import { ExpandableRichText } from '../ui/RichText';
import { Select, type SelectOption } from '../ui/Select';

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
  const downloads = useDownloads();
  const { customSearchLinks, searchLinksLayout } = usePlayerState();

  const targetLibraryId = book.libraryId ?? activeLibraryId;
  const paths = useMemo(() => libraryPaths(targetLibraryId), [targetLibraryId]);
  const libraryName = useMemo(
    () => libraries.find((l) => l.id === book.libraryId)?.name ?? null,
    [book.libraryId, libraries]
  );

  usePageAmbientCover(book.coverUrl, null);
  useHeaderBackAction({
    to: book.isUpcoming
      ? `${paths.books}?issue=recent_upcoming`
      : `${paths.books}?issue=missing_released`,
    label: book.isUpcoming ? 'Back to Releases' : 'Back to Missing Books',
  });

  const [coverFailed, setCoverFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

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

  useEffect(() => {
    setCoverFailed(false);
    setTitle(book.title);
    setSubtitle(book.subtitle ?? '');
    setAuthorsInput(book.authors.join(', '));
    setNarratorsInput(book.narrators.join(', '));
    setSeriesName(book.seriesName ?? '');
    setSeriesSequence(book.seriesSequence ?? '');
    setPublishedDate(book.publishedDate ?? '');
    setDescription(book.description ?? '');
    setSelectedLibraryId(book.libraryId ?? activeLibraryId ?? libraries[0]?.id ?? '');
  }, [book, activeLibraryId, libraries]);

  const missingItem = useMemo(
    () => buildTrackedBookMissingItem(book, customSearchLinks),
    [book, customSearchLinks]
  );

  const externalLinks = useMemo(
    () =>
      buildMissingBookExternalLinks(missingItem, {
        region: book.region ?? readStoredAudibleRegion(),
        seriesName: book.seriesName,
        searchLinksLayout,
      }),
    [missingItem, book.region, book.seriesName, searchLinksLayout]
  );

  const libraryOptions = useMemo<SelectOption<string>[]>(
    () => libraries.map((lib) => ({ value: lib.id, label: lib.name })),
    [libraries]
  );

  const publishedLabel = formatPublishedDate(book.publishedDate, book.publishedYear);
  const seriesLabel = book.seriesName
    ? book.seriesSequence
      ? `${book.seriesName} #${book.seriesSequence}`
      : book.seriesName
    : null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving || !downloads.isOnline) return;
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
    if (deleting || !downloads.isOnline) return;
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

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      {/* Top back bar */}
      <div className="flex items-center justify-between gap-3">
        <Link
          to={
            book.isUpcoming
              ? `${paths.books}?issue=recent_upcoming`
              : `${paths.books}?issue=missing_released`
          }
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400 transition hover:text-amber-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{book.isUpcoming ? 'Back to Releases' : 'Back to Missing Books'}</span>
        </Link>

        {isAdmin && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!downloads.isOnline}
              onClick={() => {
                setEditError(null);
                setEditing((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50"
            >
              {editing ? (
                <>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </>
              ) : (
                <>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!downloads.isOnline || deleting}
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:border-rose-400/60 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>
        )}
      </div>

      {/* Hero card */}
      <div className="theme-card-elevation relative rounded-3xl border border-dashed border-stone-800/90 bg-stone-900/65 p-5 sm:p-7">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          {/* Square cover */}
          <div className="relative mx-auto aspect-square w-48 shrink-0 overflow-hidden rounded-2xl border border-dashed border-amber-500/40 bg-stone-950/80 theme-cover-shadow sm:mx-0 sm:w-56">
            {book.coverUrl && !coverFailed ? (
              <img
                src={book.coverUrl}
                alt={book.title}
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover opacity-90"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-stone-400">
                {book.isUpcoming ? (
                  <CalendarClock className="h-10 w-10 theme-accent-2-text" aria-hidden="true" />
                ) : (
                  <BookDashed className="h-10 w-10 text-amber-400/80" aria-hidden="true" />
                )}
                <span className="text-xs">
                  {book.isUpcoming ? 'Upcoming release' : 'Tracked audiobook'}
                </span>
              </div>
            )}
            <div
              className={`pointer-events-none absolute left-2.5 top-2.5 rounded-full border bg-stone-950/85 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow ${
                book.isUpcoming
                  ? 'border-current/40 theme-accent-2-text'
                  : 'border-amber-500/40 text-amber-300'
              }`}
            >
              {book.isUpcoming ? 'Upcoming' : 'Tracked'}
            </div>
          </div>

          {/* Metadata column */}
          <div className="min-w-0 flex-1 space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-stone-700/80 bg-stone-800/80 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300">
                  Not in library
                </span>
                <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-400">
                  {book.source === 'audible'
                    ? 'Audible'
                    : book.source === 'hardcover'
                      ? 'Hardcover'
                      : 'Manual'}
                </span>
                {libraryName && (
                  <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-[10px] font-medium text-stone-300">
                    {libraryName}
                  </span>
                )}
              </div>

              <h1 className="text-2xl font-bold tracking-tight text-stone-100 sm:text-3xl">
                {book.title}
              </h1>
              {book.subtitle && <p className="text-sm text-stone-400">{book.subtitle}</p>}
            </div>

            {/* Authors, Narrators & Series */}
            <div className="space-y-1.5 text-sm text-stone-300">
              {book.authors.length > 0 && (
                <div className="flex items-center gap-2">
                  <UserRound className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                  <span>{book.authors.join(', ')}</span>
                </div>
              )}
              {book.narrators.length > 0 && (
                <div className="flex items-center gap-2 text-stone-400">
                  <Mic className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                  <span>Narrated by {book.narrators.join(', ')}</span>
                </div>
              )}
              {seriesLabel && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {book.existingSeriesId ? (
                    <Link
                      to={paths.seriesDetail(book.existingSeriesId)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{seriesLabel}</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{seriesLabel}</span>
                      </span>
                      {isAdmin && (
                        <Link
                          to={`${paths.addSeries}&q=${encodeURIComponent(book.seriesName!)}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
                        >
                          <span>Track full series</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Key stats pills */}
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-300">
              {publishedLabel && (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                  <CalendarClock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>{book.isUpcoming ? `Releases ${publishedLabel}` : publishedLabel}</span>
                </span>
              )}
              {book.durationSec && book.durationSec > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                  <Clock className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                  <span>{formatDuration(book.durationSec)}</span>
                </span>
              )}
              {book.rating != null && book.rating > 0 && (
                <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                  <RatingBadge rating={book.rating} ratingCount={book.ratingCount} compact />
                </div>
              )}
              {book.asin && (
                <span className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5 font-mono text-[11px] text-stone-400">
                  ASIN: {book.asin}
                </span>
              )}
              {book.isbn && (
                <span className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5 font-mono text-[11px] text-stone-400">
                  ISBN: {book.isbn}
                </span>
              )}
            </div>

            {/* External Search Links */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {externalLinks.map((link, idx) => {
                const siteKey: ExternalLinkSiteId =
                  link.siteId ??
                  (link.id in EXTERNAL_LINK_SITE_VISUALS
                    ? (link.id as ExternalLinkSiteId)
                    : 'custom');
                const Icon = EXTERNAL_LINK_SITE_VISUALS[siteKey].icon;
                const label =
                  link.siteId === 'audible' && idx === 0 ? 'View on Audible' : link.label;
                return (
                  <a
                    key={link.id}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={
                      idx === 0
                        ? 'inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400'
                        : 'inline-flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/90 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200'
                    }
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${idx === 0 ? '' : 'text-stone-400'}`}
                      aria-hidden="true"
                    />
                    <span>{label}</span>
                    <ExternalLink
                      className={`h-3.5 w-3.5 ${idx === 0 ? '' : 'text-stone-500'}`}
                      aria-hidden="true"
                    />
                  </a>
                );
              })}
              <Link
                to="/settings?tab=search-links"
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-xs font-medium text-stone-400 transition hover:border-stone-700 hover:bg-stone-900 hover:text-amber-200"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>Customize</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Description */}
        {book.description && !editing && (
          <div className="mt-6 border-t border-stone-800/80 pt-5">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              Description
            </h2>
            <ExpandableRichText
              content={book.description}
              resetKey={book.id}
              className="text-sm leading-relaxed text-stone-300"
            />
          </div>
        )}
      </div>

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
              <input
                id="tracked-book-edit-title"
                name="title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-subtitle" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Subtitle</span>
              <input
                id="tracked-book-edit-subtitle"
                name="subtitle"
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-authors" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Authors (comma-separated)</span>
              <input
                id="tracked-book-edit-authors"
                name="authors"
                type="text"
                value={authorsInput}
                onChange={(e) => setAuthorsInput(e.target.value)}
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-narrators" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">
                Narrators (comma-separated)
              </span>
              <input
                id="tracked-book-edit-narrators"
                name="narrators"
                type="text"
                value={narratorsInput}
                onChange={(e) => setNarratorsInput(e.target.value)}
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
              />
            </label>
            <label htmlFor="tracked-book-edit-series" className="block space-y-1">
              <span className="text-xs font-medium text-stone-300">Series Name</span>
              <input
                id="tracked-book-edit-series"
                name="seriesName"
                type="text"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                placeholder="Leave blank for standalone"
                className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label htmlFor="tracked-book-edit-sequence" className="block space-y-1">
                <span className="text-xs font-medium text-stone-300">Book #</span>
                <input
                  id="tracked-book-edit-sequence"
                  name="seriesSequence"
                  type="text"
                  value={seriesSequence}
                  onChange={(e) => setSeriesSequence(e.target.value)}
                  className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500/60"
                />
              </label>
              <label htmlFor="tracked-book-edit-date" className="block space-y-1">
                <span className="text-xs font-medium text-stone-300">Release Date</span>
                <input
                  id="tracked-book-edit-date"
                  name="publishedDate"
                  type="text"
                  value={publishedDate}
                  onChange={(e) => setPublishedDate(e.target.value)}
                  placeholder="YYYY-MM-DD"
                  className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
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
              disabled={!downloads.isOnline || saving || !title.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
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
    </div>
  );
}
