import { type Dispatch, type SetStateAction, useRef } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  Folder,
  FolderOpen,
  Loader2,
  MoreVertical,
  Trash2,
} from 'lucide-react';
import { LibraryFileTypeIcon } from '../../lib/file-type-icon';
import { formatBytes } from '../../lib/format';
import { Menu } from '@base-ui/react/menu';
import { getFloatingViewportPadding } from '../../lib/floating-viewport';
import type { LibraryFilesTreeRow } from '../../lib/library-files-tree';
import { useWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BookDetail, LibraryFile } from '../../types/api';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';

const LIBRARY_FILE_ROW_HEIGHT = 40;

export interface BookLibraryFilesAccordionProps {
  detail: BookDetail | null;
  open: boolean;
  onToggle: () => void;
  bookFiles: { libraryFiles: LibraryFile[] } | null;
  bookFilesLoading: boolean;
  bookFilesError: string | null;
  libraryFileRows: LibraryFilesTreeRow[];
  canDownload: boolean;
  isAdmin: boolean;
  deletingFilePath: string | null;
  openMenuKey: string | null;
  onSetOpenMenuKey: Dispatch<SetStateAction<string | null>>;
  onRetryLoadFiles: () => void;
  onToggleLibraryDir: (relativePath: string) => void;
  onToggleSiblingDir: (relativePath: string) => void;
  onDeleteLibraryFile: (file: LibraryFile) => void;
}

