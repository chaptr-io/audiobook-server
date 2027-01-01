import { AlertCircle, FileAudio, FolderOpen, FolderPlus, Trash2, Upload, X } from 'lucide-react';
import { type DragEvent, useCallback, useMemo, useRef, useState } from 'react';
import { isEbookFilename } from '../../lib/ebook-formats';
import { formatBytes } from '../../lib/format';
import type { PreparedInboxUploadFile } from '../../lib/useInboxUpload';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';

export type { PreparedInboxUploadFile };
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';

export interface QueuedUploadFile {
  id: string;
  file: File;
  /** Relative path from folder picker/drop if available, otherwise null */
  sourceRelativePath: string | null;
}

const ACCEPTED_EXTENSIONS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.epub',
  '.pdf',
  '.azw3',
  '.mobi',
  '.azw',
  '.fb2',
  '.fbz',
  '.cbz',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.cue',
  '.nfo',
  '.opf',
  '.json',
  '.txt',
]);

const ACCEPT_ATTR =
  '.m4b,.mp3,.m4a,.mp4,.ogg,.opus,.epub,.pdf,.azw3,.mobi,.azw,.fb2,.fb2.zip,.fbz,.cbz,.jpg,.jpeg,.png,.webp,.cue,.nfo,.opf,.json,.txt';

