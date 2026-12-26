import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  Loader2,
  Monitor,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import {
  buildOpenFolderUri,
  computeRootsAllowlistHash,
  copyTextToClipboard,
  getActiveClientRoots,
  joinClientPath,
  normalizeClientRoot,
  normalizeServerRoot,
  PROTOCOL_SCHEME,
  triggerOpenClientFolder,
  useClientFolderPreferences,
} from '../../lib/client-paths';
import {
  downloadTextFile,
  generatePowerShellInstallScript,
  generateWindowsInstallerCmd,
  generateWindowsUninstallerCmd,
  sanitizeWindowsAllowedRoots,
  WINDOWS_HELPER_DIR_NAME,
  WINDOWS_HELPER_DISPLAY_NAME,
  WINDOWS_INSTALLER_FILENAME,
  WINDOWS_UNINSTALLER_FILENAME,
} from '../../lib/windows-helper';
import type { LibrarySummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

interface ClientFolderSetupPanelProps {
  libraries: LibrarySummary[];
  onLibrariesUpdated: (updated: LibrarySummary[]) => void;
  embedded?: boolean;
}

export function ClientFolderSetupPanel({
  libraries,
  onLibrariesUpdated,
  embedded = false,
}: ClientFolderSetupPanelProps) {
  const { prefs, setProtocolHandlerEnabled, markRootsInstalled } = useClientFolderPreferences();

  const [draftByFolderId, setDraftByFolderId] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const lib of libraries) {
      for (const f of lib.folders) {
        initial[f.id] = f.clientPath ?? '';
      }
    }
    return initial;
  });
  const prevSavedByFolderIdRef = useRef<Record<string, string> | null>(null);
  if (prevSavedByFolderIdRef.current === null) {
    const init: Record<string, string> = {};
    for (const lib of libraries) {
      for (const f of lib.folders) {
        init[f.id] = f.clientPath ?? '';
      }
    }
    prevSavedByFolderIdRef.current = init;
  }

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedPs, setCopiedPs] = useState(false);
  const [showSecurityInfo, setShowSecurityInfo] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const prevSaved = prevSavedByFolderIdRef.current ?? {};
    const nextSaved: Record<string, string> = {};
    for (const lib of libraries) {
      for (const f of lib.folders) {
        nextSaved[f.id] = f.clientPath ?? '';
      }
    }
    setDraftByFolderId((prevDraft) => {
      const nextDraft: Record<string, string> = {};
      for (const [folderId, savedVal] of Object.entries(nextSaved)) {
        const hadDraft = Object.hasOwn(prevDraft, folderId);
        const wasDirty = hadDraft && prevDraft[folderId] !== (prevSaved[folderId] ?? '');
        nextDraft[folderId] = wasDirty ? prevDraft[folderId]! : savedVal;
      }
      return nextDraft;
    });
    prevSavedByFolderIdRef.current = nextSaved;
  }, [libraries]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const dirtyLibraries = useMemo(() => {
    return libraries.filter((lib) =>
      lib.folders.some((f) => {
        const savedRaw = f.clientPath ?? '';
        const draftRaw = draftByFolderId[f.id] ?? savedRaw;
        const draftNorm = normalizeClientRoot(draftRaw);
        if (draftRaw.trim().length > 0 && draftNorm === null) return true;
        return draftNorm !== normalizeClientRoot(savedRaw);
      })
    );
  }, [libraries, draftByFolderId]);

  const hasUnsavedChanges = dirtyLibraries.length > 0;

  const hasAnyInvalid = useMemo(() => {
    return libraries.some((lib) =>
      lib.folders.some((f) => {
        const draftRaw = draftByFolderId[f.id] ?? f.clientPath ?? '';
        return draftRaw.trim().length > 0 && normalizeClientRoot(draftRaw) === null;
      })
    );
  }, [libraries, draftByFolderId]);

  const activeRoots = useMemo(() => getActiveClientRoots(libraries), [libraries]);

  const windowsRoots = useMemo(() => sanitizeWindowsAllowedRoots(activeRoots), [activeRoots]);

  const currentRootsHash = useMemo(() => computeRootsAllowlistHash(windowsRoots), [windowsRoots]);

  const allowlistOutOfDate =
    windowsRoots.length > 0 &&
    prefs.lastInstalledRootsHash !== null &&
    prefs.lastInstalledRootsHash !== currentRootsHash;

  const handleSave = async () => {
    if (!hasUnsavedChanges || hasAnyInvalid || saving) return;
    setSaving(true);
    setSaveError(null);
    const updatedLibs: LibrarySummary[] = [];
    try {
      for (const lib of dirtyLibraries) {
        const updated = await api.updateLibrary(lib.id, {
          folders: lib.folders.map((f) => ({
            id: f.id,
            fullPath: f.fullPath,
            clientPath: (draftByFolderId[f.id] ?? f.clientPath ?? '').trim() || null,
          })),
        });
        updatedLibs.push(updated);
      }
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Failed to save client folder paths');
    } finally {
      if (updatedLibs.length > 0) {
        setDraftByFolderId((prev) => {
          const next = { ...prev };
          for (const lib of updatedLibs) {
            for (const f of lib.folders) {
              next[f.id] = f.clientPath ?? '';
            }
          }
          return next;
        });
        onLibrariesUpdated(updatedLibs);
      }
      setSaving(false);
    }
  };

  const handleDownloadInstaller = () => {
    if (windowsRoots.length === 0 || hasUnsavedChanges || saving) return;
    const content = generateWindowsInstallerCmd(windowsRoots);
    downloadTextFile(WINDOWS_INSTALLER_FILENAME, content);
    markRootsInstalled(currentRootsHash);
  };

  const handleCopyPowerShell = async () => {
    if (windowsRoots.length === 0 || hasUnsavedChanges || saving) return;
    const script = generatePowerShellInstallScript(windowsRoots);
    const ok = await copyTextToClipboard(script);
    if (ok) {
      markRootsInstalled(currentRootsHash);
      setCopiedPs(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPs(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  };

  const handleDownloadUninstaller = () => {
    const content = generateWindowsUninstallerCmd();
    downloadTextFile(WINDOWS_UNINSTALLER_FILENAME, content);
  };

  const handleTestOpenRoot = () => {
    const firstRoot = windowsRoots[0];
    if (!firstRoot || hasUnsavedChanges || saving) return;
    triggerOpenClientFolder(buildOpenFolderUri(firstRoot, 'folder'));
  };

  return (
    <div className={embedded ? 'divide-y divide-stone-800/70' : 'space-y-4'}>
      {/* Header & Device toggle */}
      <div
        className={
          embedded
            ? 'space-y-4 p-4'
            : 'space-y-4 rounded-2xl border border-stone-800/90 bg-stone-900/50 p-4 shadow-xl sm:p-5'
        }
      >
        {!embedded && (
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-400">
              <Monitor className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-stone-100">
                Client Folders &amp; Explorer Helper
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Map server library folders to your client paths and install the one-time Windows
                Explorer protocol handler.
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-4 rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-stone-100">
              Enable &ldquo;Open Folder&rdquo; buttons on this device
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-stone-400">
              Launches Windows Explorer via{' '}
              <code className="text-stone-300">{PROTOCOL_SCHEME}://open</code>. Turn off on phones
              or machines without the helper (mapped paths can still be copied).
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.protocolHandlerEnabled}
            onClick={() => setProtocolHandlerEnabled(!prefs.protocolHandlerEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
              prefs.protocolHandlerEnabled
                ? 'border-amber-400/60 bg-amber-500'
                : 'border-stone-700 bg-stone-800'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                prefs.protocolHandlerEnabled ? 'translate-x-5.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Library Folder Mappings */}
      <div
        className={
          embedded
            ? 'space-y-4 p-4'
            : 'space-y-4 rounded-2xl border border-stone-800/90 bg-stone-900/50 p-4 shadow-xl sm:p-5'
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
              Library Folder Mappings
            </h3>
            <p className="mt-0.5 text-xs text-stone-400">
              Map each server library folder to the drive letter or network share used on your PC.
              Saved directly on the server.
            </p>
          </div>
          <button
            type="button"
            disabled={!hasUnsavedChanges || hasAnyInvalid || saving}
            onClick={() => void handleSave()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Changes
          </button>
        </div>

        {saveError && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <span>{saveError}</span>
            <button
              type="button"
              onClick={() => setSaveError(null)}
              aria-label="Dismiss error"
              className="shrink-0 text-rose-300 hover:text-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {libraries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-6 text-center text-xs text-stone-500">
            No libraries configured yet.
          </div>
        ) : (
          <div className="space-y-3">
            {libraries.map((lib) => (
              <div
                key={lib.id}
                className="rounded-xl border border-stone-800/90 bg-stone-950/40 p-3.5"
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-stone-200">{lib.name}</span>
                </div>

                {lib.folders.length === 0 ? (
                  <p className="text-xs text-stone-500">No folders configured.</p>
                ) : (
                  <div className="space-y-2.5">
                    {lib.folders.map((folder) => {
                      const savedRaw = folder.clientPath ?? '';
                      const draftRaw = draftByFolderId[folder.id] ?? savedRaw;
                      const savedNormalized = normalizeClientRoot(savedRaw);
                      const draftNormalized = normalizeClientRoot(draftRaw);
                      const hasInvalidInput =
                        draftRaw.trim().length > 0 && draftNormalized === null;
                      const isDirty = hasInvalidInput || draftNormalized !== savedNormalized;
                      const previewRoot = draftNormalized ?? savedNormalized;
                      const samplePreview = previewRoot
                        ? joinClientPath(previewRoot, 'Author/Book Title')
                        : null;
                      const serverPath = normalizeServerRoot(folder.fullPath);

                      return (
                        <div
                          key={folder.id}
                          className="space-y-2 rounded-lg border border-stone-800/80 bg-stone-950/70 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                              <code
                                title={serverPath}
                                className="truncate font-mono text-xs text-stone-200"
                              >
                                {serverPath}
                              </code>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {isDirty ? (
                                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                                  Unsaved
                                </span>
                              ) : savedNormalized ? (
                                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                                  Mapped
                                </span>
                              ) : (
                                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                                  Not mapped
                                </span>
                              )}
                            </div>
                          </div>

                          <ClearableInput
                            id={`client-folder-path-${folder.id}`}
                            name={`clientFolderPath-${folder.id}`}
                            aria-label={`Client path for ${folder.fullPath}`}
                            type="text"
                            disabled={saving}
                            value={draftRaw}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftByFolderId((prev) => ({
                                ...prev,
                                [folder.id]: val,
                              }));
                            }}
                            onClear={() =>
                              setDraftByFolderId((prev) => ({
                                ...prev,
                                [folder.id]: '',
                              }))
                            }
                            clearLabel="Clear client folder path"
                            placeholder="Client path (e.g. Z:\Audiobooks or \\NAS\Audiobooks)"
                            className="w-full rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60 disabled:cursor-not-allowed disabled:opacity-50"
                          />

                          {hasInvalidInput ? (
                            <p className="text-[11px] text-rose-300">
                              Enter a valid path (for UNC shares include host and share, e.g.{' '}
                              <code>\\NAS\Audiobooks</code>, without double quotes).
                            </p>
                          ) : samplePreview ? (
                            <p className="truncate font-mono text-[11px] text-stone-500">
                              Preview: <span className="text-stone-400">{samplePreview}</span>
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {hasUnsavedChanges && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={!hasUnsavedChanges || hasAnyInvalid || saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Changes
            </button>
          </div>
        )}
      </div>

      {/* Windows Helper Setup */}
      <div
        className={
          embedded
            ? 'space-y-3 p-4'
            : 'space-y-3 rounded-2xl border border-stone-800/90 bg-stone-900/50 p-4 shadow-xl sm:p-5'
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-200">
              <ShieldCheck className="h-4 w-4 text-amber-400" />
              Windows Explorer Helper (One-Time Setup)
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-stone-400">
              Registers <code className="text-stone-200">{PROTOCOL_SCHEME}://open</code> for your
              Windows user (<code className="text-stone-300">HKCU</code> — no admin rights, no
              background app) and restricts Explorer launches strictly to the allowlisted root(s)
              below.
            </p>
          </div>
        </div>

        {hasUnsavedChanges && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Save your folder path changes above before downloading or copying the Windows helper
              installer.
            </span>
          </div>
        )}

        {!hasUnsavedChanges && allowlistOutOfDate && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Your mapped client root(s) changed since you last exported the helper. Re-run the
              installer so Windows updates{' '}
              <code className="text-amber-100">allowed-roots.json</code>.
            </span>
          </div>
        )}

        {/* Active Windows allowlist preview */}
        <div className="rounded-lg border border-stone-800/90 bg-stone-950/70 px-3 py-2.5">
          <p className="mb-1.5 text-[11px] font-medium text-stone-400">
            Allowlisted Windows Root Folders ({windowsRoots.length})
          </p>
          {windowsRoots.length > 0 ? (
            <ul className="space-y-1">
              {windowsRoots.map((root) => (
                <li key={root} className="flex items-center gap-2 font-mono text-xs text-stone-200">
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                  <span className="truncate">{root}</span>
                </li>
              ))}
            </ul>
          ) : activeRoots.length > 0 ? (
            <p className="text-xs text-stone-400">
              Only POSIX paths are mapped right now. The Windows helper installer requires at least
              one Windows drive (e.g. <code>Z:\Audiobooks</code>) or UNC path (e.g.{' '}
              <code>\\NAS\Audiobooks</code>).
            </p>
          ) : (
            <p className="text-xs text-stone-500">
              Set and save at least one client folder path above before downloading the Windows
              installer.
            </p>
          )}
        </div>

        {/* Installer actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={windowsRoots.length === 0 || hasUnsavedChanges || saving}
            onClick={handleDownloadInstaller}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Download Installer (.cmd)
          </button>

          <button
            type="button"
            disabled={windowsRoots.length === 0 || hasUnsavedChanges || saving}
            onClick={() => void handleCopyPowerShell()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copiedPs ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">Copied PowerShell</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy PowerShell Script
              </>
            )}
          </button>

          <button
            type="button"
            disabled={
              windowsRoots.length === 0 ||
              !prefs.protocolHandlerEnabled ||
              hasUnsavedChanges ||
              saving
            }
            onClick={handleTestOpenRoot}
            title={
              windowsRoots[0]
                ? `Test opening ${windowsRoots[0]} in Windows Explorer`
                : 'Configure a Windows path first'
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Test Open Folder
          </button>

          <button
            type="button"
            onClick={handleDownloadUninstaller}
            title="Download uninstall script to remove the registry key and helper folder"
            className="ml-auto inline-flex items-center gap-1 rounded-xl border border-stone-800 bg-stone-950 px-2.5 py-2 text-[11px] font-medium text-stone-400 transition hover:border-rose-500/40 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Uninstaller
          </button>
        </div>

        {/* Expandable details */}
        <div className="border-t border-stone-800/80 pt-2.5">
          <button
            type="button"
            onClick={() => setShowSecurityInfo((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] font-medium text-stone-400 transition hover:text-stone-200"
          >
            {showSecurityInfo ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            How it works &amp; security details
          </button>

          {showSecurityInfo && (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-stone-400">
              <li>
                Installs 4 small text scripts into{' '}
                <code className="text-stone-300">%LOCALAPPDATA%\{WINDOWS_HELPER_DIR_NAME}\</code>{' '}
                and registers{' '}
                <code className="text-stone-300">HKCU\Software\Classes\{PROTOCOL_SCHEME}</code> as{' '}
                <strong>{WINDOWS_HELPER_DISPLAY_NAME}</strong>.
              </li>
              <li>
                The first time you click <strong>Open Folder</strong> or{' '}
                <strong>Test Open Folder</strong>, your browser prompts to allow this site to open{' '}
                <strong>{WINDOWS_HELPER_DISPLAY_NAME}</strong> — check <em>Always allow</em> for
                1-click access thereafter.
              </li>
              <li>
                The helper passes the URI via a process environment variable (avoiding shell
                injection), canonicalizes the path to block <code>..</code> traversal, checks it
                strictly starts with an entry in <code>allowed-roots.json</code>, and only passes
                folders to <code>explorer.exe</code> or standalone files to{' '}
                <code>explorer.exe /select,</code> — it never executes files.
              </li>
              <li>
                You can also run{' '}
                <code className="text-stone-300">
                  %LOCALAPPDATA%\{WINDOWS_HELPER_DIR_NAME}\uninstall.cmd
                </code>{' '}
                anytime to completely remove it.
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
