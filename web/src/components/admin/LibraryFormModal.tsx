import {
  ArrowLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  Home,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { isLibraryIconName, LIBRARY_ICON_OPTIONS, LibraryIcon } from '../../lib/library-icons';
import {
  DEFAULT_ORGANIZATION_CONFIG,
  isCustomOrganizationConfig,
  validateOrganizationConfigClient,
} from '../../lib/organizer-preview';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import type {
  FilesystemBrowseResponse,
  LibraryIconName,
  LibraryOrganizationConfig,
  LibrarySummary,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { LibraryOrganizationSchemaSection } from './LibraryOrganizationSchemaSection';

interface EditableFolder {
  id?: string;
  fullPath: string;
}

interface LibraryFormModalProps {
  library: LibrarySummary | null; // null = create mode, non-null = edit mode
  initialExpandOrganization?: boolean;
  onClose: () => void;
  onSaved: (saved: LibrarySummary, isNew: boolean) => void;
}

export function LibraryFormModal({
  library,
  initialExpandOrganization = false,
  onClose,
  onSaved,
}: LibraryFormModalProps) {
  const isEdit = library !== null;

  const [name, setName] = useState(library?.name ?? '');
  const [icon, setIcon] = useState<LibraryIconName>(
    library && isLibraryIconName(library.icon) ? library.icon : 'headphones'
  );
  const [usePathFallback, setUsePathFallback] = useState<boolean>(library?.usePathFallback ?? true);
  const [organization, setOrganization] = useState<LibraryOrganizationConfig>(() =>
    library?.organization
      ? { ...DEFAULT_ORGANIZATION_CONFIG, ...library.organization }
      : { ...DEFAULT_ORGANIZATION_CONFIG }
  );
  const [orgExpanded, setOrgExpanded] = useState<boolean>(
    () =>
      initialExpandOrganization ||
      Boolean(library?.organization && isCustomOrganizationConfig(library.organization))
  );

  const orgValidationError = useMemo(
    () => validateOrganizationConfigClient(organization),
    [organization]
  );
  const [folders, setFolders] = useState<EditableFolder[]>(
    library
      ? library.folders.map((f) => ({
          id: f.id,
          fullPath: f.fullPath,
        }))
      : []
  );
  const [newFolderInput, setNewFolderInput] = useState('');
  const [showIconPicker, setShowIconPicker] = useState(false);
  const iconAnchorRef = useRef<HTMLDivElement | null>(null);
  const iconPanelRef = useRef<HTMLDivElement | null>(null);
  const iconPopoverStyle = usePopoverPosition({
    open: showIconPicker,
    anchorRef: iconAnchorRef,
    panelRef: iconPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
  });

  // Interactive server folder browser state
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<FilesystemBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !saving });
  useModalBackHandler(() => setBrowsing(false), {
    enabled: browsing,
    canClose: () => !saving,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        if (browsing) {
          setBrowsing(false);
        } else if (showIconPicker) {
          setShowIconPicker(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browsing, onClose, saving, showIconPicker]);

  const loadDirectory = async (path?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.browseFilesystem(path);
      setBrowseData(res);
    } catch (err) {
      setBrowseError(err instanceof ApiError ? err.message : 'Unable to browse directory');
    } finally {
      setBrowseLoading(false);
    }
  };

  const openFolderBrowser = () => {
    setBrowsing(true);
    setShowIconPicker(false);
    const startPath = newFolderInput.trim() || undefined;
    void loadDirectory(startPath);
  };

  const addFolderPath = (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    const normalized = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed;
    if (folders.some((f) => f.fullPath === normalized)) {
      setError(`Folder already added: ${normalized}`);
      return;
    }
    setError(null);
    setFolders((prev) => [...prev, { fullPath: normalized }]);
    setNewFolderInput('');
  };

  const handleRemoveFolder = (index: number) => {
    setFolders((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Library name is required.');
      return;
    }

    // Include any unsaved path typed in the newFolderInput box
    const finalFolders: EditableFolder[] = [...folders];
    const pendingPath = newFolderInput.trim();
    if (pendingPath) {
      const normalized = pendingPath.length > 1 ? pendingPath.replace(/\/+$/, '') : pendingPath;
      if (!finalFolders.some((f) => f.fullPath === normalized)) {
        finalFolders.push({ fullPath: normalized });
      }
    }

    if (finalFolders.length === 0) {
      setError('Add at least one folder path for this library.');
      return;
    }

    if (orgValidationError) {
      setOrgExpanded(true);
      setError(orgValidationError);
      return;
    }

    setSaving(true);
    try {
      const folderPayload = finalFolders.map((f) => ({
        ...(f.id ? { id: f.id } : {}),
        fullPath: f.fullPath,
      }));
      const saved = isEdit
        ? await api.updateLibrary(library.id, {
            name: trimmedName,
            icon,
            usePathFallback,
            organization,
            folders: folderPayload,
          })
        : await api.createLibrary({
            name: trimmedName,
            icon,
            usePathFallback,
            organization,
            folders: folderPayload.map(({ fullPath }) => ({ fullPath })),
          });
      onSaved(saved, !isEdit);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save library');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            {browsing && (
              <button
                type="button"
                onClick={() => setBrowsing(false)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                title="Back to library details"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="text-base font-semibold text-stone-100">
              {browsing ? 'Browse for Folder' : isEdit ? 'Update Library' : 'New Library'}
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Folder Browser View */}
        {browsing ? (
          <div className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-900/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FolderOpen className="h-4 w-4 shrink-0 text-amber-400" />
                <span
                  title={browseData?.currentPath}
                  className="truncate font-mono text-xs text-stone-200"
                >
                  {browseData?.currentPath ?? 'Loading…'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {browseData?.defaultPath && browseData.currentPath !== browseData.defaultPath && (
                  <button
                    type="button"
                    onClick={() => void loadDirectory(browseData.defaultPath)}
                    title={`Jump to ${browseData.defaultPath}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] text-stone-300 hover:border-amber-500/40 hover:text-amber-300"
                  >
                    <Home className="h-3 w-3" />
                    Default
                  </button>
                )}
                {browseData?.parentPath && (
                  <button
                    type="button"
                    onClick={() => void loadDirectory(browseData.parentPath!)}
                    className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-[11px] font-medium text-stone-300 hover:bg-stone-800 hover:text-stone-100"
                  >
                    Up (..)
                  </button>
                )}
              </div>
            </div>

            {browseError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {browseError}
              </div>
            )}

            <div className="max-h-72 overflow-y-auto rounded-xl border border-stone-800 bg-stone-900/40 divide-y divide-stone-800/60">
              {browseLoading ? (
                <div className="flex h-36 items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
                </div>
              ) : browseData && browseData.directories.length > 0 ? (
                browseData.directories.map((dir) => (
                  <div
                    key={dir.fullPath}
                    className="flex items-stretch justify-between transition hover:bg-stone-800/60"
                  >
                    <button
                      type="button"
                      onClick={() => void loadDirectory(dir.fullPath)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2.5 pl-3 pr-2 text-left text-xs text-stone-200 hover:text-amber-300"
                    >
                      <Folder className="h-4 w-4 shrink-0 text-amber-400/80" />
                      <span className="truncate">{dir.name}</span>
                      <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-stone-600" />
                    </button>
                    <div className="flex shrink-0 items-center py-2 pr-3">
                      <button
                        type="button"
                        onClick={() => {
                          addFolderPath(dir.fullPath);
                          setBrowsing(false);
                        }}
                        className="cursor-pointer rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-[11px] font-medium text-stone-300 hover:border-amber-500/50 hover:text-amber-300"
                      >
                        Select
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-4 py-10 text-center text-xs text-stone-500">
                  No subdirectories in this folder.
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-stone-800 pt-3">
              <button
                type="button"
                onClick={() => setBrowsing(false)}
                className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
              >
                Back
              </button>
              <button
                type="button"
                disabled={!browseData?.currentPath}
                onClick={() => {
                  if (browseData?.currentPath) {
                    addFolderPath(browseData.currentPath);
                    setBrowsing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Select Current Folder
              </button>
            </div>
          </div>
        ) : (
          /* Main Library Details Form */
          <form onSubmit={handleSubmit} className="space-y-5 overflow-y-auto p-5">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            {/* Name + Icon row */}
            <div className="flex items-end gap-3">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="library-form-name"
                  className="mb-1.5 block text-xs font-medium text-stone-300"
                >
                  Library Name
                </label>
                <ClearableInput
                  id="library-form-name"
                  name="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onClear={() => setName('')}
                  clearLabel="Clear library name"
                  placeholder="e.g. litrpg, scifi, fantasy"
                  autoFocus
                  className="w-full rounded-xl border border-stone-800 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
                />
              </div>

              <div ref={iconAnchorRef} className="relative">
                <label className="mb-1.5 block text-xs font-medium text-stone-300">Icon</label>
                <button
                  type="button"
                  onClick={() => setShowIconPicker((v) => !v)}
                  title="Choose library icon"
                  className="flex h-[42px] w-[46px] items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-amber-400 transition hover:border-amber-500/50 hover:bg-stone-800"
                >
                  <LibraryIcon name={icon} className="h-5 w-5" />
                </button>

                {showIconPicker && (
                  <div
                    ref={iconPanelRef}
                    style={iconPopoverStyle}
                    className="absolute z-20 w-64 overflow-y-auto rounded-xl border border-stone-800 bg-stone-950 p-2.5 shadow-2xl shadow-black/75"
                  >
                    <p className="mb-2 text-[11px] font-medium text-stone-400">Select Icon</p>
                    <div className="grid grid-cols-6 gap-1">
                      {LIBRARY_ICON_OPTIONS.map((opt) => {
                        const active = icon === opt.name;
                        const IconComp = opt.Icon;
                        return (
                          <button
                            key={opt.name}
                            type="button"
                            title={opt.label}
                            onClick={() => {
                              setIcon(opt.name);
                              setShowIconPicker(false);
                            }}
                            className={`flex h-9 w-9 items-center justify-center rounded-lg transition ${
                              active
                                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
                                : 'text-stone-400 hover:bg-stone-800 hover:text-stone-100'
                            }`}
                          >
                            <IconComp className="h-4 w-4" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Folders Section */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="library-form-new-folder"
                  className="text-xs font-medium text-stone-300"
                >
                  Folders
                </label>
                <span className="text-[11px] text-stone-500">
                  {folders.length} {folders.length === 1 ? 'folder' : 'folders'}
                </span>
              </div>

              {folders.length > 0 && (
                <div className="space-y-2">
                  {folders.map((f, idx) => (
                    <div
                      key={`${f.id ?? 'new'}-${f.fullPath}`}
                      className="space-y-2 rounded-xl border border-stone-800 bg-stone-900/80 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Folder className="h-4 w-4 shrink-0 text-amber-400/90" />
                          <span
                            title={f.fullPath}
                            className="truncate font-mono text-xs text-stone-200"
                          >
                            {f.fullPath}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFolder(idx)}
                          title="Remove folder"
                          className="shrink-0 rounded-lg p-1 text-stone-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Direct folder path entry */}
              <div className="flex items-center gap-2">
                <ClearableInput
                  id="library-form-new-folder"
                  name="newFolderPath"
                  type="text"
                  wrapperClassName="flex-1"
                  value={newFolderInput}
                  onChange={(e) => setNewFolderInput(e.target.value)}
                  onClear={() => setNewFolderInput('')}
                  clearLabel="Clear folder path"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addFolderPath(newFolderInput);
                    }
                  }}
                  placeholder="New folder path (e.g. /audiobooks/litrpg)"
                  leftAdornment={
                    <Folder className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" />
                  }
                  className="w-full rounded-xl border border-stone-800 bg-stone-900/60 py-2 pl-9 font-mono text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                />
                <button
                  type="button"
                  disabled={!newFolderInput.trim()}
                  onClick={() => addFolderPath(newFolderInput)}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>

              {/* Browse for Folder button (Audiobookshelf style) */}
              <button
                type="button"
                onClick={openFolderBrowser}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-stone-800 bg-stone-900/80 px-4 py-2.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:bg-stone-900 hover:text-amber-300"
              >
                <FolderOpen className="h-4 w-4 text-amber-400" />
                Browse for Folder
              </button>

              {isEdit && (
                <p className="text-[11px] text-stone-500">
                  Keeping existing folders preserves all indexed books and listening progress.
                  Removing a folder deletes its books from the database (files on disk are never
                  touched).
                </p>
              )}
            </div>

            {/* Scan Metadata Options */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-stone-300">
                Scan Metadata Options
              </label>
              <div className="rounded-xl border border-stone-800 bg-stone-900/60 p-3">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    id="library-form-use-path-fallback"
                    name="usePathFallback"
                    type="checkbox"
                    checked={usePathFallback}
                    onChange={(e) => setUsePathFallback(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                  />
                  <span>
                    <strong className="block text-xs font-medium text-stone-200">
                      Infer missing metadata from folder &amp; file names
                    </strong>
                    <span className="text-[11px] leading-snug text-stone-400">
                      When enabled (default), missing title, author, narrator, series, year, and
                      ASIN fields fall back to parsing folder paths and filenames. Disable to use
                      only <code className="text-stone-300">metadata.json</code> and embedded audio
                      tags (raw folder/file name is still used if no title exists).
                    </span>
                  </span>
                </label>
              </div>
              {isEdit && usePathFallback !== library.usePathFallback && (
                <p className="text-[11px] text-amber-300/90">
                  Updated scan metadata settings apply to new scans. For already-scanned books, use{' '}
                  <strong>Import File Metadata</strong> or per-book <strong>Re-Scan</strong>.
                </p>
              )}
            </div>

            {/* File System Organization Schema */}
            <LibraryOrganizationSchemaSection
              organization={organization}
              onChange={setOrganization}
              expanded={orgExpanded}
              onToggleExpanded={() => setOrgExpanded((v) => !v)}
              libraryNamePreview={name.trim() || library?.name || 'Audiobooks'}
              validationError={orgValidationError}
            />

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-stone-800 pt-4">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isEdit ? 'Save' : 'Create Library'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
