import { lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
const MissingBookDetailPage = lazy(() =>
  import('../../pages/MissingBookDetailPage').then((m) => ({ default: m.MissingBookDetailPage }))
);
const MissingSeriesDetailPage = lazy(() =>
  import('../../pages/MissingSeriesDetailPage').then((m) => ({
    default: m.MissingSeriesDetailPage,
  }))
);
import type { PlayerStateContextValue } from '../../context/PlayerContext';
import { WEB_APP_VERSION } from '../../lib/app-version';
import type { ConvertTarget } from '../../lib/convert-route';
import { libraryPaths } from '../../lib/library-routes';
import type { OrganizeTarget } from '../../lib/organize-route';
import {
  loadAddSeriesPage,
  loadAdminPage,
  loadAuthorDetailPage,
  loadAuthorsPage,
  loadBookDetailPage,
  loadBrowseViews,
  loadChangelogPage,
  loadDownloadsPage,
  loadHistoryPage,
  loadInboxPage,
  loadIssuesPage,
  loadLibraryPage,
  loadNarratorDetailPage,
  loadNarratorsPage,
  loadNotesPage,
  loadSearchResultsPage,
  loadSettingsPage,
  loadStatsPage,
  loadThemesPage,
} from '../../lib/route-preload';
import type {
  AndroidApkInfo,
  AudibleRegion,
  AuthorSummary,
  BatchJob,
  BookSummary,
  BookWithMissingTracks,
  EmbedJob,
  LibrarySummary,
  MissingBookSummary,
  NarratorSummary,
  Progress,
  SeriesSummary,
  TrackedBookSummary,
  User,
} from '../../types/api';
import type { PreparedInboxUploadFile } from '../admin/InboxUploadModal';
import type { SelectionBatchActions } from '../batch/SelectionManageMenu';
import type { BookSelectionProps } from '../library/BrowseViews';
import type { EmbedSeriesTarget, ManualMatchTarget, QuickMatchTarget } from './WorkspaceModals';

const LibraryPage = lazy(() => loadLibraryPage().then((m) => ({ default: m.LibraryPage })));
const NarratorDetailView = lazy(() =>
  loadNarratorDetailPage().then((m) => ({ default: m.NarratorDetailView }))
);
const NarratorsGridView = lazy(() =>
  loadNarratorsPage().then((m) => ({ default: m.NarratorsGridView }))
);
const SeriesDetailView = lazy(() =>
  loadBrowseViews().then((m) => ({ default: m.SeriesDetailView }))
);
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));
const ThemesPage = lazy(() => loadThemesPage().then((m) => ({ default: m.ThemesPage })));
const AuthorDetailPage = lazy(() =>
  loadAuthorDetailPage().then((m) => ({ default: m.AuthorDetailPage }))
);
const AuthorsPage = lazy(() => loadAuthorsPage().then((m) => ({ default: m.AuthorsPage })));
const BookDetailPage = lazy(() =>
  loadBookDetailPage().then((m) => ({ default: m.BookDetailPage }))
);
const BookMatchPage = lazy(() =>
  import('../../pages/BookMatchPage').then((m) => ({ default: m.BookMatchPage }))
);
const EbookReaderPage = lazy(() =>
  import('../../pages/EbookReaderPage').then((m) => ({ default: m.EbookReaderPage }))
);
const ChangelogPage = lazy(() => loadChangelogPage().then((m) => ({ default: m.ChangelogPage })));
const NotesPage = lazy(() => loadNotesPage().then((m) => ({ default: m.NotesPage })));
const DownloadsPage = lazy(() => loadDownloadsPage().then((m) => ({ default: m.DownloadsPage })));
const IssuesPage = lazy(() => loadIssuesPage().then((m) => ({ default: m.IssuesPage })));
const InboxPage = lazy(() => loadInboxPage().then((m) => ({ default: m.InboxPage })));
const HistoryPage = lazy(() => loadHistoryPage().then((m) => ({ default: m.HistoryPage })));
const AdminPage = lazy(() => loadAdminPage().then((m) => ({ default: m.AdminPage })));
const SearchResultsPage = lazy(() =>
  loadSearchResultsPage().then((m) => ({ default: m.SearchResultsPage }))
);
const AddSeriesPage = lazy(() => loadAddSeriesPage().then((m) => ({ default: m.AddSeriesPage })));
const StatsPage = lazy(() => loadStatsPage().then((m) => ({ default: m.StatsPage })));
const CollectionsPage = lazy(() =>
  import('../../pages/CollectionsPage').then((m) => ({ default: m.CollectionsPage }))
);
const OrganizeFilesPage = lazy(() =>
  import('../../pages/OrganizeFilesPage').then((m) => ({ default: m.OrganizeFilesPage }))
);
const ConvertAudioPage = lazy(() =>
  import('../../pages/ConvertAudioPage').then((m) => ({ default: m.ConvertAudioPage }))
);
const LibraryFormPage = lazy(() =>
  import('../../pages/LibraryFormPage').then((m) => ({ default: m.LibraryFormPage }))
);
const CollectionDetailPage = lazy(() =>
  import('../../pages/CollectionDetailPage').then((m) => ({ default: m.CollectionDetailPage }))
);

