import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InboxHistorySection } from '../components/admin/InboxHistorySection';
import {
  InboxUploadModal,
  type PreparedInboxUploadFile,
} from '../components/admin/InboxUploadModal';
import { InboxConfigPanel } from '../components/inbox/InboxConfigPanel';
import { InboxDeleteConfirmModal } from '../components/inbox/InboxDeleteConfirmModal';
import { InboxDirBrowserModal } from '../components/inbox/InboxDirBrowserModal';
import { InboxEbookPreviewModal } from '../components/inbox/InboxEbookPreviewModal';
import {
  type EmbeddedMetadataFieldKey,
  type EmbeddedMetadataSource,
  InboxEmbeddedMetadataModal,
} from '../components/inbox/InboxEmbeddedMetadataModal';
import { InboxImportConfirmModal } from '../components/inbox/InboxImportConfirmModal';
import { InboxManualMatchModal } from '../components/inbox/InboxManualMatchModal';
import { InboxPageHeader } from '../components/inbox/InboxPageHeader';
import { InboxScanConfirmModal } from '../components/inbox/InboxScanConfirmModal';
import {
  InboxEmptyState,
  InboxStatusBanners,
  InboxToolbar,
} from '../components/inbox/InboxToolbar';
import { InboxVirtualizedList } from '../components/inbox/InboxVirtualizedList';
import {
  resetItemToEmbeddedMetadata,
  revertEmbeddedMetadataFields,
} from '../components/inbox/inbox-item-mutations';
import type { InboxItemSharedProps } from '../components/inbox/inbox-view-types';
import { useInboxAudioPreview } from '../components/inbox/useInboxAudioPreview';
import { useInboxBatchLifecycle } from '../components/inbox/useInboxBatchLifecycle';
import { useInboxConfig } from '../components/inbox/useInboxConfig';
import { useInboxListView } from '../components/inbox/useInboxListView';
import { useInboxManualMatch } from '../components/inbox/useInboxManualMatch';
import { useInboxPreview } from '../components/inbox/useInboxPreview';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { CoverLightbox } from '../components/ui/CoverLightbox';
import { usePlayerShallow } from '../context/PlayerContext';
import { writeStoredAudibleRegion } from '../lib/external-links';
import {
  type InboxGroupMode,
  assignInboxLibraryToItems,
  findSeriesSyncItemIds,
  toggleInboxItemsSelection,
} from '../lib/inbox-helpers';
import { appQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type {
  AudibleRegion,
  BatchJob,
  CustomSearchLink,
  InboxConfigResponse,
  InboxStagedItem,
  LibrarySummary,
} from '../types/api';

export interface CachedInboxViewState {
  items: InboxStagedItem[];
  scannedAt: string | null;
  config: InboxConfigResponse | null;
}

const INBOX_VIEW_CACHE_KEY = [...queryKeys.inbox.all, 'view-state'] as const;

export function getCachedInboxViewState(): CachedInboxViewState | null {
  return appQueryClient.getQueryData<CachedInboxViewState>(INBOX_VIEW_CACHE_KEY) ?? null;
}

export function setCachedInboxViewState(next: CachedInboxViewState | null): void {
  if (next === null) {
    appQueryClient.removeQueries({ queryKey: INBOX_VIEW_CACHE_KEY });
  } else {
    appQueryClient.setQueryData(INBOX_VIEW_CACHE_KEY, next);
  }
}

export function clearInboxViewCache(): void {
  appQueryClient.removeQueries({ queryKey: queryKeys.inbox.all });
}

interface InboxPageProps {
  libraries: LibrarySummary[];
  librariesLoaded?: boolean;
  batchJobs: BatchJob[];
  inboxCount?: number;
  isUploading?: boolean;
  onStartUpload?: (
    files: PreparedInboxUploadFile[],
    options: { autoScan: boolean; region?: AudibleRegion; autoQuickMatch?: boolean }
  ) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onLibrariesChanged?: () => void;
  onInboxCountChanged?: (count?: number) => void;
}

export function InboxPage({
  libraries,
  librariesLoaded = true,
  batchJobs,
  inboxCount,
  isUploading = false,
  onStartUpload,
  onBatchJobStarted,
  onLibrariesChanged,
  onInboxCountChanged,
}: InboxPageProps) {
  const {
    customSearchLinks,
    searchLinksLayout,
    updatePreferences,
    isPlaying: isMainPlayerPlaying,
    togglePlay: toggleMainPlayerPlay,
  } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
    updatePreferences: s.updatePreferences,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
  }));

  const [linksRegionOverride, setLinksRegionOverride] = useState<AudibleRegion | null>(null);
  const handleLinksRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setLinksRegionOverride(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  const initialCachedState = useMemo(() => getCachedInboxViewState(), []);
  const hasCachedConfig = useCallback(() => getCachedInboxViewState()?.config != null, []);

  const inboxConfig = useInboxConfig({
    initialConfig: initialCachedState?.config ?? null,
    hasCachedConfig,
    onInboxCountChanged,
  });

  // Staged inbox items & local modal states
  const [items, setItems] = useState<InboxStagedItem[]>(() => initialCachedState?.items ?? []);
  const [scannedAt, setScannedAt] = useState<string | null>(
    () => initialCachedState?.scannedAt ?? null
  );
  const [scanError, setScanError] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [embeddedMetadataItem, setEmbeddedMetadataItem] = useState<InboxStagedItem | null>(null);
  const [ebookPreviewItem, setEbookPreviewItem] = useState<InboxStagedItem | null>(null);
  const [expandedTracksById, setExpandedTracksById] = useState<Set<string>>(() => new Set());
  const [coverLightbox, setCoverLightbox] = useState<{
    src: string;
    title: string;
    subtitle?: string | null;
  } | null>(null);
  const closeCoverLightbox = useCallback(() => setCoverLightbox(null), []);

  const [liveInboxCount, setLiveInboxCount] = useState<number>(inboxCount ?? 0);
  useEffect(() => {
    if (typeof inboxCount === 'number') {
      setLiveInboxCount(inboxCount);
    }
  }, [inboxCount]);

  useEffect(() => {
    if (ebookPreviewItem && !items.some((it) => it.id === ebookPreviewItem.id)) {
      setEbookPreviewItem(null);
    }
  }, [ebookPreviewItem, items]);

  const itemsRef = useRef<InboxStagedItem[]>(items);
  itemsRef.current = items;
  const scanGenerationRef = useRef(0);
  const isInboxLockedRef = useRef(false);

  const toggleMainPlayerPlayStable = useCallback(() => {
    void toggleMainPlayerPlay();
  }, [toggleMainPlayerPlay]);

  const {
    previewItemId,
    previewPlaying,
    previewLoading,
    previewTimeSec,
    previewError,
    stopItemPreview,
    handleToggleItemPreview,
    handleSeekItemPreview,
  } = useInboxAudioPreview({
    items,
    isMainPlayerPlaying,
    toggleMainPlayerPlay: toggleMainPlayerPlayStable,
  });

  const listView = useInboxListView({ items, libraries });

  const preview = useInboxPreview({
    itemsRef,
    setItems,
    scanGenerationRef,
    isInboxLockedRef,
    setScanError,
  });

  const clearExpandedTracks = useCallback(() => setExpandedTracksById(new Set()), []);
  const clearSearchQuery = useCallback(
    () => listView.setSearchQuery(''),
    [listView.setSearchQuery]
  );

  const lifecycle = useInboxBatchLifecycle({
    batchJobs,
    inboxCount,
    config: inboxConfig.config,
    loadingConfig: inboxConfig.loadingConfig,
    hasInitialCachedConfig: initialCachedState?.config != null,
    regionInput: inboxConfig.regionInput,
    autoQuickMatchInput: inboxConfig.autoQuickMatchInput,
    analyzeLoudnessInput: inboxConfig.analyzeLoudnessInput,
    items,
    itemsRef,
    setItems,
    scannedAt,
    setScannedAt,
    setLiveInboxCount,
    setScanError,
    scanGenerationRef,
    previewItemId,
    stopItemPreview,
    loadConfig: inboxConfig.loadConfig,
    runPreview: preview.runPreview,
    cancelAndClearPendingPreview: preview.cancelAndClearPendingPreview,
    flushPendingPreview: preview.flushPendingPreview,
    onClearExpandedTracks: clearExpandedTracks,
    onClearSearchQuery: clearSearchQuery,
    onBatchJobStarted,
    onLibrariesChanged,
    onInboxCountChanged,
  });

  isInboxLockedRef.current = lifecycle.isInboxLocked;

  const manualMatch = useInboxManualMatch({
    isInboxLocked: lifecycle.isInboxLocked,
    defaultRegion: inboxConfig.config?.audibleRegion ?? inboxConfig.regionInput,
    excludeTranslators:
      inboxConfig.config?.excludeTranslators ?? inboxConfig.excludeTranslatorsInput,
    updateItemAndPreview: preview.updateItemAndPreview,
  });

  const libraryById = useMemo(() => new Map(libraries.map((lib) => [lib.id, lib])), [libraries]);

  useEffect(() => {
    setCachedInboxViewState({ items, scannedAt, config: inboxConfig.config });
  }, [items, scannedAt, inboxConfig.config]);

  // Close mutating panels/modals, stop audio preview, and cancel pending previews while locked
  useEffect(() => {
    if (!lifecycle.isInboxLocked) return;
    preview.cancelAndClearPendingPreview();
    if (previewItemId) {
      stopItemPreview();
    }
    inboxConfig.setSettingsOpen(false);
    setUploadModalOpen(false);
    lifecycle.setScanConfirmOpen(false);
    inboxConfig.setBrowsing(false);
    setEmbeddedMetadataItem(null);
    setEbookPreviewItem(null);
    manualMatch.closeAudibleSearchModal();
    if (!lifecycle.importing) {
      lifecycle.setImportConfirmOpen(false);
    }
    if (!lifecycle.deleting) {
      lifecycle.setDeleteTargets(null);
      lifecycle.setDeleteError(null);
    }
  }, [
    inboxConfig.setBrowsing,
    inboxConfig.setSettingsOpen,
    lifecycle.deleting,
    lifecycle.importing,
    lifecycle.isInboxLocked,
    lifecycle.setDeleteError,
    lifecycle.setDeleteTargets,
    lifecycle.setImportConfirmOpen,
    lifecycle.setScanConfirmOpen,
    manualMatch.closeAudibleSearchModal,
    preview.cancelAndClearPendingPreview,
    previewItemId,
    stopItemPreview,
  ]);

  const handleToggleAll = useCallback(() => {
    if (lifecycle.isInboxLocked || listView.filteredItems.length === 0) return;
    preview.updateItemsAndPreview(
      (prev) => toggleInboxItemsSelection(prev, listView.filteredItems),
      250
    );
  }, [lifecycle.isInboxLocked, listView.filteredItems, preview.updateItemsAndPreview]);

  const handleBulkAssignLibrary = useCallback(
    (libId: string) => {
      if (lifecycle.isInboxLocked || !libId || listView.selectedItems.length === 0) return;
      const lib = libraryById.get(libId);
      const defaultFolderId = lib?.folders[0]?.id ?? '';
      const selectedIds = new Set(listView.selectedItems.map((it) => it.id));
      preview.updateItemsAndPreview((prev) =>
        assignInboxLibraryToItems(prev, selectedIds, libId, defaultFolderId)
      );
    },
    [libraryById, lifecycle.isInboxLocked, listView.selectedItems, preview.updateItemsAndPreview]
  );

  const toggleTracksExpanded = useCallback((id: string) => {
    setExpandedTracksById((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleItemPreviewStable = useCallback(
    (target: InboxStagedItem) => {
      if (lifecycle.isInboxLocked) return;
      void handleToggleItemPreview(target);
    },
    [handleToggleItemPreview, lifecycle.isInboxLocked]
  );

  const handleSeekItemPreviewStable = useCallback(
    (target: InboxStagedItem, deltaSec: number) => {
      if (lifecycle.isInboxLocked) return;
      handleSeekItemPreview(target, deltaSec);
    },
    [handleSeekItemPreview, lifecycle.isInboxLocked]
  );

  const handleSplitItemStable = useCallback(
    (it: InboxStagedItem) => {
      void lifecycle.handleSplitItem(it);
    },
    [lifecycle.handleSplitItem]
  );

  const handleOpenDeleteSingle = useCallback(
    (target: InboxStagedItem) => {
      lifecycle.openDeleteModal([target]);
    },
    [lifecycle.openDeleteModal]
  );

  const handleRevertEmbeddedFields = useCallback(
    (
      target: InboxStagedItem,
      fields: EmbeddedMetadataFieldKey[],
      source?: EmbeddedMetadataSource
    ) => {
      if (!(source ?? target.embeddedMetadata) || fields.length === 0) return;
      preview.updateItemAndPreview(target.id, (cur) =>
        revertEmbeddedMetadataFields(cur, fields, source)
      );
    },
    [preview.updateItemAndPreview]
  );

  const handleResetToEmbeddedMetadata = useCallback(
    (target: InboxStagedItem) => {
      if (!target.embeddedMetadata) return;
      preview.updateItemAndPreview(target.id, resetItemToEmbeddedMetadata);
    },
    [preview.updateItemAndPreview]
  );

  const getLinkedSeriesIds = useCallback(
    (itemId: string, mode: InboxGroupMode) => findSeriesSyncItemIds(itemsRef.current, itemId, mode),
    []
  );

  const handleCustomSearchLinksChange = useCallback(
    (links: CustomSearchLink[]) => {
      updatePreferences({ customSearchLinks: links });
    },
    [updatePreferences]
  );

  if (lifecycle.initialLoadPending || (!librariesLoaded && libraries.length === 0)) {
    return <PageLoadingPlaceholder active={true} variant="default" />;
  }

  const sharedItemProps: InboxItemSharedProps = {
    allItems: items,
    getLinkedSeriesIds,
    groupMode: listView.groupMode,
    libraries,
    libraryById,
    inboxPath: inboxConfig.config?.inboxPath,
    defaultAudibleRegion: inboxConfig.config?.audibleRegion,
    linksRegionOverride,
    customSearchLinks,
    searchLinksLayout,
    expandedTracksById,
    previewItemId,
    previewPlaying,
    previewLoading,
    previewTimeSec,
    previewError,
    disableDelete: lifecycle.isScanning || lifecycle.isInboxLocked,
    locked: lifecycle.isInboxLocked,
    highlightedItemId: listView.highlightedItemId,
    splittingItemId: lifecycle.splittingItemId,
    onJumpToItem: listView.handleJumpToItem,
    onSplitItem: handleSplitItemStable,
    onUpdateItemAndPreview: preview.updateItemAndPreview,
    onUpdateItemsAndPreview: preview.updateItemsAndPreview,
    onToggleTracksExpanded: toggleTracksExpanded,
    onToggleItemPreview: handleToggleItemPreviewStable,
    onSeekItemPreview: handleSeekItemPreviewStable,
    onOpenAudibleSearchModal: manualMatch.openAudibleSearchModal,
    onOpenEmbeddedMetadataModal: setEmbeddedMetadataItem,
    onOpenEbookPreview: setEbookPreviewItem,
    onOpenDeleteModal: handleOpenDeleteSingle,
    onOpenCoverLightbox: setCoverLightbox,
    onLinksRegionChange: handleLinksRegionChange,
    onCustomSearchLinksChange: handleCustomSearchLinksChange,
  };

  return (
    <div className="space-y-3">
      <InboxPageHeader
        loadingConfig={inboxConfig.loadingConfig}
        config={inboxConfig.config}
        settingsOpen={inboxConfig.settingsOpen}
        isInboxLocked={lifecycle.isInboxLocked}
        hasUploadHandler={Boolean(onStartUpload)}
        isUploading={isUploading}
        isScanning={lifecycle.isScanning}
        isDeletingJob={lifecycle.isDeletingJob}
        isImporting={lifecycle.isImporting}
        itemCount={items.length}
        selectedCount={listView.selectedItems.length}
        selectedReadyCount={listView.selectedReadyItems.length}
        onToggleSettings={() => {
          if (!lifecycle.isInboxLocked) {
            inboxConfig.setSettingsOpen((prev) => {
              if (prev) inboxConfig.resetConfigDrafts();
              return !prev;
            });
          }
        }}
        onOpenUploadModal={() => setUploadModalOpen(true)}
        onOpenScanConfirm={lifecycle.openScanConfirmModal}
        onOpenDeleteSelected={() => lifecycle.openDeleteModal(listView.selectedItems)}
        onOpenImportConfirm={() => {
          if (listView.selectedReadyItems.length > 0 && !lifecycle.isInboxLocked) {
            lifecycle.setImportConfirmOpen(true);
          }
        }}
      />

      <div className="mx-auto max-w-6xl space-y-3">
        {inboxConfig.config?.inboxPath && (
          <div className="flex items-center justify-between gap-3 px-0.5 text-[11px] text-stone-500">
            <span className="min-w-0 truncate font-mono">
              Inbox: <span className="text-stone-400">{inboxConfig.config.inboxPath}</span>
            </span>
            {scannedAt && (
              <span className="shrink-0 tabular-nums">
                Scanned {new Date(scannedAt).toLocaleTimeString()}
              </span>
            )}
          </div>
        )}

        {uploadModalOpen && (
          <InboxUploadModal
            isOpen={uploadModalOpen}
            inboxPath={inboxConfig.config?.inboxPath ?? null}
            isUploading={isUploading}
            onClose={() => setUploadModalOpen(false)}
            onStartUpload={(files, opts) => {
              onStartUpload?.(files, {
                autoScan: opts.autoScan,
                region: inboxConfig.config?.audibleRegion ?? inboxConfig.regionInput,
                autoQuickMatch:
                  inboxConfig.config?.autoQuickMatch ?? inboxConfig.autoQuickMatchInput,
              });
            }}
          />
        )}

        {inboxConfig.settingsOpen && (
          <InboxConfigPanel
            config={inboxConfig.config}
            libraries={libraries}
            inboxPathInput={inboxConfig.inboxPathInput}
            defaultLibraryIdInput={inboxConfig.defaultLibraryIdInput}
            regionInput={inboxConfig.regionInput}
            autoQuickMatchInput={inboxConfig.autoQuickMatchInput}
            excludeTranslatorsInput={inboxConfig.excludeTranslatorsInput}
            analyzeLoudnessInput={inboxConfig.analyzeLoudnessInput}
            routingRulesInput={inboxConfig.routingRulesInput}
            savingConfig={inboxConfig.savingConfig}
            isDirty={inboxConfig.isConfigDirty}
            configError={inboxConfig.configError}
            onInboxPathChange={inboxConfig.setInboxPathInput}
            onDefaultLibraryIdChange={inboxConfig.setDefaultLibraryIdInput}
            onRegionChange={inboxConfig.setRegionInput}
            onAutoQuickMatchChange={inboxConfig.setAutoQuickMatchInput}
            onExcludeTranslatorsChange={inboxConfig.setExcludeTranslatorsInput}
            onAnalyzeLoudnessChange={inboxConfig.setAnalyzeLoudnessInput}
            onRoutingRulesChange={inboxConfig.setRoutingRulesInput}
            onOpenFolderBrowser={inboxConfig.openFolderBrowser}
            onSaveConfig={(e) => void inboxConfig.handleSaveConfig(e)}
            onClose={() => {
              inboxConfig.resetConfigDrafts();
              inboxConfig.setSettingsOpen(false);
            }}
          />
        )}

        <InboxStatusBanners
          scanError={scanError}
          showLockBanner={lifecycle.showLockBanner}
          isImporting={lifecycle.isImporting}
          isDeletingJob={lifecycle.isDeletingJob}
          activeImportJob={lifecycle.activeImportJob}
          activeDeleteJob={lifecycle.activeDeleteJob}
          activeScanJob={lifecycle.activeScanJob}
        />

        <InboxEmptyState
          loadingConfig={inboxConfig.loadingConfig}
          itemCount={items.length}
          isScanning={lifecycle.isScanning}
          activeScanJob={lifecycle.activeScanJob}
          config={inboxConfig.config}
          liveInboxCount={liveInboxCount}
          scannedAt={scannedAt}
          isInboxLocked={lifecycle.isInboxLocked}
          onOpenScanConfirm={lifecycle.openScanConfirmModal}
        />

        <InboxToolbar
          itemCount={items.length}
          filteredCount={listView.filteredItems.length}
          searchQuery={listView.searchQuery}
          trimmedSearchQuery={listView.trimmedSearchQuery}
          groupMode={listView.groupMode}
          sortBy={listView.sortBy}
          sortDir={listView.sortDir}
          allFilteredSelected={listView.allFilteredSelected}
          selectedCount={listView.selectedItems.length}
          selectedReadyCount={listView.selectedReadyItems.length}
          previewing={preview.previewing}
          isInboxLocked={lifecycle.isInboxLocked}
          libraries={libraries}
          onSearchChange={listView.handleSearchChange}
          onGroupModeChange={listView.handleGroupModeChange}
          onSortByChange={listView.handleSortByChange}
          onToggleSortDir={listView.handleToggleSortDir}
          onToggleAll={handleToggleAll}
          onBulkAssignLibrary={handleBulkAssignLibrary}
        />

        {listView.groupedItems.length > 0 && (
          <InboxVirtualizedList
            inboxListRef={listView.inboxListRef}
            inboxVirtual={listView.inboxVirtual}
            virtualRows={listView.virtualRows}
            groupMetaByKey={listView.groupMetaByKey}
            groupMode={listView.groupMode}
            libraries={libraries}
            libraryById={libraryById}
            isInboxLocked={lifecycle.isInboxLocked}
            sharedItemProps={sharedItemProps}
            onUpdateItemsAndPreview={preview.updateItemsAndPreview}
          />
        )}

        {inboxConfig.browsing && (
          <InboxDirBrowserModal
            browseData={inboxConfig.browseData}
            browseLoading={inboxConfig.browseLoading}
            browseError={inboxConfig.browseError}
            onLoadDirectory={(dirPath) => void inboxConfig.loadDirectory(dirPath)}
            onSelectFolder={(dirPath) => {
              inboxConfig.setInboxPathInput(dirPath);
              inboxConfig.setBrowsing(false);
            }}
            onClose={() => inboxConfig.setBrowsing(false)}
          />
        )}

        {manualMatch.matchingItem && (
          <InboxManualMatchModal
            matchingItem={manualMatch.matchingItem}
            matchProvider={manualMatch.matchProvider}
            matchRegion={manualMatch.matchRegion}
            matchMediaType={manualMatch.matchMediaType}
            onBatchJobStarted={onBatchJobStarted}
            providerOptions={manualMatch.matchProviderOptions}
            matchQueryTitle={manualMatch.matchQueryTitle}
            matchQueryAuthor={manualMatch.matchQueryAuthor}
            matchQueryNarrator={manualMatch.matchQueryNarrator}
            matchQueryPublisher={manualMatch.matchQueryPublisher}
            matchQuerySeries={manualMatch.matchQuerySeries}
            matchQuerySeriesIndex={manualMatch.matchQuerySeriesIndex}
            matchQueryAsin={manualMatch.matchQueryAsin}
            matchSearching={manualMatch.matchSearching}
            matchHasSearched={manualMatch.matchHasSearched}
            matchSearchError={manualMatch.matchSearchError}
            matchResults={manualMatch.matchResults}
            matchConfidences={manualMatch.matchConfidences}
            matchSearchInfo={manualMatch.matchSearchInfo}
            onMediaTypeChange={manualMatch.handleMediaTypeChange}
            onProviderChange={manualMatch.handleProviderChange}
            onRegionChange={manualMatch.handleRegionChange}
            onTitleChange={manualMatch.setMatchQueryTitle}
            onAuthorChange={manualMatch.setMatchQueryAuthor}
            onNarratorChange={manualMatch.setMatchQueryNarrator}
            onPublisherChange={manualMatch.setMatchQueryPublisher}
            onSeriesChange={manualMatch.setMatchQuerySeries}
            onSeriesIndexChange={manualMatch.setMatchQuerySeriesIndex}
            onAsinChange={manualMatch.setMatchQueryAsin}
            onSearch={manualMatch.handleSearch}
            onApplyMatch={manualMatch.applyAudibleMatch}
            onApplyAudioCredits={manualMatch.handleApplyAudioCredits}
            onAudioTranscriptDetected={manualMatch.handleAudioTranscriptDetected}
            onPreviewCover={setCoverLightbox}
            previewActive={previewItemId === manualMatch.matchingItem.id}
            previewPlaying={previewPlaying}
            previewLoading={previewLoading}
            previewTimeSec={previewItemId === manualMatch.matchingItem.id ? previewTimeSec : 0}
            previewError={
              previewError?.itemId === manualMatch.matchingItem.id ? previewError.message : null
            }
            onTogglePreview={() => {
              if (manualMatch.matchingItem) void handleToggleItemPreview(manualMatch.matchingItem);
            }}
            onSeekPreview={(deltaSec) => {
              if (manualMatch.matchingItem)
                handleSeekItemPreview(manualMatch.matchingItem, deltaSec);
            }}
            onOpenEbookPreview={() => setEbookPreviewItem(manualMatch.matchingItem)}
            onClose={manualMatch.closeAudibleSearchModal}
          />
        )}

        {embeddedMetadataItem && (
          <InboxEmbeddedMetadataModal
            item={embeddedMetadataItem}
            locked={lifecycle.isInboxLocked}
            onResetToEmbedded={handleResetToEmbeddedMetadata}
            onRevertFields={handleRevertEmbeddedFields}
            onClose={() => setEmbeddedMetadataItem(null)}
          />
        )}

        {ebookPreviewItem && (
          <InboxEbookPreviewModal
            item={ebookPreviewItem}
            onClose={() => setEbookPreviewItem(null)}
          />
        )}

        {coverLightbox && (
          <CoverLightbox
            src={coverLightbox.src}
            title={coverLightbox.title}
            subtitle={coverLightbox.subtitle}
            onClose={closeCoverLightbox}
          />
        )}

        {lifecycle.scanConfirmOpen && (
          <InboxScanConfirmModal
            inboxPath={inboxConfig.config?.inboxPath ?? null}
            region={inboxConfig.config?.audibleRegion ?? inboxConfig.regionInput}
            autoQuickMatch={inboxConfig.config?.autoQuickMatch ?? inboxConfig.autoQuickMatchInput}
            items={items}
            liveInboxCount={liveInboxCount}
            scannedAt={scannedAt}
            starting={lifecycle.scanning}
            onConfirm={(opts) => void lifecycle.handleScanInbox(opts)}
            onClose={() => lifecycle.setScanConfirmOpen(false)}
          />
        )}

        {lifecycle.importConfirmOpen && (
          <InboxImportConfirmModal
            items={listView.selectedReadyItems}
            skippedSelectedCount={Math.max(
              0,
              listView.selectedItems.length - listView.selectedReadyItems.length
            )}
            libraryById={libraryById}
            analyzeLoudness={
              inboxConfig.config?.analyzeLoudness ?? inboxConfig.analyzeLoudnessInput
            }
            importing={lifecycle.importing}
            onConfirm={() => void lifecycle.handleImportSelected(listView.selectedReadyItems)}
            onClose={() => lifecycle.setImportConfirmOpen(false)}
          />
        )}

        {lifecycle.deleteTargets && (
          <InboxDeleteConfirmModal
            targets={lifecycle.deleteTargets}
            deleting={lifecycle.deleting}
            deleteError={lifecycle.deleteError}
            onConfirm={(mode) => void lifecycle.handleConfirmDelete(mode)}
            onClose={() => {
              lifecycle.setDeleteTargets(null);
              lifecycle.setDeleteError(null);
            }}
          />
        )}

        <InboxHistorySection />
      </div>
    </div>
  );
}
