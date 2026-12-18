import { useCallback, useEffect, useState } from 'react';
import type { LibrarySummary } from '../types/api';
import { isNativeAndroid } from './native-bridge';

export const PROTOCOL_SCHEME = 'library-folder';
export const CLIENT_FOLDER_PREFS_STORAGE_KEY = 'library_client_folder_prefs_v1';
const PREFS_CHANGE_EVENT = 'library-client-folder-prefs-changed';

export interface ClientFolderPreferences {
  /**
   * Whether the "Open Folder" custom URI protocol launcher is enabled on this device.
   * Defaults to `true` on desktop browsers and `false` on mobile browsers.
   */
  protocolHandlerEnabled: boolean;
  /**
   * Deterministic hash of the effective client roots last exported into the helper installer,
   * used to warn when roots change and the Windows allowlist should be refreshed.
   */
  lastInstalledRootsHash: string | null;
}

export interface ClientTargetInput {
  folderId?: string | null;
  folderFullPath: string;
  relativePath: string;
  pathKind?: 'folder' | 'file';
}

export interface ResolvedClientTarget {
  clientPath: string;
  serverPath: string;
  pathKind: 'folder' | 'file';
  protocolUri: string;
  source: 'configured' | 'inherited_prefix';
  matchedFolderId: string | null;
}

export interface EffectiveFolderMapping {
  libraryId: string;
  libraryName: string;
  folderId: string;
  serverPath: string;
  effectiveClientPath: string | null;
  source: 'configured' | 'unconfigured';
}

export function isLikelyMobileDevice(userAgent?: string): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '');
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export function defaultClientFolderPreferences(userAgent?: string): ClientFolderPreferences {
  return {
    protocolHandlerEnabled: !isLikelyMobileDevice(userAgent),
    lastInstalledRootsHash: null,
  };
}

export function isWindowsClientPath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('\\\\') ||
    trimmed.startsWith('//') ||
    /^[A-Za-z]:/.test(trimmed) ||
    trimmed.includes('\\')
  );
}

/**
 * Returns true when the current client OS/device is compatible with the given client path:
 * - Mobile browsers and native Android WebView are never compatible.
 * - Windows paths (drive letters, UNC, backslashes) require a Windows desktop client.
 * - POSIX paths require a non-Windows desktop client (macOS, Linux, etc.).
 */
export function isCompatibleClientForPath(clientPath: string, userAgent?: string): boolean {
  if (!clientPath.trim()) return false;
  if (userAgent === undefined && isNativeAndroid()) return false;
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '');
  if (!ua || isLikelyMobileDevice(ua)) return false;

  const isWindowsClient = /\bWindows\b/i.test(ua);
  return isWindowsClientPath(clientPath) ? isWindowsClient : !isWindowsClient;
}

export function normalizeServerRoot(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!trimmed || trimmed === '/') return '/';
  return trimmed.replace(/\/+$/, '');
}

/**
 * Normalizes a client root path (Windows drive, UNC share, WSL UNC, or POSIX path).
 * Returns null if blank or containing invalid control characters / quotes.
 */
export function normalizeClientRoot(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed) || trimmed.includes('"')) {
    return null;
  }

  // UNC path (\\server\share... or //server/share...)
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    const rest = trimmed
      .slice(2)
      .replace(/[\\/]+/g, '\\')
      .replace(/^\\+/, '')
      .replace(/\\+$/, '');
    const parts = rest.split('\\').filter(Boolean);
    if (parts.length < 2) return null;
    return `\\\\${parts.join('\\')}`;
  }

  // Windows drive letter path (Z:\..., Z:/..., or Z:)
  if (/^[A-Za-z]:/.test(trimmed)) {
    const drive = trimmed[0]!.toUpperCase();
    const afterDrive = trimmed
      .slice(2)
      .replace(/[\\/]+/g, '\\')
      .replace(/^\\+/, '')
      .replace(/\\+$/, '');
    return afterDrive ? `${drive}:\\${afterDrive}` : `${drive}:\\`;
  }

  if (trimmed.includes('\\')) {
    const collapsed = trimmed.replace(/[\\/]+/g, '\\').replace(/\\+$/, '');
    return collapsed || null;
  }

  // POSIX path
  const collapsed = trimmed.replace(/\/+/g, '/');
  if (collapsed === '/') return '/';
  return collapsed.replace(/\/+$/, '');
}

/**
 * Joins a POSIX relative path (from the server) onto a normalized Windows or POSIX client root.
 * Rejects path traversal (`..` / `.`) or control characters.
 */
