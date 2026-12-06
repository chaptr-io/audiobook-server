import { lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { usePlayerState } from '../../context/PlayerContext';
import type { SelectionBatchActions } from '../batch/SelectionManageMenu';
import { WEB_APP_VERSION } from '../../lib/app-version';
import { libraryPaths } from '../../lib/library-routes';
import {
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
  loadNotesPage,
  loadSearchResultsPage,
  loadSettingsPage,
  loadStatsPage,
} from '../../lib/route-preload';
import type {
  AndroidApkInfo,
  AudibleRegion,
  AuthorSummary,
  BatchJob,
  BookSummary,
  EmbedJob,
  LibrarySummary,
  MissingBookSummary,
  NarratorSummary,
  Progress,
  ScanProgress,
  SeriesSummary,
  User,
} from '../../types/api';
import type { BookSelectionProps } from '../library/BrowseViews';
import type { PreparedInboxUploadFile } from '../admin/InboxUploadModal';
import type { OrganizeTarget } from '../batch/OrganizeFilesModal';
import { LegacyEntityRedirect } from './PageTransition';
import type {
  EmbedSeriesTarget,
  ImportFileMetadataTarget,
  LibraryFormState,
  QuickMatchTarget,
} from './WorkspaceModals';

const NarratorDetailView = lazy(() =>
  loadBrowseViews().then((m) => ({ default: m.NarratorDetailView }))
);
const NarratorsGridView = lazy(() =>
  loadBrowseViews().then((m) => ({ default: m.NarratorsGridView }))
);
const SeriesDetailView = lazy(() =>
  loadBrowseViews().then((m) => ({ default: m.SeriesDetailView }))
);
const SettingsPage = lazy(() =>
  loadSettingsPage().then((m) => ({ default: m.SettingsPage }))
);
const AuthorDetailPage = lazy(() =>
  loadAuthorDetailPage().then((m) => ({ default: m.AuthorDetailPage }))
);
const AuthorsPage = lazy(() =>
  loadAuthorsPage().then((m) => ({ default: m.AuthorsPage }))
);
const BookDetailPage = lazy(() =>
  loadBookDetailPage().then((m) => ({ default: m.BookDetailPage }))
);
const ChangelogPage = lazy(() =>
  loadChangelogPage().then((m) => ({ default: m.ChangelogPage }))
);
const NotesPage = lazy(() =>
  loadNotesPage().then((m) => ({ default: m.NotesPage }))
);
const DownloadsPage = lazy(() =>
  loadDownloadsPage().then((m) => ({ default: m.DownloadsPage }))
);
const IssuesPage = lazy(() =>
  loadIssuesPage().then((m) => ({ default: m.IssuesPage }))
);
const InboxPage = lazy(() =>
  loadInboxPage().then((m) => ({ default: m.InboxPage }))
);
const HistoryPage = lazy(() =>
  loadHistoryPage().then((m) => ({ default: m.HistoryPage }))
);
const AdminPage = lazy(() =>
  loadAdminPage().then((m) => ({ default: m.AdminPage }))
);
const LibraryPage = lazy(() =>
  loadLibraryPage().then((m) => ({ default: m.LibraryPage }))
);
const SearchResultsPage = lazy(() =>
  loadSearchResultsPage().then((m) => ({ default: m.SearchResultsPage }))
);
const StatsPage = lazy(() =>
  loadStatsPage().then((m) => ({ default: m.StatsPage }))
);

function buildSeriesFilterRedirect(booksPath: string, currentSearch: string): string {
  const params = new URLSearchParams(currentSearch);
  params.delete('mode');
  params.set('type', 'series');
  return `${booksPath}?${params.toString()}`;
}

export interface WorkspaceRoutesProps {
  homeElement: ReactNode;
  activeLibraryId: string | null;
  activeLibrary: LibrarySummary | null;
  libraries: LibrarySummary[];
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  missingBooks: MissingBookSummary[];
  orphanedMissingTracks: number;
  isAdmin: boolean;
  user: User | null;
  coverVersions: Record<string, number>;
  refreshKey: number;
  player: ReturnType<typeof usePlayerState>;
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
  quickScanning: boolean;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds: Set<string>;
  activeScanProgress: ScanProgress | null;
  cancellingScanRunIds: Set<string>;
  liveConnected: boolean;
  nativeAppVersion: string | null;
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
  onCancelQuickMatchBook?: (bookId: string) => void;
  onCancelQuickMatchSeries?: (seriesId: string) => void;
  onSetEmbedSeriesTarget: (target: EmbedSeriesTarget | null) => void;
  onSetOrganizeTarget: (target: OrganizeTarget | null) => void;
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
  onQuickScan: () => void;
  onLibraryChanged: () => void;
  onStartInboxUpload: (
    files: PreparedInboxUploadFile[],
    options: { autoScan: boolean; region?: AudibleRegion; autoQuickMatch?: boolean }
  ) => void;
  onInboxCountChanged: (count?: number) => void;
  onForceRefreshAndroidApk?: () => void;
  onSelectLibrary: (libraryId: string) => void;
  onSetLibraryFormState: (state: LibraryFormState) => void;
  onLibrariesUpdated: (updatedLibs: LibrarySummary[]) => void;
  onScanLibrary: (lib: LibrarySummary) => void;
  onCancelScanLibrary: (lib: LibrarySummary) => void;
  onCancelScan: (runId: string) => void;
  onScanCompleted?: (progress: ScanProgress) => void;
  onSetImportFileMetadataTarget: (target: ImportFileMetadataTarget | null) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string) => void;
}

