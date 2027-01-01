import {
  AlertTriangle,
  FolderInput,
  Loader2,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { InboxConfigResponse } from '../../types/api';
import { PageHeader } from '../ui/PageHeader';

interface InboxPageHeaderProps {
  loadingConfig: boolean;
  config: InboxConfigResponse | null;
  settingsOpen: boolean;
  isInboxLocked: boolean;
  hasUploadHandler: boolean;
  isUploading: boolean;
  isScanning: boolean;
  isDeletingJob: boolean;
  isImporting: boolean;
  itemCount: number;
  selectedCount: number;
  selectedReadyCount: number;
  onToggleSettings: () => void;
  onOpenUploadModal: () => void;
  onOpenScanConfirm: () => void;
  onOpenDeleteSelected: () => void;
  onOpenImportConfirm: () => void;
}

export function InboxPageHeader({
  loadingConfig,
  config,
  settingsOpen,
  isInboxLocked,
  hasUploadHandler,
  isUploading,
  isScanning,
  isDeletingJob,
  isImporting,
  itemCount,
  selectedCount,
  selectedReadyCount,
  onToggleSettings,
  onOpenUploadModal,
  onOpenScanConfirm,
  onOpenDeleteSelected,
  onOpenImportConfirm,
}: InboxPageHeaderProps) {
  const { t } = useTranslation('inbox');

  return (
    <PageHeader
      singleRow
      innerClassName="mx-auto max-w-6xl"
      left={
        <>
          <h1 className="truncate text-lg font-bold text-stone-100">{t('title')}</h1>
          {!loadingConfig && config && !config.valid && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
              <AlertTriangle className="h-3 w-3" />
              {config.inboxPath ? t('status.invalidPath') : t('status.notConfigured')}
            </span>
          )}
        </>
      }
      controls={
        <>
          <button
            type="button"
            onClick={onToggleSettings}
            disabled={isInboxLocked}
            aria-label={t('actions.configureAria')}
            title={t('actions.configure')}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3 ${
              settingsOpen
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
            <span className="hidden sm:inline">{t('actions.configure')}</span>
          </button>

          {hasUploadHandler && (
            <button
              type="button"
              onClick={onOpenUploadModal}
              disabled={!config?.valid || isUploading || isInboxLocked}
              aria-label={isUploading ? t('actions.uploading') : t('actions.upload')}
              title={isUploading ? t('actions.uploading') : t('actions.upload')}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-stone-700 bg-stone-900 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3"
            >
              {isUploading ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
              ) : (
                <Upload className="h-4 w-4 shrink-0 text-amber-400 sm:h-3.5 sm:w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isUploading ? t('actions.uploading') : t('actions.upload')}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenScanConfirm}
            disabled={isScanning || !config?.valid || isInboxLocked}
            aria-label={isScanning ? t('actions.scanningAria') : t('actions.scan')}
            title={isScanning ? t('actions.scanning') : t('actions.scan')}
            className={`inline-flex h-9 items-center justify-center rounded-xl bg-amber-500 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-3 ${
              itemCount > 0 ? 'w-9' : 'gap-1.5 px-2.5'
            }`}
          >
            {isScanning ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            )}
            {itemCount === 0 && (
              <span className="sm:hidden">
                {isScanning ? t('actions.scanning') : t('actions.scanShort')}
              </span>
            )}
            <span className="hidden sm:inline">
              {isScanning ? t('actions.scanning') : t('actions.scan')}
            </span>
          </button>

          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onOpenDeleteSelected}
              disabled={isScanning || isInboxLocked}
              aria-label={t('actions.deleteSelected', { count: selectedCount })}
              title={t('actions.deleteSelected', { count: selectedCount })}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto md:gap-1.5 md:px-3"
            >
              {isDeletingJob ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="hidden md:inline lg:hidden">
                {t('actions.deleteShort', { count: selectedCount })}
              </span>
              <span className="hidden lg:inline">
                {t('actions.deleteSelected', { count: selectedCount })}
              </span>
            </button>
          )}

          {itemCount > 0 && (
            <button
              type="button"
              onClick={onOpenImportConfirm}
              disabled={selectedReadyCount === 0 || isScanning || isInboxLocked}
              aria-label={t('actions.importSelected', { count: selectedReadyCount })}
              title={t('actions.importSelected', { count: selectedReadyCount })}
              className="theme-accent-2-solid inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 md:gap-2 md:px-3.5"
            >
              {isImporting ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <FolderInput className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="md:hidden">
                {t('actions.importShort', { count: selectedReadyCount })}
              </span>
              <span className="hidden md:inline">
                {t('actions.importSelected', { count: selectedReadyCount })}
              </span>
            </button>
          )}
        </>
      }
    />
  );
}
