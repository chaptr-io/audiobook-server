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
  scanUsePathFallback: boolean;
  savingScanUsePathFallback: boolean;
  defaultOpenHelper?: boolean;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onLibrariesUpdated: (updated: LibrarySummary[]) => void;
  onScanLibrary: (library: LibrarySummary) => void;
  onCancelScanLibrary?: (library: LibrarySummary) => void;
  onOrganizeLibrary: (library: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string, deletedName: string) => void;
  onToggleBookHistory: () => void;
  onRequestClearBookHistory: () => void;
  onToggleScanUsePathFallback: () => void;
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
  scanUsePathFallback,
  savingScanUsePathFallback,
  defaultOpenHelper = false,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onOrganizeLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
  onToggleBookHistory,
  onRequestClearBookHistory,
  onToggleScanUsePathFallback,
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
          onOrganizeLibrary={onOrganizeLibrary}
          onLibrariesReordered={onLibrariesReordered}
          onLibraryDeleted={onLibraryDeleted}
        />
      </SettingsPanel>

      <ServerOrganizationSettingsSection />

      {import.meta.env.DEV && (
        <SettingsPanel
          title="Scan Metadata Options"
          summary={scanUsePathFallback ? 'Path fallback on' : 'Tags & JSON only'}
          bodyClassName="p-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-sm font-medium text-stone-100">
                Infer missing metadata from folder &amp; file names
              </div>
              <p className="mt-0.5 text-xs text-stone-400">
                Disabled by default. When enabled, missing title, author, narrator, series, year,
                and ASIN fields fall back to parsing folder paths and filenames across all
                libraries. Leave disabled to use only{' '}
                <code className="text-stone-300">metadata.json</code> and embedded audio tags (raw
                folder/file name is still used if no title exists).
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <SettingSwitch
                checked={scanUsePathFallback}
                label="Infer missing metadata from folder and file names"
                disabled={savingScanUsePathFallback}
                onToggle={onToggleScanUsePathFallback}
                className="mt-0"
              />
            </div>
          </div>
        </SettingsPanel>
      )}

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
