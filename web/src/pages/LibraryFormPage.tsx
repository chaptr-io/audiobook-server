import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Home,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { LibraryOrganizationSchemaSection } from '../components/admin/LibraryOrganizationSchemaSection';
import { ClearableInput } from '../components/ui/ClearableInput';
import { PageHeader } from '../components/ui/PageHeader';
import { ScrollableMenuArea } from '../components/ui/ScrollableMenuArea';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { ApiError, api } from '../lib/api';
import { isLibraryIconName, LIBRARY_ICON_OPTIONS, LibraryIcon } from '../lib/library-icons';
import {
  DEFAULT_ORGANIZATION_CONFIG,
  isCustomOrganizationConfig,
  validateOrganizationConfigClient,
} from '../lib/organizer-preview';
import { Popover } from '@base-ui/react/popover';
import { getFloatingViewportPadding } from '../lib/floating-viewport';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import type {
  FilesystemBrowseResponse,
  LibraryIconName,
  LibraryOrganizationConfig,
  LibrarySummary,
} from '../types/api';

interface EditableFolder {
  id?: string;
  fullPath: string;
}

export interface LibraryFormPageProps {
  libraries: LibrarySummary[];
  librariesLoaded?: boolean;
  onSaved: (saved: LibrarySummary, isNew: boolean) => void;
}

function normalizeFolderPathInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '') || '/';
}

function validateFolderPathInput(normalized: string): string | null {
  if (!normalized) return 'Folder path is required';
  if (normalized === '/' || /^[A-Za-z]:[\\/]?$/.test(normalized)) {
    return 'Filesystem root cannot be added as a library folder';
  }
  if (!normalized.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(normalized)) {
    return 'Folder path must be an absolute path (e.g., /audiobooks/fiction)';
  }
  const segments = normalized.split(/[\\/]+/);
  if (segments.some((seg) => seg === '..')) {
    return 'Folder path cannot contain ".." parent traversal segments';
  }
  return null;
}

