import { ArrowLeft, Folder, Home, Loader2, X } from 'lucide-react';
import type { FilesystemBrowseResponse } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface InboxDirBrowserModalProps {
  browseData: FilesystemBrowseResponse | null;
  browseLoading: boolean;
  browseError: string | null;
  onLoadDirectory: (dirPath: string) => void;
  onSelectFolder: (dirPath: string) => void;
  onClose: () => void;
}

export function InboxDirBrowserModal({
  browseData,
  browseLoading,
  browseError,
  onLoadDirectory,
  onSelectFolder,
  onClose,
}: InboxDirBrowserModalProps) {
  return (
    <Modal
      onClose={onClose}
      disableClose={browseLoading}
      ariaLabel="Select Inbox Directory"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-lg rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-3.5">
        <h3 className="text-sm font-semibold text-stone-100">Select Inbox Directory</h3>
        <button
          type="button"
          disabled={browseLoading}
          onClick={onClose}
          aria-label="Close directory browser"
          className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-stone-800 bg-stone-950/60 px-4 py-2.5">
        <button
          type="button"
          disabled={!browseData?.parentPath || browseLoading}
          onClick={() => browseData?.parentPath && onLoadDirectory(browseData.parentPath)}
          className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-40"
          aria-label="Parent folder"
          title="Parent folder"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!browseData?.defaultPath || browseLoading}
          onClick={() => browseData?.defaultPath && onLoadDirectory(browseData.defaultPath)}
          className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-40"
          aria-label="Default audiobooks folder"
          title="Default audiobooks folder"
        >
          <Home className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-stone-200">
          {browseData?.currentPath ?? 'Loading…'}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {browseLoading ? (
          <div className="flex items-center justify-center py-8 text-stone-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : browseError ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
            {browseError}
          </div>
        ) : browseData && browseData.directories.length > 0 ? (
          <div className="space-y-1">
            {browseData.directories.map((dir) => (
              <button
                key={dir.fullPath}
                type="button"
                onClick={() => onLoadDirectory(dir.fullPath)}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-stone-200 hover:bg-stone-800"
              >
                <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                <span className="truncate">{dir.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-xs text-stone-500">No subdirectories found</p>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3">
        <button
          type="button"
          disabled={browseLoading}
          onClick={onClose}
          className="rounded-xl border border-stone-700 px-3.5 py-1.5 text-sm text-stone-300 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={browseLoading || !browseData?.currentPath}
          onClick={() => {
            if (browseData?.currentPath) {
              onSelectFolder(browseData.currentPath);
            }
          }}
          className="rounded-xl bg-amber-500 px-4 py-1.5 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
        >
          Select This Folder
        </button>
      </div>
    </Modal>
  );
}