export function joinClientPath(clientRoot: string, relativePosixPath: string): string | null {
  const normRoot = normalizeClientRoot(clientRoot);
  if (!normRoot) return null;

  if (/[\x00-\x1f\x7f]/.test(relativePosixPath) || relativePosixPath.includes('"')) {
    return null;
  }

  const cleanedRel = relativePosixPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanedRel) return normRoot;

  const segments = cleanedRel.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      return null;
    }
  }

  if (isWindowsClientPath(normRoot)) {
    const joinedRel = segments.join('\\');
    return normRoot.endsWith('\\') ? `${normRoot}${joinedRel}` : `${normRoot}\\${joinedRel}`;
  }

  const joinedRel = segments.join('/');
  return normRoot === '/' ? `/${joinedRel}` : `${normRoot}/${joinedRel}`;
}

export function buildOpenFolderUri(
  clientPath: string,
  pathKind: 'folder' | 'file' = 'folder'
): string {
  const encodedPath = encodeURIComponent(clientPath);
  if (pathKind === 'file') {
    return `${PROTOCOL_SCHEME}://open?path=${encodedPath}&select=1`;
  }
  return `${PROTOCOL_SCHEME}://open?path=${encodedPath}`;
}

export function getEffectiveFolderMappings(libraries: LibrarySummary[]): EffectiveFolderMapping[] {
  const result: EffectiveFolderMapping[] = [];
  for (const lib of libraries) {
    for (const folder of lib.folders) {
      const configuredPath = normalizeClientRoot(folder.clientPath);
      result.push({
        libraryId: lib.id,
        libraryName: lib.name,
        folderId: folder.id,
        serverPath: normalizeServerRoot(folder.fullPath),
        effectiveClientPath: configuredPath,
        source: configuredPath ? 'configured' : 'unconfigured',
      });
    }
  }
  return result;
}

/**
 * Returns deduplicated, normalized client root paths currently configured across libraries
 * (used to populate the Windows helper's `allowed-roots.json` allowlist).
 */
export function getActiveClientRoots(libraries: LibrarySummary[]): string[] {
  const mappings = getEffectiveFolderMappings(libraries);
  const seen = new Set<string>();
  const roots: string[] = [];

  for (const m of mappings) {
    if (!m.effectiveClientPath) continue;
    const dedupeKey = isWindowsClientPath(m.effectiveClientPath)
      ? m.effectiveClientPath.toLowerCase()
      : m.effectiveClientPath;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    roots.push(m.effectiveClientPath);
  }

  return roots;
}

/**
 * Deterministic lightweight hash of active client roots for drift detection.
 */
export function computeRootsAllowlistHash(roots: string[]): string {
  const normalized = roots
    .map((r) => normalizeClientRoot(r))
    .filter((r): r is string => Boolean(r))
    .map((r) => (isWindowsClientPath(r) ? r.toLowerCase() : r))
    .sort();
  const payload = normalized.join('\n');
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function formatServerPath(root: string, rel: string): string {
  const normRoot = normalizeServerRoot(root);
  const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanRel) return normRoot;
  return normRoot === '/' ? `/${cleanRel}` : `${normRoot}/${cleanRel}`;
}

/**
 * Resolves a server-side book or series folder target to a client path and `library-folder://open` URI.
 *
 * Precedence:
 * 1. Exact `folderId` configured `clientPath`
 * 2. Longest matching POSIX parent prefix among other configured library folders
 */