export function WorkspaceRoutes({
  homeElement,
  activeLibraryId,
  activeLibrary,
  libraries,
  books,
  seriesList,
  authorsList,
  narratorsList,
  missingBooks,
  orphanedMissingTracks,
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
  quickScanning,
  scanningLibraryIds,
  cancellingLibraryIds,
  activeScanProgress,
  cancellingScanRunIds,
  liveConnected,
  nativeAppVersion,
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
  onCancelQuickMatchBook,
  onCancelQuickMatchSeries,
  onSetEmbedSeriesTarget,
  onSetOrganizeTarget,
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
  onQuickScan,
  onLibraryChanged,
  onStartInboxUpload,
  onInboxCountChanged,
  onForceRefreshAndroidApk,
  onSelectLibrary,
  onSetLibraryFormState,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onCancelScan,
  onScanCompleted,
  onSetImportFileMetadataTarget,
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

      {/* Legacy non-scoped redirects (preserve query params) */}
      <Route
        path="/library"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.books}${location.search}`} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />
      <Route
        path="/series"
        element={
          activeLibraryId ? (
            <Navigate to={buildSeriesFilterRedirect(paths.books, location.search)} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />
      <Route
        path="/search"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.search}${location.search}`} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />
      <Route
        path="/series/:id"
        element={<LegacyEntityRedirect section="series" libraryId={activeLibraryId} />}
      />
      <Route
        path="/authors"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.authors}${location.search}`} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />
      <Route
        path="/authors/:id"
        element={<LegacyEntityRedirect section="authors" libraryId={activeLibraryId} />}
      />
      <Route
        path="/narrators"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.narrators}${location.search}`} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />
      <Route
        path="/narrators/:id"
        element={<LegacyEntityRedirect section="narrators" libraryId={activeLibraryId} />}
      />
      <Route
        path="/issues"
        element={
          activeLibraryId ? (
            <Navigate to={`${paths.issues}${location.search}`} replace />
          ) : (
            <Navigate to="/" replace />
          )
        }
      />

      {/* Unified Library (All Books | Grouped | Series) */}
      <Route
        path="/library/:libraryId/books"
        element={
          <LibraryPage
            books={books}
            seriesList={seriesList}
            libraryId={activeLibraryId}
            isAdmin={isAdmin}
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

      {/* Global Search Results */}
      <Route
        path="/library/:libraryId/search"
        element={
          <SearchResultsPage
            libraryId={activeLibraryId}
            books={books}
            seriesList={seriesList}
            authorsList={authorsList}
            narratorsList={narratorsList}
            coverVersions={coverVersions}
            activeBookId={player.book?.id ?? null}
            isPlaying={player.isPlaying}
            onQuickPlay={onQuickPlay}
          />
        }
      />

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
            onOrganizeBook={
              isAdmin ? (book) => onSetOrganizeTarget({ mode: 'book', book }) : undefined
            }
            onDeleteBook={isAdmin ? (book) => onSetSingleDeleteBook(book) : undefined}
            onOpenClientFolderSetup={onOpenClientFolderSetup}
            onBookLoaded={onBookLoaded}
            onBookUpdated={onBookUpdated}
            onBookPurged={onBookPurged}
            onProgressChanged={onProgressChanged}
          />
        }
      />

      {/* Legacy library-scoped /series redirect into unified Library filtered to Series */}
      <Route
        path="/library/:libraryId/series"
        element={
          <Navigate to={buildSeriesFilterRedirect(paths.books, location.search)} replace />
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
            activeBookId={player.book?.id ?? null}
            isPlaying={player.isPlaying}
            onQuickPlay={onQuickPlay}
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
            onEmbedSeries={
              isAdmin
                ? (seriesId, seriesName, seriesBooks) =>
                    onSetEmbedSeriesTarget({ seriesId, seriesName, books: seriesBooks })
                : undefined
            }
            onOrganizeSeries={
              isAdmin
                ? (seriesId, seriesName) =>
                    onSetOrganizeTarget({
                      mode: 'series',
                      seriesId,
                      seriesName,
                      libraryId: activeLibraryId ?? undefined,
                    })
                : undefined
            }
            onOpenClientFolderSetup={onOpenClientFolderSetup}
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
              search=""
              coverVersions={coverVersions}
              scanning={quickScanning}
              onScan={onQuickScan}
              onLibraryChanged={onLibraryChanged}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Stats & Year in Review */}
      <Route path="/stats" element={<StatsPage libraries={libraries} />} />

      {/* Offline Downloads */}
      <Route path="/downloads" element={<DownloadsPage />} />

      {/* Inbox Importer (Admin only) */}
      <Route
        path="/inbox"
        element={
          isAdmin ? (
            <InboxPage
              libraries={libraries}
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
            theme={player.theme}
            customTheme={player.customTheme}
            customThemes={player.customThemes}
            customSearchLinks={player.customSearchLinks}
            onUpdatePreferences={player.updatePreferences}
          />
        }
      />
      <Route
        path="/settings/search-links"
        element={<Navigate to="/settings?tab=search-links" replace />}
      />

      {/* Notes */}
      <Route path="/notes" element={<NotesPage userId={user?.id ?? null} />} />

      {/* Changelog */}
      <Route
        path="/changelog"
        element={
          <ChangelogPage
            webVersion={WEB_APP_VERSION}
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
              activeLibrary={activeLibrary}
              activeLibraryId={activeLibraryId}
              currentUserId={user?.id ?? null}
              scanningLibraryIds={scanningLibraryIds}
              cancellingLibraryIds={cancellingLibraryIds}
              activeScanProgress={activeScanProgress}
              cancellingScanRunIds={cancellingScanRunIds}
              liveConnected={liveConnected}
              onSelectLibrary={onSelectLibrary}
              onAddLibrary={() => onSetLibraryFormState({ open: true, library: null })}
              onEditLibrary={(lib) => onSetLibraryFormState({ open: true, library: lib })}
              onLibrariesUpdated={onLibrariesUpdated}
              onScanLibrary={onScanLibrary}
              onCancelScanLibrary={onCancelScanLibrary}
              onCancelScan={onCancelScan}
              onScanCompleted={onScanCompleted}
              onImportLibraryFileMetadata={(lib) =>
                onSetImportFileMetadataTarget({ mode: 'library', library: lib })
              }
              onCheckLibraryFileMetadata={(lib) => onCheckLibraryFileMetadata(lib.id, false)}
              onOrganizeLibrary={(lib) => onSetOrganizeTarget({ mode: 'library', library: lib })}
              onLibrariesReordered={onLibrariesReordered}
              onLibraryDeleted={onLibraryDeleted}
              onLibraryChanged={onLibraryChanged}
              onBatchJobStarted={onBatchJobStarted}
            />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Legacy Settings -> Libraries redirect */}
      <Route
        path="/settings/libraries"
        element={
          isAdmin ? (
            <Navigate to="/admin?tab=libraries" replace />
          ) : (
            <Navigate to={paths.home} replace />
          )
        }
      />

      {/* Fallback */}
      <Route path="*" element={<Navigate to={paths.home} replace />} />
    </Routes>
  );
}