export interface WorkspaceRoutesProps {
  homeElement: ReactNode;
  activeLibraryId: string | null;
  activeLibrary: LibrarySummary | null;
  libraries: LibrarySummary[];
  librariesLoaded?: boolean;
  books: BookSummary[];
  catalogBooks?: BookSummary[];
  progressOverrides?: Record<string, Progress>;
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  trackedBooks?: TrackedBookSummary[];
  onRemoveTrackedBook?: (id: string) => Promise<void> | void;
  missingBooks: MissingBookSummary[];
  orphanedMissingTracks: number;
  booksWithMissingTracks: BookWithMissingTracks[];
  isAdmin: boolean;
  user: User | null;
  coverVersions: Record<string, number>;
  refreshKey: number;
  player: Pick<
    PlayerStateContextValue,
    | 'book'
    | 'isPlaying'
    | 'playBook'
    | 'pageTransitionMs'
    | 'uiLocale'
    | 'theme'
    | 'customThemes'
    | 'favoriteThemes'
    | 'themeStyle'
    | 'appearanceSyncMode'
    | 'remotePreferencesSnapshot'
    | 'customSearchLinks'
    | 'searchLinksLayout'
    | 'searchAllLibraries'
    | 'updatePreferences'
    | 'setAppearanceSyncMode'
  >;
  selectedIds: Set<string>;
  selectionMode: boolean;
  bookSelection: BookSelectionProps;
  selectionBatchActions?: SelectionBatchActions;
  isCheckingFileMetadata: boolean;
  embedJobs: Record<string, EmbedJob>;
  batchJobs: BatchJob[];
  runningQuickMatchBookIds: Set<string>;
  cancellableQuickMatchBookIds: Set<string>;
  cancellingQuickMatchBookIds: Set<string>;
  runningQuickMatchSeriesIds: Set<string>;
  cancellingQuickMatchSeriesIds: Set<string>;
  inboxCount: number;
  isUploadingInbox: boolean;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds: Set<string>;
  nativeAppVersion: string | null;
  latestWebVersion: string | null;
  androidApk: AndroidApkInfo | null;
  lookupBookSummary: (bookId: string) => BookSummary | null;
  onQuickPlay: (book: BookSummary) => void;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSelectionMode: () => void;
  onVisibleBooksChange: (visibleBooks: BookSummary[]) => void;
  onCheckLibraryFileMetadata: (libraryId: string, onlyUnchecked: boolean) => void;
  onEmbedJobUpdate: (job: EmbedJob) => void;
  onSetQuickMatchTarget: (target: QuickMatchTarget | null) => void;
  onSetManualMatchTarget: (target: ManualMatchTarget | null) => void;
  onCancelQuickMatchBook?: (bookId: string) => void;
  onCancelQuickMatchSeries?: (seriesId: string) => void;
  onSetEmbedSeriesTarget: (target: EmbedSeriesTarget | null) => void;
  onOpenOrganize: (target: OrganizeTarget) => void;
  onOpenConvert: (target: ConvertTarget) => void;
  onOrganizeLibraryUpdated: (saved: LibrarySummary) => void;
  onOrganizeBooksChanged: () => void;
  onOrganizeStarted: (job: BatchJob, wasSelection: boolean) => void;
  onSetSingleDeleteBook: (book: BookSummary | null) => void;
  onOpenClientFolderSetup?: () => void;
  onBookLoaded: (loaded: BookSummary) => void;
  onBookUpdated: (updated: BookSummary, coverChanged?: boolean) => void;
  onBookPurged: (title: string) => void;
  onProgressChanged: (progress: Progress) => void;
  onEntityUpdated: () => void;
  onBatchJobStarted: (job: BatchJob) => void;
  onAuthorsChanged: (msg?: string) => void;
  onAuthorsMerged: (mergedIds: string[]) => void;
  onNarratorsMerged: (mergedIds: string[]) => void;
  onLibraryChanged: () => void;
  onStartInboxUpload: (
    files: PreparedInboxUploadFile[],
    options: { autoScan: boolean; region?: AudibleRegion; autoQuickMatch?: boolean }
  ) => void;
  onInboxCountChanged: (count?: number) => void;
  onForceRefreshAndroidApk?: () => void;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onLibrarySaved: (saved: LibrarySummary, isNew: boolean) => void;
  onLibrariesUpdated: (updatedLibs: LibrarySummary[]) => void;
  onScanLibrary: (lib: LibrarySummary) => void;
  onCancelScanLibrary: (lib: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string) => void;
}