export function resolveClientTarget(
  target: ClientTargetInput,
  libraries: LibrarySummary[]
): ResolvedClientTarget | null {
  const pathKind: 'folder' | 'file' = target.pathKind ?? 'folder';
  const targetServerRoot = normalizeServerRoot(target.folderFullPath);
  const cleanRel = target.relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const fullServerPath = formatServerPath(targetServerRoot, cleanRel);

  const mappings = getEffectiveFolderMappings(libraries);

  // 1. Exact folderId match
  if (target.folderId) {
    const exact = mappings.find((m) => m.folderId === target.folderId);
    if (exact?.effectiveClientPath) {
      const clientPath = joinClientPath(exact.effectiveClientPath, cleanRel);
      if (!clientPath) return null;
      return {
        clientPath,
        serverPath: fullServerPath,
        pathKind,
        protocolUri: buildOpenFolderUri(clientPath, pathKind),
        source: 'configured',
        matchedFolderId: exact.folderId,
      };
    }
  }

  // 2. Longest matching POSIX prefix across configured library folders
  let bestMatch: { mapping: EffectiveFolderMapping; remainder: string } | null = null;

  for (const m of mappings) {
    if (!m.effectiveClientPath) continue;
    const candidateRoot = m.serverPath;

    let remainder: string | null = null;
    if (fullServerPath === candidateRoot) {
      remainder = '';
    } else if (candidateRoot === '/') {
      remainder = fullServerPath.replace(/^\/+/, '');
    } else if (fullServerPath.startsWith(`${candidateRoot}/`)) {
      remainder = fullServerPath.slice(candidateRoot.length + 1);
    }

    if (remainder === null) continue;
    if (!bestMatch || candidateRoot.length > bestMatch.mapping.serverPath.length) {
      bestMatch = { mapping: m, remainder };
    }
  }

  if (!bestMatch?.mapping.effectiveClientPath) {
    return null;
  }

  const clientPath = joinClientPath(bestMatch.mapping.effectiveClientPath, bestMatch.remainder);
  if (!clientPath) return null;

  const isExactServerRoot = bestMatch.mapping.serverPath === targetServerRoot;
  const source: ResolvedClientTarget['source'] = isExactServerRoot
    ? 'configured'
    : 'inherited_prefix';

  return {
    clientPath,
    serverPath: fullServerPath,
    pathKind,
    protocolUri: buildOpenFolderUri(clientPath, pathKind),
    source,
    matchedFolderId: bestMatch.mapping.folderId,
  };
}

/**
 * Triggers the `library-folder://open` custom URI handler cleanly inside a user click gesture
 * without navigating away from the SPA or leaving a stray blank tab.
 */
export function triggerOpenClientFolder(uri: string): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = uri;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Copies text to the clipboard with an HTTP/non-secure-context fallback.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-secure HTTP contexts
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function readClientFolderPreferences(): ClientFolderPreferences {
  const fallback = defaultClientFolderPreferences();
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(CLIENT_FOLDER_PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ClientFolderPreferences> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;

    return {
      protocolHandlerEnabled:
        typeof parsed.protocolHandlerEnabled === 'boolean'
          ? parsed.protocolHandlerEnabled
          : fallback.protocolHandlerEnabled,
      lastInstalledRootsHash:
        typeof parsed.lastInstalledRootsHash === 'string' ? parsed.lastInstalledRootsHash : null,
    };
  } catch {
    return fallback;
  }
}

export function writeClientFolderPreferences(next: ClientFolderPreferences): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CLIENT_FOLDER_PREFS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PREFS_CHANGE_EVENT, { detail: next }));
  }
}

/**
 * React hook subscribed to per-device client folder preferences across components & browser tabs.
 */
export function useClientFolderPreferences() {
  const [prefs, setPrefsState] = useState<ClientFolderPreferences>(() =>
    readClientFolderPreferences()
  );

  useEffect(() => {
    const handleLocalEvent = (e: Event) => {
      const detail = (e as CustomEvent<ClientFolderPreferences>).detail;
      setPrefsState(detail ?? readClientFolderPreferences());
    };
    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === CLIENT_FOLDER_PREFS_STORAGE_KEY) {
        setPrefsState(readClientFolderPreferences());
      }
    };
    window.addEventListener(PREFS_CHANGE_EVENT, handleLocalEvent);
    window.addEventListener('storage', handleStorageEvent);
    return () => {
      window.removeEventListener(PREFS_CHANGE_EVENT, handleLocalEvent);
      window.removeEventListener('storage', handleStorageEvent);
    };
  }, []);

  const updatePrefs = useCallback(
    (updater: (prev: ClientFolderPreferences) => ClientFolderPreferences) => {
      const current = readClientFolderPreferences();
      const next = updater(current);
      setPrefsState(next);
      writeClientFolderPreferences(next);
    },
    []
  );

  const setProtocolHandlerEnabled = useCallback(
    (enabled: boolean) => {
      updatePrefs((prev) => ({
        ...prev,
        protocolHandlerEnabled: enabled,
      }));
    },
    [updatePrefs]
  );

  const markRootsInstalled = useCallback(
    (rootsHash: string) => {
      updatePrefs((prev) => ({
        ...prev,
        lastInstalledRootsHash: rootsHash,
      }));
    },
    [updatePrefs]
  );

  return {
    prefs,
    updatePrefs,
    setProtocolHandlerEnabled,
    markRootsInstalled,
  };
}