export function BookLibraryFilesAccordion({
  detail,
  open,
  onToggle,
  bookFiles,
  bookFilesLoading,
  bookFilesError,
  libraryFileRows,
  canDownload,
  isAdmin,
  deletingFilePath,
  openMenuKey,
  onSetOpenMenuKey,
  onRetryLoadFiles,
  onToggleLibraryDir,
  onToggleSiblingDir,
  onDeleteLibraryFile,
}: BookLibraryFilesAccordionProps) {
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const fileRowsKey = `${detail?.id ?? ''}:${libraryFileRows.length}`;
  const { startIndex, endIndex, topPadding, bottomPadding } = useWindowVirtualizer({
    count: open && detail ? libraryFileRows.length : 0,
    rowHeight: LIBRARY_FILE_ROW_HEIGHT,
    containerRef: tbodyRef,
    overscan: 12,
    rowGapPx: 0,
    resetKey: fileRowsKey,
  });
  const visibleRows = endIndex >= startIndex ? libraryFileRows.slice(startIndex, endIndex + 1) : [];

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <FolderOpen className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Library Files</span>
          {bookFiles !== null && (
            <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
              {bookFiles.libraryFiles.length}
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80">
          {!detail || (bookFilesLoading && !bookFiles) ? (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Loading files from disk…</span>
            </div>
          ) : bookFilesError && !bookFiles ? (
            <div className="flex items-center justify-between gap-3 px-4 py-4 text-xs text-rose-300">
              <span>{bookFilesError}</span>
              <button
                type="button"
                onClick={onRetryLoadFiles}
                className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 font-medium text-rose-200 transition hover:bg-rose-500/20"
              >
                Retry
              </button>
            </div>
          ) : libraryFileRows.length === 0 ? (
            <p className="px-4 py-4 text-xs text-stone-500">No files found on disk.</p>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-stone-800/80 bg-stone-950/50 text-[11px] font-semibold text-stone-400">
                  <th className="px-3 py-2.5 sm:px-4">Path</th>
                  <th className="hidden w-24 px-3 py-2.5 sm:table-cell">Size</th>
                  <th className="hidden w-20 px-3 py-2.5 sm:table-cell">Type</th>
                  <th className="w-10 px-2 py-2.5 text-right sm:px-3" />
                </tr>
              </thead>
              <tbody ref={tbodyRef}>
                {topPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: `${topPadding}px`, padding: 0 }} />
                  </tr>
                )}
                {visibleRows.map((row) => {
                  const pathPaddingLeft = 12 + Math.min(row.depth, 6) * 12;

                  if (row.kind === 'ancestor-dir' || row.kind === 'book-dir') {
                    const isBookDir = row.kind === 'book-dir';
                    return (
                      <tr
                        key={row.key}
                        onClick={() => onToggleLibraryDir(row.relativePath)}
                        className="group cursor-pointer border-b border-stone-800/40 text-stone-200 transition odd:bg-stone-950/30 even:bg-stone-900/30 hover:bg-stone-800/50 last:border-b-0"
                      >
                        <td
                          className="[overflow-wrap:anywhere] py-2 pr-2 font-medium sm:pr-4"
                          style={{ paddingLeft: `${pathPaddingLeft}px` }}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleLibraryDir(row.relativePath);
                            }}
                            aria-expanded={!row.isCollapsed}
                            className="flex w-full items-start gap-1.5 text-left text-stone-200 group-hover:text-amber-200"
                          >
                            {row.isCollapsed ? (
                              <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            ) : (
                              <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            )}
                            {row.isCollapsed ? (
                              <Folder
                                className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                  isBookDir ? 'text-amber-400' : 'text-stone-400'
                                }`}
                              />
                            ) : (
                              <FolderOpen
                                className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                  isBookDir ? 'text-amber-400' : 'text-amber-300/80'
                                }`}
                              />
                            )}
                            <span
                              className={`min-w-0 flex-1 ${
                                isBookDir ? 'text-amber-200' : 'text-stone-200'
                              }`}
                            >
                              {row.name}
                              {isBookDir && (
                                <span className="ml-1.5 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 align-middle text-[10px] font-medium text-amber-300">
                                  Book
                                </span>
                              )}
                            </span>
                          </button>
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-500 sm:table-cell">
                          —
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-400 sm:table-cell">
                          folder
                        </td>
                        <td className="px-2 py-2 text-right sm:px-3" />
                      </tr>
                    );
                  }

                  if (row.kind === 'sibling-dir') {
                    return (
                      <tr
                        key={row.key}
                        onClick={() => onToggleSiblingDir(row.relativePath)}
                        className="group cursor-pointer border-b border-stone-800/40 text-stone-400 transition odd:bg-stone-950/30 even:bg-stone-900/30 hover:bg-stone-800/50 last:border-b-0"
                      >
                        <td
                          className="[overflow-wrap:anywhere] py-2 pr-2 sm:pr-4"
                          style={{ paddingLeft: `${pathPaddingLeft}px` }}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSiblingDir(row.relativePath);
                            }}
                            aria-expanded={!row.isCollapsed}
                            className="flex w-full items-start gap-1.5 text-left text-stone-400 group-hover:text-stone-200"
                          >
                            {row.isLoading ? (
                              <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                            ) : row.isCollapsed ? (
                              <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                            ) : (
                              <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            )}
                            {row.isCollapsed ? (
                              <Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                            ) : (
                              <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            )}
                            <span className="min-w-0 flex-1">{row.name}</span>
                          </button>
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-500 sm:table-cell">
                          —
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-500 sm:table-cell">
                          folder
                        </td>
                        <td className="px-2 py-2 text-right sm:px-3" />
                      </tr>
                    );
                  }

                  if (row.kind === 'empty-dir') {
                    return (
                      <tr
                        key={row.key}
                        className="border-b border-stone-800/40 text-stone-500 transition odd:bg-stone-950/30 even:bg-stone-900/30 last:border-b-0"
                      >
                        <td
                          className="py-2 pr-2 italic sm:pr-4"
                          style={{ paddingLeft: `${pathPaddingLeft}px` }}
                        >
                          {row.name}
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 sm:table-cell">—</td>
                        <td className="hidden whitespace-nowrap px-3 py-2 sm:table-cell" />
                        <td className="px-2 py-2 text-right sm:px-3" />
                      </tr>
                    );
                  }

                  if (row.kind === 'parent-file') {
                    return (
                      <tr
                        key={row.key}
                        className="border-b border-stone-800/40 text-stone-400 transition odd:bg-stone-950/30 even:bg-stone-900/30 last:border-b-0"
                      >
                        <td
                          className="[overflow-wrap:anywhere] py-2.5 pr-2 sm:pr-4"
                          style={{ paddingLeft: `${pathPaddingLeft}px` }}
                        >
                          <div className="flex items-start gap-1.5">
                            <LibraryFileTypeIcon
                              fileType={row.fileType}
                              filename={row.name}
                              muted
                            />
                            <div className="min-w-0 flex-1">
                              <div>{row.name}</div>
                              <div className="mt-0.5 text-[11px] text-stone-500 sm:hidden">
                                {row.sizeBytes !== null ? `${formatBytes(row.sizeBytes)} · ` : ''}
                                {row.fileType}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-400 sm:table-cell">
                          {row.sizeBytes !== null ? formatBytes(row.sizeBytes) : '—'}
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-500 sm:table-cell">
                          {row.fileType}
                        </td>
                        <td className="px-2 py-2 text-right sm:px-3" />
                      </tr>
                    );
                  }

                  const file = row.bookFile!;
                  const menuKey = `file:${file.relativePath}`;
                  const menuOpen = openMenuKey === menuKey;
                  const isDeleting = deletingFilePath === file.relativePath;
                  return (
                    <tr
                      key={row.key}
                      className="border-b border-stone-800/40 text-stone-200 transition odd:bg-stone-950/30 even:bg-stone-900/30 hover:bg-stone-800/50 last:border-b-0"
                    >
                      <td
                        className="[overflow-wrap:anywhere] py-2.5 pr-2 font-medium sm:pr-4"
                        style={{ paddingLeft: `${pathPaddingLeft}px` }}
                      >
                        <div className="flex items-start gap-1.5">
                          <LibraryFileTypeIcon fileType={file.fileType} filename={file.filename} />
                          <div className="min-w-0 flex-1">
                            <div>{file.filename}</div>
                            <div className="mt-0.5 text-[11px] font-normal text-stone-400 sm:hidden">
                              {formatBytes(file.sizeBytes)} · {file.fileType}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-300 sm:table-cell">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-400 sm:table-cell">
                        {file.fileType}
                      </td>
                      <td className="px-2 py-2 text-right sm:px-3">
                        {(canDownload || isAdmin) && (
                          <div className="relative inline-block">
                            <Menu.Root
                              open={menuOpen}
                              disabled={isDeleting}
                              onOpenChange={(nextOpen) =>
                                onSetOpenMenuKey((prev) =>
                                  nextOpen ? menuKey : prev === menuKey ? null : prev
                                )
                              }
                              modal={false}
                            >
                              <Menu.Trigger
                                disabled={isDeleting}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Actions for ${file.filename}`}
                                className="cursor-pointer rounded-md p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
                              >
                                {isDeleting ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                                ) : (
                                  <MoreVertical className="h-4 w-4" />
                                )}
                              </Menu.Trigger>
                              {menuOpen && (
                                <Menu.Portal>
                                  <Menu.Positioner
                                    side="bottom"
                                    align="end"
                                    sideOffset={4}
                                    collisionPadding={getFloatingViewportPadding(8)}
                                    className="z-[64]"
                                  >
                                    <Menu.Popup
                                      aria-label={`Actions for ${file.filename}`}
                                      onClick={(e) => e.stopPropagation()}
                                      className="animate-popover-in flex max-h-[var(--available-height)] w-36 flex-col overflow-hidden rounded-lg border border-stone-700 bg-stone-900 text-left theme-popover-shadow outline-none"
                                    >
                                      <ScrollableMenuArea className="py-1">
                                        {canDownload && (
                                          <Menu.LinkItem
                                            href={file.downloadUrl}
                                            download={file.filename}
                                            onClick={() => onSetOpenMenuKey(null)}
                                            className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800 data-[highlighted]:bg-stone-800"
                                          >
                                            <Download className="h-3.5 w-3.5" />
                                            Download
                                          </Menu.LinkItem>
                                        )}
                                        {isAdmin && (
                                          <Menu.Item
                                            onClick={() => onDeleteLibraryFile(file)}
                                            className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/15 data-[highlighted]:bg-rose-500/15"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            Delete
                                          </Menu.Item>
                                        )}
                                      </ScrollableMenuArea>
                                    </Menu.Popup>
                                  </Menu.Positioner>
                                </Menu.Portal>
                              )}
                            </Menu.Root>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {bottomPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: `${bottomPadding}px`, padding: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