export function LibraryFormPage({
  libraries,
  librariesLoaded = true,
  onSaved,
}: LibraryFormPageProps) {
  const navigate = useNavigate();
  const { libraryId } = useParams<{ libraryId?: string }>();
  const [searchParams] = useSearchParams();
  const initialExpandOrganization = searchParams.get('section') === 'schema';

  const isEditRoute = Boolean(libraryId);
  const library = useMemo(
    () => (libraryId ? (libraries.find((l) => l.id === libraryId) ?? null) : null),
    [libraries, libraryId]
  );

  const handleBack = useCallback(() => {
    if (window.history.length > 1) {
      void navigate(-1);
    } else {
      void navigate('/admin');
    }
  }, [navigate]);

  useHeaderBackAction(
    isEditRoute && !library
      ? {
          onClick: handleBack,
          label: 'Go back',
        }
      : null
  );

  if (isEditRoute && !library) {
    if (!librariesLoaded) {
      return (
        <div className="min-h-full pb-28">
          <PageHeader
            singleRow
            innerClassName="mx-auto max-w-6xl"
            left={<h1 className="truncate text-lg font-bold text-stone-100">Update Library</h1>}
          />
          <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-stone-800 bg-stone-900/60 p-6 text-sm text-stone-300">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span>Loading library…</span>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-full pb-28">
        <PageHeader
          singleRow
          innerClassName="mx-auto max-w-6xl"
          left={<h1 className="truncate text-lg font-bold text-stone-100">Update Library</h1>}
        />
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="rounded-2xl border border-stone-800 bg-stone-900/60 p-6 text-center">
            <p className="text-sm font-medium text-stone-200">Library not found.</p>
            <p className="mt-1 text-xs text-stone-400">
              It may have been deleted or you may not have access to it.
            </p>
            <button
              type="button"
              onClick={handleBack}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Go Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LibraryFormContent
      key={library?.id ?? 'new'}
      library={library}
      initialExpandOrganization={initialExpandOrganization}
      onBack={handleBack}
      onSaved={onSaved}
    />
  );
}

interface CollapsiblePanelProps {
  icon: ReactNode;
  title: string;
  badge?: string;
  subtitle: string;
  expanded: boolean;
  onToggle: () => void;
  allowOverflow?: boolean;
  children: ReactNode;
}

function CollapsiblePanel({
  icon,
  title,
  badge,
  subtitle,
  expanded,
  onToggle,
  allowOverflow = false,
  children,
}: CollapsiblePanelProps) {
  return (
    <div
      className={`rounded-xl border border-stone-800 bg-stone-900/40 ${
        allowOverflow && expanded ? '' : 'overflow-hidden'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={`flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition hover:bg-stone-900/70 ${
          expanded ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {icon}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-stone-200">{title}</span>
              {badge && (
                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-stone-400">{subtitle}</p>
          </div>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
        )}
      </button>

      {expanded && <div className="space-y-4 border-t border-stone-800/80 p-4">{children}</div>}
    </div>
  );
}

interface LibraryFormContentProps {
  library: LibrarySummary | null;
  initialExpandOrganization: boolean;
  onBack: () => void;
  onSaved: (saved: LibrarySummary, isNew: boolean) => void;
}

function LibraryFormContent({
  library,
  initialExpandOrganization,
  onBack,
  onSaved,
}: LibraryFormContentProps) {
  const isEdit = library !== null;
  const schemaSectionRef = useRef<HTMLDivElement | null>(null);

  const [name, setName] = useState(library?.name ?? '');
  const [icon, setIcon] = useState<LibraryIconName>(
    library && isLibraryIconName(library.icon) ? library.icon : 'headphones'
  );
  const [useCustomOrganization, setUseCustomOrganization] = useState<boolean>(() =>
    Boolean(library?.hasCustomOrganization)
  );
  const [, setServerDefaultOrg] = useState<LibraryOrganizationConfig>(() =>
    library?.organization
      ? { ...DEFAULT_ORGANIZATION_CONFIG, ...library.organization }
      : { ...DEFAULT_ORGANIZATION_CONFIG }
  );
  const [organization, setOrganization] = useState<LibraryOrganizationConfig>(() =>
    library?.organization
      ? { ...DEFAULT_ORGANIZATION_CONFIG, ...library.organization }
      : { ...DEFAULT_ORGANIZATION_CONFIG }
  );
  const [generalExpanded, setGeneralExpanded] = useState<boolean>(() => !initialExpandOrganization);
  const [foldersExpanded, setFoldersExpanded] = useState<boolean>(() => !initialExpandOrganization);
  const [orgExpanded, setOrgExpanded] = useState<boolean>(
    () =>
      initialExpandOrganization ||
      Boolean(
        library?.hasCustomOrganization &&
        library?.organization &&
        isCustomOrganizationConfig(library.organization)
      )
  );

  const orgTouchedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void api
      .getDefaultOrganizationSettings()
      .then((res) => {
        if (!active) return;
        const merged = { ...DEFAULT_ORGANIZATION_CONFIG, ...res };
        setServerDefaultOrg(merged);
        if (!library?.hasCustomOrganization && !orgTouchedRef.current) {
          setOrganization(merged);
        }
      })
      .catch(() => {
        // Fallback to built-in defaults
      });
    return () => {
      active = false;
    };
  }, [library?.hasCustomOrganization]);

  const orgValidationError = useMemo(
    () => (useCustomOrganization ? validateOrganizationConfigClient(organization) : null),
    [useCustomOrganization, organization]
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

  // Interactive server folder browser state
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<FilesystemBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const browseSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      browseSeqRef.current += 1;
    };
  }, []);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(() => setBrowsing(false), {
    enabled: browsing,
    canClose: () => !saving,
  });

  useEffect(() => {
    if (initialExpandOrganization && schemaSectionRef.current) {
      schemaSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialExpandOrganization]);

  useEffect(() => {
    if (!browsing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        setBrowsing(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browsing, saving]);

  const loadDirectory = async (path?: string) => {
    const seq = ++browseSeqRef.current;
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.browseFilesystem(path);
      if (browseSeqRef.current !== seq) return;
      setBrowseData(res);
    } catch (err) {
      if (browseSeqRef.current !== seq) return;
      setBrowseError(err instanceof ApiError ? err.message : 'Unable to browse directory');
    } finally {
      if (browseSeqRef.current === seq) {
        setBrowseLoading(false);
      }
    }
  };

  const openFolderBrowser = () => {
    setBrowsing(true);
    setShowIconPicker(false);
    setBrowseData(null);
    setBrowseError(null);
    const startPath = newFolderInput.trim() || undefined;
    void loadDirectory(startPath);
  };

  const addFolderPath = (rawPath: string) => {
    const normalized = normalizeFolderPathInput(rawPath);
    if (!normalized) return;
    const pathError = validateFolderPathInput(normalized);
    if (pathError) {
      setError(pathError);
      return;
    }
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

  const isEditUnchanged = useMemo(() => {
    if (!library) return false;
    const initialIcon: LibraryIconName = isLibraryIconName(library.icon)
      ? library.icon
      : 'headphones';
    const initialUseCustomOrg = Boolean(library.hasCustomOrganization);
    const initialOrg: LibraryOrganizationConfig = library.organization
      ? { ...DEFAULT_ORGANIZATION_CONFIG, ...library.organization }
      : { ...DEFAULT_ORGANIZATION_CONFIG };

    if (name.trim() !== library.name.trim()) return false;
    if (icon !== initialIcon) return false;
    if (useCustomOrganization !== initialUseCustomOrg) return false;
    if (useCustomOrganization && JSON.stringify(organization) !== JSON.stringify(initialOrg)) {
      return false;
    }

    const finalFolderPaths = folders.map((f) => f.fullPath);
    const normalizedPending = normalizeFolderPathInput(newFolderInput);
    if (normalizedPending) {
      if (!finalFolderPaths.includes(normalizedPending)) {
        finalFolderPaths.push(normalizedPending);
      }
    }
    const initialFolderPaths = library.folders.map((f) => f.fullPath);
    if (
      finalFolderPaths.length !== initialFolderPaths.length ||
      finalFolderPaths.some((p, idx) => p !== initialFolderPaths[idx])
    ) {
      return false;
    }

    return true;
  }, [folders, icon, library, name, newFolderInput, organization, useCustomOrganization]);

  const isFormInvalid =
    !name.trim() || (folders.length === 0 && !newFolderInput.trim()) || Boolean(orgValidationError);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || isEditUnchanged || isFormInvalid) return;
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setGeneralExpanded(true);
      setError('Library name is required.');
      return;
    }

    // Include any unsaved path typed in the newFolderInput box
    const finalFolders: EditableFolder[] = [...folders];
    const normalizedPending = normalizeFolderPathInput(newFolderInput);
    if (normalizedPending) {
      if (!finalFolders.some((f) => f.fullPath === normalizedPending)) {
        finalFolders.push({ fullPath: normalizedPending });
      }
    }

    if (finalFolders.length === 0) {
      setFoldersExpanded(true);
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
      const orgPayload = useCustomOrganization ? organization : null;
      const saved = isEdit
        ? await api.updateLibrary(library.id, {
            name: trimmedName,
            icon,
            organization: orgPayload,
            folders: folderPayload,
          })
        : await api.createLibrary({
            name: trimmedName,
            icon,
            organization: orgPayload,
            folders: folderPayload.map(({ fullPath }) => ({ fullPath })),
          });
      onSaved(saved, !isEdit);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save library');
    } finally {
      setSaving(false);
    }
  };

  useHeaderBackAction({
    onClick: browsing ? () => setBrowsing(false) : onBack,
    label: browsing ? 'Back to library details' : 'Go back',
    disabled: saving,
  });

  return (
    <div className="min-h-full pb-28">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <h1 className="truncate text-lg font-bold text-stone-100">
            {browsing ? 'Browse for Folder' : isEdit ? 'Update Library' : 'New Library'}
          </h1>
        }
      />

      {/* Main Content */}
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
        {browsing ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-900/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FolderOpen className="h-4 w-4 shrink-0 text-amber-400" />
                <span
                  title={browseData?.currentPath}
                  className="truncate font-mono text-xs text-stone-200"
                >
                  {browseData?.currentPath ?? (browseLoading ? 'Loading…' : 'Unavailable')}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {((browseData?.defaultPath && browseData.currentPath !== browseData.defaultPath) ||
                  (!browseData && browseError)) && (
                  <button
                    type="button"
                    onClick={() => void loadDirectory(browseData?.defaultPath || undefined)}
                    title={
                      browseData?.defaultPath
                        ? `Jump to ${browseData.defaultPath}`
                        : 'Jump to default directory'
                    }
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

            <div className="max-h-[60vh] divide-y divide-stone-800/60 overflow-y-auto rounded-xl border border-stone-800 bg-stone-900/40">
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
          <form id="library-form-page" onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            {/* General (Name + Icon) */}
            <CollapsiblePanel
              icon={<LibraryIcon name={icon} className="h-4 w-4 shrink-0 text-amber-400" />}
              title="General"
              subtitle={name.trim() || 'Name and icon for this library'}
              expanded={generalExpanded}
              onToggle={() => {
                setShowIconPicker(false);
                setGeneralExpanded((v) => !v);
              }}
              allowOverflow
            >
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
                    autoFocus={!isEdit && !initialExpandOrganization}
                    className="w-full rounded-xl border border-stone-800 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
                  />
                </div>

                <div className="relative">
                  <label
                    htmlFor="library-form-icon-btn"
                    className="mb-1.5 block text-xs font-medium text-stone-300"
                  >
                    Icon
                  </label>
                  <Popover.Root
                    open={showIconPicker}
                    onOpenChange={(nextOpen, eventDetails) => {
                      if (!nextOpen && saving) {
                        eventDetails.cancel();
                        return;
                      }
                      if (!nextOpen && eventDetails.reason === 'escape-key' && browsing) {
                        eventDetails.cancel();
                        return;
                      }
                      setShowIconPicker(nextOpen);
                    }}
                    modal={false}
                  >
                    <Popover.Trigger
                      id="library-form-icon-btn"
                      aria-label="Choose library icon"
                      title="Choose library icon"
                      className="flex h-[42px] w-[46px] cursor-pointer items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-amber-400 transition hover:border-amber-500/50 hover:bg-stone-800"
                    >
                      <LibraryIcon name={icon} className="h-5 w-5" />
                    </Popover.Trigger>

                    {showIconPicker && (
                      <Popover.Portal>
                        <Popover.Positioner
                          side="bottom"
                          align="end"
                          sideOffset={6}
                          collisionPadding={getFloatingViewportPadding(8)}
                          className="z-[64]"
                        >
                          <Popover.Popup
                            aria-label="Select library icon"
                            className="animate-popover-in theme-popover-shadow flex max-h-[var(--available-height)] w-64 flex-col overflow-hidden rounded-xl border border-stone-800 bg-stone-950 outline-none"
                          >
                            <ScrollableMenuArea surface="950" className="p-2.5">
                              <p className="mb-2 text-[11px] font-medium text-stone-400">
                                Select Icon
                              </p>
                              <div className="grid grid-cols-6 gap-1">
                                {LIBRARY_ICON_OPTIONS.map((opt) => {
                                  const active = icon === opt.name;
                                  const IconComp = opt.Icon;
                                  return (
                                    <button
                                      key={opt.name}
                                      type="button"
                                      aria-label={opt.label}
                                      title={opt.label}
                                      onClick={() => {
                                        setIcon(opt.name);
                                        setShowIconPicker(false);
                                      }}
                                      className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition ${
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
                            </ScrollableMenuArea>
                          </Popover.Popup>
                        </Popover.Positioner>
                      </Popover.Portal>
                    )}
                  </Popover.Root>
                </div>
              </div>
            </CollapsiblePanel>

            {/* Folders Section */}
            <CollapsiblePanel
              icon={<FolderOpen className="h-4 w-4 shrink-0 text-amber-400" />}
              title="Folders"
              badge={`${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`}
              subtitle={
                folders.length === 0
                  ? 'No folders configured'
                  : folders.length === 1
                    ? (folders[0]?.fullPath ?? '')
                    : `${folders[0]?.fullPath ?? ''} (+${folders.length - 1} more)`
              }
              expanded={foldersExpanded}
              onToggle={() => setFoldersExpanded((v) => !v)}
            >
              <div className="space-y-2.5">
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
                            aria-label={`Remove folder ${f.fullPath}`}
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

                {/* Browse for Folder button */}
                <button
                  type="button"
                  onClick={openFolderBrowser}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-stone-800 bg-stone-900/80 px-4 py-2.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:bg-stone-900 hover:text-amber-300"
                >
                  <FolderOpen className="h-4 w-4 text-amber-400" />
                  Browse for Folder
                </button>
              </div>
            </CollapsiblePanel>

            {/* Folder & File Organization */}
            <div ref={schemaSectionRef} className="scroll-mt-20 space-y-2.5">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-900/50 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-stone-200">
                    Override server default organization
                  </div>
                  <p className="text-[11px] text-stone-400">
                    {useCustomOrganization
                      ? 'This library uses its own custom folder and file naming rules.'
                      : 'Inheriting the server-default organization schema (configured in Admin → Libraries).'}
                  </p>
                </div>
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-xs text-stone-200">
                  <input
                    id="library-form-custom-org"
                    name="useCustomOrganization"
                    type="checkbox"
                    checked={useCustomOrganization}
                    onChange={(e) => {
                      const next = e.target.checked;
                      orgTouchedRef.current = true;
                      setUseCustomOrganization(next);
                      if (next) {
                        setOrgExpanded(true);
                      }
                    }}
                    className="h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                  />
                  Custom
                </label>
              </div>

              {useCustomOrganization && (
                <LibraryOrganizationSchemaSection
                  organization={organization}
                  onChange={setOrganization}
                  expanded={orgExpanded}
                  onToggleExpanded={() => setOrgExpanded((v) => !v)}
                  libraryNamePreview={name.trim() || library?.name || 'Audiobooks'}
                  validationError={orgValidationError}
                />
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-stone-800 pt-4">
              <button
                type="button"
                disabled={saving}
                onClick={onBack}
                className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || isEditUnchanged || isFormInvalid}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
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