export function WorkspaceRoutes({
  homeElement,
  activeLibraryId,
  activeLibrary,
  libraries,
  librariesLoaded = true,
  books,
  catalogBooks,
  progressOverrides,
  seriesList,
  authorsList,
  narratorsList,
  trackedBooks = [],
  onRemoveTrackedBook,
  missingBooks,
  orphanedMissingTracks,
  booksWithMissingTracks,
  isAdmin,
  user,
  coverVersions,
  refreshKey,
  player,
  selectedIds,
  selectionMode,
  bookSelection,
  selectionBatchActions,
  isCheckingFileMetadata,
  embedJobs,
  batchJobs,
  runningQuickMatchBookIds,
  cancellableQuickMatchBookIds,
  cancellingQuickMatchBookIds,
  runningQuickMatchSeriesIds,
  cancellingQuickMatchSeriesIds,
  inboxCount,
  isUploadingInbox,
  scanningLibraryIds,
  cancellingLibraryIds,
  nativeAppVersion,
  latestWebVersion,
  androidApk,
  lookupBookSummary,
  onQuickPlay,
  onToggleSelect,
  onToggleSelectBooks,
  onToggleSelectionMode,
  onVisibleBooksChange,
  onCheckLibraryFileMetadata,
  onEmbedJobUpdate,
  onSetQuickMatchTarget,
  onSetManualMatchTarget,
  onCancelQuickMatchBook,
  onCancelQuickMatchSeries,
  onSetEmbedSeriesTarget,
  onOpenOrganize,
  onOpenConvert,
  onOrganizeLibraryUpdated,
  onOrganizeBooksChanged,
  onOrganizeStarted,
  onSetSingleDeleteBook,
  onOpenClientFolderSetup,
  onBookLoaded,
  onBookUpdated,
  onBookPurged,
  onProgressChanged,
  onEntityUpdated,
  onBatchJobStarted,
  onAuthorsChanged,
  onAuthorsMerged,
  onNarratorsMerged,
  onLibraryChanged,
  onStartInboxUpload,
  onInboxCountChanged,
  onForceRefreshAndroidApk,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onLibrarySaved,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
}: WorkspaceRoutesProps) {
  const location = useLocation();
  const paths = libraryPaths(activeLibraryId);

  return (
    <Routes>
      {/* Home (library-scoped + root redirect/empty state) */}
      <Route
        path="/"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.home}${location.search}`} state={location.state} replace />
          ) : (
            homeElement
          )
        }
      />
      <Route path="/library/:libraryId" element={homeElement} />

      {/* Unified Library (All Books | Grouped | Series) */}
      <Route
        path="/library/:libraryId/books"
        element={
          <LibraryPage
            books={books}
            catalogBooks={catalogBooks}
            progressOverrides={progressOverrides}
            seriesList={seriesList}
            trackedBooks={trackedBooks}
            onRemoveTrackedBook={onRemoveTrackedBook}
            libraryId={activeLibraryId}
            libraryName={activeLibrary?.name ?? null}
            libraries={libraries}
            isAdmin={isAdmin}
            allowMissingInLibrary
            allowAllLibraries
            onBatchJobStarted={onBatchJobStarted}
            coverVersions={coverVersions}
            activeBookId={player.book?.id ?? null}
            isPlaying={player.isPlaying}
            onQuickPlay={onQuickPlay}
            selectedIds={selectedIds}
            selectionMode={selectionMode}
            selectionBatchActions={selectionBatchActions}
            onToggleSelect={onToggleSelect}
            onToggleSelectBooks={onToggleSelectBooks}
            onToggleSelectionMode={onToggleSelectionMode}
            onVisibleBooksChange={onVisibleBooksChange}
            isCheckingFileMetadata={isCheckingFileMetadata}
            onCheckFileMetadata={
              isAdmin && activeLibraryId
                ? (onlyUnchecked) => onCheckLibraryFileMetadata(activeLibraryId, onlyUnchecked)
                : undefined
            }
          />
        }
      />

      {/* Global Search Results (unprefixed /search supports Android MEDIA_PLAY_FROM_SEARCH intents) */}
      <Route
        path="/search"
        element={
          <SearchResultsPage
            libraryId={activeLibraryId}
            libraries={libraries}
            isAdmin={isAdmin}
            refreshKey={refreshKey}
            searchAllLibraries={player.searchAllLibraries}
            onToggleSearchAllLibraries={(enabled) =>
              player.updatePreferences({ searchAllLibraries: enabled })
            }
            books={books}
            seriesList={seriesList}
            authorsList={authorsList}
            narratorsList={narratorsList}
            trackedBooks={trackedBooks}
            coverVersions={coverVersions}
          />
        }
      />
      <Route
        path="/library/:libraryId/search"
        element={
          <SearchResultsPage
            libraryId={activeLibraryId}
            libraries={libraries}
            isAdmin={isAdmin}
            refreshKey={refreshKey}
            searchAllLibraries={player.searchAllLibraries}
            onToggleSearchAllLibraries={(enabled) =>
              player.updatePreferences({ searchAllLibraries: enabled })
            }
            books={books}
            seriesList={seriesList}
            authorsList={authorsList}
            narratorsList={narratorsList}
            trackedBooks={trackedBooks}
            coverVersions={coverVersions}
          />
        }
      />

      {/* Full-Page Book Match */}
      <Route
        path="/books/:id/match"
        element={
          <BookMatchPage
            isAdmin={isAdmin}
            coverVersions={coverVersions}
            onBookUpdated={onBookUpdated}
            onEmbedJobUpdate={onEmbedJobUpdate}
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />

      {/* Full-Page Ebook Reader */}
      <Route path="/books/:id/read/:ebookId" element={<EbookReaderPage />} />
      <Route path="/books/:id/read" element={<EbookReaderPage />} />

      {/* Full-Page Book Detail */}
      <Route
        path="/books/:id"
        element={
          <BookDetailPage
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            lookupBookSummary={lookupBookSummary}
            embedJobs={embedJobs}
            runningQuickMatchBookIds={runningQuickMatchBookIds}
            cancellableQuickMatchBookIds={cancellableQuickMatchBookIds}
            cancellingQuickMatchBookIds={cancellingQuickMatchBookIds}
            analyzingLoudnessBookIds={
              new Set(
                batchJobs
                  .filter(
                    (job) =>
                      job.kind === 'analyze_loudness' &&
                      (job.status === 'running' || job.status === 'cancelling') &&
                      job.currentBookId
                  )
                  .map((job) => job.currentBookId as string)
              )
            }
            onEmbedJobUpdate={onEmbedJobUpdate}
            onBatchJobStarted={onBatchJobStarted}
            onQuickMatchBook={(book) => onSetQuickMatchTarget({ mode: 'book', book })}
            onCancelQuickMatchBook={isAdmin ? onCancelQuickMatchBook : undefined}
            onOrganizeBook={isAdmin ? (book) => onOpenOrganize({ mode: 'book', book }) : undefined}
            onConvertBook={
              isAdmin
                ? (book, sourceVersionId) => onOpenConvert({ mode: 'book', book, sourceVersionId })
                : undefined
            }
            onDeleteBook={isAdmin ? (book) => onSetSingleDeleteBook(book) : undefined}
            onOpenClientFolderSetup={onOpenClientFolderSetup}
            onBookLoaded={onBookLoaded}
            onBookUpdated={onBookUpdated}
            onBookPurged={onBookPurged}
            onProgressChanged={onProgressChanged}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/tracked-books/:id"
        element={
          <BookDetailPage
            trackedBookMode
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            embedJobs={embedJobs}
            onEmbedJobUpdate={onEmbedJobUpdate}
            onBookUpdated={onBookUpdated}
            onProgressChanged={onProgressChanged}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/library/:libraryId/tracked-books/:id"
        element={
          <BookDetailPage
            trackedBookMode
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            embedJobs={embedJobs}
            onEmbedJobUpdate={onEmbedJobUpdate}
            onBookUpdated={onBookUpdated}
            onProgressChanged={onProgressChanged}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/missing-books/gap/:seriesId/:sequence"
        element={
          <MissingBookDetailPage
            mode="gap"
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/library/:libraryId/missing-books/gap/:seriesId/:sequence"
        element={
          <MissingBookDetailPage
            mode="gap"
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/missing-books/:asin"
        element={
          <MissingBookDetailPage
            mode="audible"
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/library/:libraryId/missing-books/:asin"
        element={
          <MissingBookDetailPage
            mode="audible"
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/missing-series/:seriesName"
        element={
          <MissingSeriesDetailPage
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />
      <Route
        path="/library/:libraryId/missing-series/:seriesName"
        element={
          <MissingSeriesDetailPage
            activeLibraryId={activeLibraryId}
            libraries={libraries}
            onEntityUpdated={onEntityUpdated}
          />
        }
      />

      {/* Add New Tracked Books & Series (Admin only) */}
      <Route
        path="/library/:libraryId/add"
        element={
          isAdmin ? (
            <AddSeriesPage
              activeLibraryId={activeLibraryId}
              libraries={libraries}
              onSeriesChanged={onEntityUpdated}
            />
          ) : (
            <Navigate to={paths.books} replace />
          )
        }
      />
      <Route
        path="/add"
        element={
          isAdmin ? (
            <AddSeriesPage
              activeLibraryId={activeLibraryId}
              libraries={libraries}
              onSeriesChanged={onEntityUpdated}
            />
          ) : (
            <Navigate to={paths.books} replace />
          )
        }
      />
      <Route
        path="/library/:libraryId/series/add"
        element={
          isAdmin ? (
            <AddSeriesPage
              activeLibraryId={activeLibraryId}
              libraries={libraries}
              defaultTab="series"
              onSeriesChanged={onEntityUpdated}
            />
          ) : (
            <Navigate to={paths.series} replace />
          )
        }
      />
      <Route
        path="/series/add"
        element={
          isAdmin ? (
            <AddSeriesPage
              activeLibraryId={activeLibraryId}
              libraries={libraries}
              defaultTab="series"
              onSeriesChanged={onEntityUpdated}
            />
          ) : (
            <Navigate to={paths.series} replace />
          )
        }
      />

      <Route
        path="/library/:libraryId/series/:id"
        element={
          <SeriesDetailView
            libraryId={activeLibraryId ?? undefined}
            libraries={libraries}
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            onEntityUpdated={onEntityUpdated}
            selection={bookSelection}
            selectionBatchActions={selectionBatchActions}
            runningQuickMatchSeriesIds={runningQuickMatchSeriesIds}
            cancellingQuickMatchSeriesIds={cancellingQuickMatchSeriesIds}
            onQuickMatchSeries={(seriesId, seriesName, seriesBooks) =>
              onSetQuickMatchTarget({
                mode: 'series',
                seriesId,
                seriesName,
                books: seriesBooks,
              })
            }
            onCancelQuickMatchSeries={isAdmin ? onCancelQuickMatchSeries : undefined}
            onManualMatchSeries={
              isAdmin
                ? (seriesId, seriesName, seriesBooks) =>
                    onSetManualMatchTarget({
                      mode: 'series',
                      seriesId,
                      seriesName,
                      books: seriesBooks,
                    })
                : undefined
            }
            onEmbedSeries={
              isAdmin
                ? (seriesId, seriesName, seriesBooks) =>
                    onSetEmbedSeriesTarget({ seriesId, seriesName, books: seriesBooks })
                : undefined
            }
            onOrganizeSeries={
              isAdmin
                ? (seriesId, seriesName) =>
                    onOpenOrganize({
                      mode: 'series',
                      seriesId,
                      seriesName,
                      libraryId: activeLibraryId ?? undefined,
                    })
                : undefined
            }
            onConvertSeries={
              isAdmin
                ? (seriesId, seriesName) =>
                    onOpenConvert({
                      mode: 'series',
                      seriesId,
                      seriesName,
                      libraryId: activeLibraryId ?? undefined,
                    })
                : undefined
            }
            onOpenClientFolderSetup={onOpenClientFolderSetup}
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />

      {/* Authors */}
      <Route
        path="/library/:libraryId/authors"
        element={
          <AuthorsPage
            authors={authorsList}
            search=""
            libraryId={activeLibraryId}
            libraryName={activeLibrary?.name ?? null}
            coverVersions={coverVersions}
            isAdmin={isAdmin}
            onBatchJobStarted={onBatchJobStarted}
            onAuthorsChanged={onAuthorsChanged}
            onAuthorsMerged={onAuthorsMerged}
          />
        }
      />
      <Route
        path="/library/:libraryId/authors/:id"
        element={
          <AuthorDetailPage
            libraryId={activeLibraryId}
            libraries={libraries}
            libraryBooks={books}
            seriesList={seriesList}
            search=""
            isAdmin={isAdmin}
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            activeBookId={player.book?.id ?? null}
            isPlaying={player.isPlaying}
            onQuickPlay={onQuickPlay}
            onEntityUpdated={onEntityUpdated}
            selectedIds={selectedIds}
            selectionMode={selectionMode}
            selectionBatchActions={selectionBatchActions}
            onToggleSelect={onToggleSelect}
            onToggleSelectBooks={onToggleSelectBooks}
            onToggleSelectionMode={onToggleSelectionMode}
            onVisibleBooksChange={onVisibleBooksChange}
            isCheckingFileMetadata={isCheckingFileMetadata}
            onCheckFileMetadata={
              isAdmin && activeLibraryId
                ? (onlyUnchecked) => onCheckLibraryFileMetadata(activeLibraryId, onlyUnchecked)
                : undefined
            }
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />

      {/* Narrators */}
      <Route
        path="/library/:libraryId/narrators"
        element={
          <NarratorsGridView
            items={narratorsList}
            allNarrators={narratorsList}
            libraryId={activeLibraryId}
            coverVersions={coverVersions}
            isAdmin={isAdmin}
            onNarratorsChanged={onAuthorsChanged}
            onNarratorsMerged={onNarratorsMerged}
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />
      <Route
        path="/library/:libraryId/narrators/:id"
        element={
          <NarratorDetailView
            libraryId={activeLibraryId ?? undefined}
            libraries={libraries}
            seriesList={seriesList}
            search=""
            coverVersions={coverVersions}
            refreshKey={refreshKey}
            activeBookId={player.book?.id ?? null}
            isPlaying={player.isPlaying}
            onQuickPlay={onQuickPlay}
            onEntityUpdated={onEntityUpdated}
            selection={bookSelection}
            selectionBatchActions={selectionBatchActions}
            onToggleSelectBooks={onToggleSelectBooks}
            isCheckingFileMetadata={isCheckingFileMetadata}
            onCheckFileMetadata={
              isAdmin && activeLibraryId
                ? (onlyUnchecked) => onCheckLibraryFileMetadata(activeLibraryId, onlyUnchecked)
                : undefined
            }
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />

      {/* Issues (Admin only) */}
      <Route
        path="/library/:libraryId/issues"
        element={
          isAdmin ? (
            <IssuesPage
              libraryId={activeLibraryId ?? undefined}
              libraryName={activeLibrary?.name}
              books={missingBooks}
              orphanedTracksCount={orphanedMissingTracks}
              booksWithMissingTracks={booksWithMissingTracks}
              search=""
              coverVersions={coverVersions}
              onLibraryChanged={onLibraryChanged}
              onBatchJobStarted={onBatchJobStarted}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Stats & Year in Review */}
      <Route
        path="/stats"
        element={<StatsPage libraries={libraries} activeLibraryId={activeLibraryId} />}
      />

      {/* Collections / Shelves */}
      <Route path="/collections" element={<CollectionsPage isAdmin={isAdmin} />} />
      <Route
        path="/collections/:collectionId"
        element={
          <CollectionDetailPage
            isAdmin={isAdmin}
            onPlayBookId={(bookId) => void player.playBook(bookId, { autoplay: true })}
          />
        }
      />

      {/* Offline Downloads */}
      <Route path="/downloads" element={<DownloadsPage />} />

      {/* Inbox Importer (Admin only) */}
      <Route
        path="/inbox"
        element={
          isAdmin ? (
            <InboxPage
              libraries={libraries}
              librariesLoaded={librariesLoaded}
              batchJobs={batchJobs}
              inboxCount={inboxCount}
              isUploading={isUploadingInbox}
              onStartUpload={onStartInboxUpload}
              onBatchJobStarted={onBatchJobStarted}
              onLibrariesChanged={onLibraryChanged}
              onInboxCountChanged={onInboxCountChanged}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Activity & Toast History (Admin only) */}
      <Route
        path="/history"
        element={isAdmin ? <HistoryPage /> : <Navigate to={paths.home} replace />}
      />

      {/* Settings */}
      <Route
        path="/settings"
        element={
          <SettingsPage
            pageTransitionMs={player.pageTransitionMs}
            uiLocale={player.uiLocale}
            theme={player.theme}
            customThemes={player.customThemes}
            appearanceSyncMode={player.appearanceSyncMode}
            customSearchLinks={player.customSearchLinks}
            searchLinksLayout={player.searchLinksLayout}
            onUpdatePreferences={player.updatePreferences}
            onBatchJobStarted={onBatchJobStarted}
          />
        }
      />
      <Route
        path="/settings/search-links"
        element={<Navigate to="/settings?tab=search-links" replace />}
      />

      {/* Themes */}
      <Route
        path="/themes"
        element={
          <ThemesPage
            theme={player.theme}
            customThemes={player.customThemes}
            favoriteThemes={player.favoriteThemes}
            themeStyle={player.themeStyle}
            appearanceSyncMode={player.appearanceSyncMode}
            remotePreferencesSnapshot={player.remotePreferencesSnapshot}
            onUpdatePreferences={player.updatePreferences}
            onSetAppearanceSyncMode={player.setAppearanceSyncMode}
          />
        }
      />

      {/* Notes */}
      <Route path="/notes" element={<NotesPage userId={user?.id ?? null} />} />

      {/* Changelog */}
      <Route
        path="/changelog"
        element={
          <ChangelogPage
            webVersion={WEB_APP_VERSION}
            latestWebVersion={latestWebVersion}
            installedVersion={nativeAppVersion}
            androidApk={androidApk}
            onRefreshAndroidApk={onForceRefreshAndroidApk}
            isPlaying={player.isPlaying}
          />
        }
      />

      {/* Admin (Admin only) */}
      <Route
        path="/admin"
        element={
          isAdmin ? (
            <AdminPage
              libraries={libraries}
              activeLibraryId={activeLibraryId}
              currentUserId={user?.id ?? null}
              scanningLibraryIds={scanningLibraryIds}
              cancellingLibraryIds={cancellingLibraryIds}
              onSelectLibrary={onSelectLibrary}
              onAddLibrary={onAddLibrary}
              onEditLibrary={onEditLibrary}
              onLibrariesUpdated={onLibrariesUpdated}
              onScanLibrary={onScanLibrary}
              onCancelScanLibrary={onCancelScanLibrary}
              onOrganizeLibrary={(lib) => onOpenOrganize({ mode: 'library', library: lib })}
              onLibrariesReordered={onLibrariesReordered}
              onLibraryDeleted={onLibraryDeleted}
              onLibraryChanged={onLibraryChanged}
              batchJobs={batchJobs}
              onBatchJobStarted={onBatchJobStarted}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      <Route
        path="/organize"
        element={
          isAdmin ? (
            <OrganizeFilesPage
              libraries={libraries}
              activeLibraryId={activeLibraryId}
              onLibraryUpdated={onOrganizeLibraryUpdated}
              onBooksChanged={onOrganizeBooksChanged}
              onStarted={onOrganizeStarted}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      <Route
        path="/convert"
        element={
          isAdmin ? (
            <ConvertAudioPage books={books} onStarted={onOrganizeStarted} />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      <Route
        path="/libraries/new"
        element={
          isAdmin ? (
            <LibraryFormPage
              libraries={libraries}
              librariesLoaded={librariesLoaded}
              onSaved={onLibrarySaved}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      <Route
        path="/libraries/:libraryId/edit"
        element={
          isAdmin ? (
            <LibraryFormPage
              libraries={libraries}
              librariesLoaded={librariesLoaded}
              onSaved={onLibrarySaved}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Legacy / unprefixed entity detail redirects (from toasts, history, or bookmarks) */}
      <Route
        path="/series/:id"
        element={
          <LibraryScopedEntityRedirect
            section="series"
            libraryId={activeLibraryId}
            fallback={paths.home}
          />
        }
      />
      <Route
        path="/authors/:id"
        element={
          <LibraryScopedEntityRedirect
            section="authors"
            libraryId={activeLibraryId}
            fallback={paths.home}
          />
        }
      />
      <Route
        path="/narrators/:id"
        element={
          <LibraryScopedEntityRedirect
            section="narrators"
            libraryId={activeLibraryId}
            fallback={paths.home}
          />
        }
      />

      {/* Fallback */}
      <Route path="*" element={<Navigate to={paths.home} replace />} />
    </Routes>
  );
}

function LibraryScopedEntityRedirect({
  section,
  libraryId,
  fallback,
}: {
  section: 'series' | 'authors' | 'narrators';
  libraryId: string | null;
  fallback: string;
}) {
  const { id } = useParams<{ id: string }>();
  if (!id || !libraryId) {
    return <Navigate to={fallback} replace />;
  }
  const encodedId = encodeURIComponent(id);
  return (
    <Navigate to={`/library/${encodeURIComponent(libraryId)}/${section}/${encodedId}`} replace />
  );
}
