import { LibrariesPage } from '../../pages/LibrariesPage';
import type { LibrarySummary } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { SettingSwitch } from '../ui/SettingSwitch';
import { ClientFolderSetupPanel } from './ClientFolderSetupPanel';
import { ServerOrganizationSettingsSection } from './ServerOrganizationSettingsSection';

interface AdminLibrariesTabProps {
  libraries: LibrarySummary[];
  activeLibraryId: string | null;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds?: Set<string>;
  bookHistoryEnabled: boolean;
  bookHistoryStats: { totalEntries: number; booksWithHistory: number };
  savingBookHistory: boolean;
  clearingBookHistory: boolean;
  defaultOpenHelper?: boolean;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onLibrariesUpdated: (updated: LibrarySummary[]) => void;
  onScanLibrary: (library: LibrarySummary) => void;
  onCancelScanLibrary?: (library: LibrarySummary) => void;
  onImportLibraryFileMetadata: (library: LibrarySummary) => void;
  onCheckLibraryFileMetadata: (library: LibrarySummary) => void;
  onSyncLibrarySidecars: (
    library: LibrarySummary,
    options: { scope: 'matched_or_analyzed' | 'matched' | 'all'; skipUpToDate: boolean }
  ) => Promise<void>;
  onOrganizeLibrary: (library: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string, deletedName: string) => void;
  onToggleBookHistory: () => void;
  onRequestClearBookHistory: () => void;
}

export function AdminLibrariesTab({
  libraries,
  activeLibraryId,
  scanningLibraryIds,
  cancellingLibraryIds,
  bookHistoryEnabled,
  bookHistoryStats,
  savingBookHistory,
  clearingBookHistory,
  defaultOpenHelper = false,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onImportLibraryFileMetadata,
  onCheckLibraryFileMetadata,
  onSyncLibrarySidecars,
  onOrganizeLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
  onToggleBookHistory,
  onRequestClearBookHistory,
}: AdminLibrariesTabProps) {
  const mappedHelperCount = libraries.filter((lib) =>
    lib.folders.some((f) => Boolean(f.clientPath?.trim()))
  ).length;

  return (
    <div className="space-y-4">
      <SettingsPanel title="Libraries" summary={`${libraries.length}`} overflowVisible>
        <LibrariesPage
          embedded
          libraries={libraries}
          activeLibraryId={activeLibraryId}
          scanningLibraryIds={scanningLibraryIds}
          cancellingLibraryIds={cancellingLibraryIds}
          onSelectLibrary={onSelectLibrary}
          onAddLibrary={onAddLibrary}
          onEditLibrary={onEditLibrary}
          onScanLibrary={onScanLibrary}
          onCancelScanLibrary={onCancelScanLibrary}
          onImportLibraryFileMetadata={onImportLibraryFileMetadata}
          onCheckLibraryFileMetadata={onCheckLibraryFileMetadata}
          onSyncLibrarySidecars={onSyncLibrarySidecars}
          onOrganizeLibrary={onOrganizeLibrary}
          onLibrariesReordered={onLibrariesReordered}
          onLibraryDeleted={onLibraryDeleted}
        />
      </SettingsPanel>

      <ServerOrganizationSettingsSection />

      <SettingsPanel
        title="Book Change History"
        summary={
          bookHistoryEnabled
            ? `${bookHistoryStats.totalEntries.toLocaleString()} ${
                bookHistoryStats.totalEntries === 1 ? 'entry' : 'entries'
              }`
            : 'Paused'
        }
        bodyClassName="p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-sm font-medium text-stone-100">Record book change history</div>
            <p className="mt-0.5 text-xs text-stone-400">
              {bookHistoryEnabled
                ? 'Recording all metadata, cover, file, and scan changes across all libraries with revert support.'
                : 'Paused. Existing history is preserved until cleared.'}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              {bookHistoryStats.totalEntries.toLocaleString()}{' '}
              {bookHistoryStats.totalEntries === 1 ? 'entry' : 'entries'} across{' '}
              {bookHistoryStats.booksWithHistory.toLocaleString()}{' '}
              {bookHistoryStats.booksWithHistory === 1 ? 'book' : 'books'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {bookHistoryStats.totalEntries > 0 && (
              <button
                type="button"
                disabled={clearingBookHistory || savingBookHistory}
                onClick={onRequestClearBookHistory}
                className="rounded-lg border border-stone-700 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
              >
                {clearingBookHistory ? 'Clearing…' : 'Clear all'}
              </button>
            )}
            <SettingSwitch
              checked={bookHistoryEnabled}
              label="Book change history"
              disabled={savingBookHistory}
              onToggle={onToggleBookHistory}
              className="mt-0"
            />
          </div>
        </div>
      </SettingsPanel>

      <SettingsPanel
        title="Client Folders & Explorer Helper"
        summary={libraries.length > 0 ? `${mappedHelperCount}/${libraries.length} mapped` : 'Setup'}
        autoOpen={defaultOpenHelper}
      >
        <ClientFolderSetupPanel
          embedded
          libraries={libraries}
          onLibrariesUpdated={onLibrariesUpdated}
        />
      </SettingsPanel>
    </div>
  );
}