function getExtension(filename: string): string {
  if (isEbookFilename(filename)) {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.fb2.zip')) return '.fb2';
  }
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function sanitizeFolderName(raw: string): string {
  return raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
}

interface InboxUploadModalProps {
  isOpen: boolean;
  inboxPath: string | null;
  isUploading: boolean;
  onClose: () => void;
  onStartUpload: (files: PreparedInboxUploadFile[], options: { autoScan: boolean }) => void;
}

const VIRTUALIZE_UPLOAD_LIST_THRESHOLD = 50;

function VirtualizedUploadFileList({
  queuedFiles,
  cleanFolder,
  onRemove,
}: {
  queuedFiles: QueuedUploadFile[];
  cleanFolder: string;
  onRemove: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: queuedFiles.length,
    estimateSize: () => 48,
    scrollElementRef: scrollRef,
    overscan: 6,
    getItemKey: (index) => queuedFiles[index]?.id ?? index,
  });

  return (
    <div
      ref={scrollRef}
      className="max-h-48 overflow-y-auto rounded-xl border border-stone-800 bg-stone-900/40"
    >
      <ul className="relative" style={{ height: totalSize }}>
        {virtualItems.map((virtualRow) => {
          const q = queuedFiles[virtualRow.index];
          if (!q) return null;
          const displayPath = q.sourceRelativePath
            ? q.sourceRelativePath
            : cleanFolder
              ? `${cleanFolder}/${q.file.name}`
              : q.file.name;
          return (
            <li
              key={virtualRow.key}
              ref={measureElement}
              data-index={virtualRow.index}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualRow.start}px)`,
              }}
              className="flex items-center justify-between gap-2 border-b border-stone-800/80 px-3 py-2 text-xs last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-stone-200" title={displayPath}>
                  {displayPath}
                </div>
                <div className="text-[11px] text-stone-500">{formatBytes(q.file.size)}</div>
              </div>
              <button
                type="button"
                onClick={() => onRemove(q.id)}
                className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-800 hover:text-rose-300"
                aria-label={`Remove ${q.file.name}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function InboxUploadModal({
  isOpen,
  inboxPath,
  isUploading,
  onClose,
  onStartUpload,
}: InboxUploadModalProps) {
  const [queuedFiles, setQueuedFiles] = useState<QueuedUploadFile[]>([]);
  const [folderName, setFolderName] = useState('');
  const [autoScan, setAutoScan] = useState(true);
  const [skippedCount, setSkippedCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const handleClose = useCallback(() => {
    setQueuedFiles([]);
    setFolderName('');
    setSkippedCount(0);
    setIsDragging(false);
    onClose();
  }, [onClose]);

  const supportsDirectoryPicker = useMemo(() => {
    if (typeof document === 'undefined') return false;
    const input = document.createElement('input');
    return 'webkitdirectory' in input;
  }, []);

  const addFiles = useCallback((incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;

    let skipped = 0;
    const accepted: QueuedUploadFile[] = [];

    for (const file of arr) {
      const ext = getExtension(file.name);
      if (!ACCEPTED_EXTENSIONS.has(ext)) {
        skipped += 1;
        continue;
      }
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath?.trim() || null;
      accepted.push({
        id: `${file.name}:${file.size}:${file.lastModified}:${Math.random().toString(36).slice(2, 8)}`,
        file,
        sourceRelativePath: rel,
      });
    }

    if (skipped > 0) {
      setSkippedCount((prev) => prev + skipped);
    }

    if (accepted.length > 0) {
      setQueuedFiles((prev) => {
        const normalizeKey = (q: QueuedUploadFile) =>
          (q.sourceRelativePath ?? q.file.name)
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .toLowerCase();
        const existingKeys = new Set(prev.map(normalizeKey));
        const deduped: QueuedUploadFile[] = [];
        for (const q of accepted) {
          const key = normalizeKey(q);
          if (existingKeys.has(key)) continue;
          existingKeys.add(key);
          deduped.push(q);
        }
        return [...prev, ...deduped];
      });
    }
  }, []);

  const hasLooseFiles = useMemo(
    () => queuedFiles.some((q) => !q.sourceRelativePath),
    [queuedFiles]
  );

  const totalBytes = useMemo(
    () => queuedFiles.reduce((sum, q) => sum + q.file.size, 0),
    [queuedFiles]
  );

  const cleanFolder = sanitizeFolderName(folderName);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);

    const items = e.dataTransfer?.items;
    if (items && items.length > 0 && typeof items[0]?.webkitGetAsEntry === 'function') {
      const entries: FileSystemEntry[] = [];
      for (let i = 0; i < items.length; i++) {
        const entry = items[i]?.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
      if (entries.some((entry) => entry.isDirectory)) {
        const readEntry = async (entry: FileSystemEntry, prefix = ''): Promise<File[]> => {
          if (entry.isFile) {
            return new Promise<File[]>((resolve) => {
              (entry as FileSystemFileEntry).file(
                (file) => {
                  if (prefix) {
                    try {
                      Object.defineProperty(file, 'webkitRelativePath', {
                        value: `${prefix}${file.name}`,
                        configurable: true,
                      });
                    } catch {
                      // ignore read-only property
                    }
                  }
                  resolve([file]);
                },
                () => resolve([])
              );
            });
          }
          if (entry.isDirectory) {
            const reader = (entry as FileSystemDirectoryEntry).createReader();
            const children: FileSystemEntry[] = [];
            await new Promise<void>((resolve) => {
              const readBatch = () => {
                reader.readEntries(
                  (batch) => {
                    if (batch.length === 0) {
                      resolve();
                      return;
                    }
                    children.push(...batch);
                    readBatch();
                  },
                  () => resolve()
                );
              };
              readBatch();
            });
            const nested = await Promise.all(
              children.map((child) => readEntry(child, `${prefix}${entry.name}/`))
            );
            return nested.flat();
          }
          return [];
        };

        void Promise.all(entries.map((entry) => readEntry(entry))).then((nested) => {
          const files = nested.flat();
          if (files.length > 0) {
            addFiles(files);
          }
        });
        return;
      }
    }

    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      addFiles(e.dataTransfer.files);
    }
  };

  const handleSubmit = () => {
    if (queuedFiles.length === 0) return;
    const seenTargets = new Set<string>();
    const prepared: PreparedInboxUploadFile[] = [];
    for (const q of queuedFiles) {
      const targetRel = q.sourceRelativePath
        ? q.sourceRelativePath.replace(/\\/g, '/').replace(/^\/+/, '')
        : cleanFolder
          ? `${cleanFolder}/${q.file.name}`
          : q.file.name;
      const targetKey = targetRel.toLowerCase();
      if (seenTargets.has(targetKey)) continue;
      seenTargets.add(targetKey);
      prepared.push({ file: q.file, relativePath: targetRel });
    }
    if (prepared.length === 0) return;

    onStartUpload(prepared, { autoScan });
    handleClose();
  };

  if (!isOpen) return null;

  return (
    <Modal
      variant="dialog"
      onClose={handleClose}
      ariaLabel="Upload Books to Inbox"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-xl rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-stone-100">
            <Upload className="h-4 w-4 text-amber-400" />
            Upload Books to Inbox
          </h2>
          {inboxPath && (
            <p className="mt-0.5 truncate font-mono text-[11px] text-stone-500">{inboxPath}</p>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
          aria-label="Close upload dialog"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {/* Hidden inputs */}
        <input
          ref={fileInputRef}
          id="inbox-upload-files-input"
          name="inboxUploadFiles"
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        {supportsDirectoryPicker && (
          <input
            ref={folderInputRef}
            id="inbox-upload-folder-input"
            name="inboxUploadFolder"
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        )}

        {/* Picker / Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
            isDragging ? 'border-amber-400 bg-amber-500/10' : 'border-stone-700/80 bg-stone-900/50'
          }`}
        >
          <Upload className="mx-auto h-7 w-7 text-amber-400" />
          <p className="mt-2 text-sm font-medium text-stone-200">
            Select audiobook or ebook files to upload
          </p>
          <p className="mt-1 text-xs text-stone-400">
            Supports .m4b, .mp3, .m4a, .opus, .ogg, audio-only .mp4, .epub ebooks, cover images, and
            sidecar files (.cue, .nfo, .opf, .json).
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <FileAudio className="h-4 w-4" />
              Choose Files
            </button>
            {supportsDirectoryPicker && (
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-sm font-medium text-stone-200 transition hover:bg-stone-700"
              >
                <FolderOpen className="h-4 w-4 text-amber-400" />
                Choose Folder
              </button>
            )}
          </div>
        </div>

        {skippedCount > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Skipped {skippedCount} unsupported {skippedCount === 1 ? 'file' : 'files'}. Only
              audio, cover image, and sidecar files can be uploaded.
            </span>
          </div>
        )}

        {/* Optional folder name for loose files */}
        {hasLooseFiles && (
          <div className="rounded-xl border border-stone-800 bg-stone-900/60 p-3.5">
            <label
              htmlFor="inbox-upload-folder"
              className="flex items-center gap-1.5 text-xs font-medium text-stone-200"
            >
              <FolderPlus className="h-3.5 w-3.5 text-amber-400" />
              Book Folder Name <span className="font-normal text-stone-500">(optional)</span>
            </label>
            <p className="mt-0.5 text-[11px] text-stone-400">
              Group multiple loose tracks into one inbox subfolder so they stage as a single book.
              Leave blank for standalone .m4b files.
            </p>
            <ClearableInput
              id="inbox-upload-folder"
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              onClear={() => setFolderName('')}
              wrapperClassName="mt-2 w-full"
              placeholder="e.g. Project Hail Mary"
              className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
        )}

        {/* Selected files list */}
        {queuedFiles.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-stone-400">
              <span>
                {queuedFiles.length} {queuedFiles.length === 1 ? 'file' : 'files'} selected (
                {formatBytes(totalBytes)})
              </span>
              <button
                type="button"
                onClick={() => {
                  setQueuedFiles([]);
                  setSkippedCount(0);
                }}
                className="text-stone-400 transition hover:text-rose-300"
              >
                Clear all
              </button>
            </div>
            {queuedFiles.length > VIRTUALIZE_UPLOAD_LIST_THRESHOLD ? (
              <VirtualizedUploadFileList
                queuedFiles={queuedFiles}
                cleanFolder={cleanFolder}
                onRemove={(id) => setQueuedFiles((prev) => prev.filter((item) => item.id !== id))}
              />
            ) : (
              <ul className="max-h-48 divide-y divide-stone-800/80 overflow-y-auto rounded-xl border border-stone-800 bg-stone-900/40">
                {queuedFiles.map((q) => {
                  const displayPath = q.sourceRelativePath
                    ? q.sourceRelativePath
                    : cleanFolder
                      ? `${cleanFolder}/${q.file.name}`
                      : q.file.name;
                  return (
                    <li
                      key={q.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-stone-200" title={displayPath}>
                          {displayPath}
                        </div>
                        <div className="text-[11px] text-stone-500">{formatBytes(q.file.size)}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setQueuedFiles((prev) => prev.filter((item) => item.id !== q.id))
                        }
                        className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-800 hover:text-rose-300"
                        aria-label={`Remove ${q.file.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Auto-scan toggle */}
        <label
          htmlFor="inbox-upload-auto-scan"
          className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-stone-800/80 bg-stone-900/40 px-3.5 py-2.5 text-xs text-stone-200"
        >
          <input
            id="inbox-upload-auto-scan"
            name="inboxUploadAutoScan"
            type="checkbox"
            checked={autoScan}
            onChange={(e) => setAutoScan(e.target.checked)}
            className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
          />
          <span>Scan &amp; stage uploaded books automatically when upload finishes</span>
        </label>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 bg-stone-900/60 px-5 py-3.5">
        <button
          type="button"
          onClick={handleClose}
          className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-sm font-medium text-stone-300 transition hover:bg-stone-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={queuedFiles.length === 0 || isUploading}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Upload className="h-4 w-4" />
          {isUploading
            ? 'Upload in Progress…'
            : `Upload ${queuedFiles.length > 0 ? queuedFiles.length : ''} ${queuedFiles.length === 1 ? 'File' : 'Files'}`}
        </button>
      </div>
    </Modal>
  );
}
