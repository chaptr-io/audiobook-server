import { describe, expect, it } from 'bun:test';
import {
  buildOpenFolderUri,
  computeRootsAllowlistHash,
  defaultClientFolderPreferences,
  getActiveClientRoots,
  getEffectiveFolderMappings,
  isCompatibleClientForPath,
  isWindowsClientPath,
  joinClientPath,
  normalizeClientRoot,
  PROTOCOL_SCHEME,
  resolveClientTarget,
} from '../src/lib/client-paths';
import { DEFAULT_ORGANIZATION_CONFIG } from '../src/lib/organizer-preview';
import {
  generateOpenFolderPs1,
  generatePowerShellInstallScript,
  generateSilentLauncherJs,
  generateWindowsInstallerCmd,
  generateWindowsUninstallerCmd,
  sanitizeWindowsAllowedRoots,
  WINDOWS_HELPER_DIR_NAME,
  WINDOWS_HELPER_DISPLAY_NAME,
  WINDOWS_HELPER_ENV_VAR,
} from '../src/lib/windows-helper';
import type { LibrarySummary } from '../src/types/api';

function makeLibraries(): LibrarySummary[] {
  return [
    {
      id: 'lib-1',
      name: 'Audiobooks',
      icon: 'headphones',
      usePathFallback: true,
      organization: DEFAULT_ORGANIZATION_CONFIG,
      displayOrder: 0,
      bookCount: 10,
      isScanning: false,
      folders: [
        {
          id: 'folder-main',
          fullPath: '/audiobooks',
          clientPath: 'Z:\\Audiobooks',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'folder-scifi',
          fullPath: '/audiobooks/scifi',
          clientPath: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'lib-2',
      name: 'Podcasts',
      icon: 'mic',
      usePathFallback: true,
      organization: DEFAULT_ORGANIZATION_CONFIG,
      displayOrder: 1,
      bookCount: 3,
      isScanning: false,
      folders: [
        {
          id: 'folder-unc',
          fullPath: '/media/podcasts',
          clientPath: '\\\\NAS\\Media\\Podcasts',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

describe('client-paths', () => {
  it('uses library-folder://open as the media-agnostic protocol scheme', () => {
    expect(PROTOCOL_SCHEME).toBe('library-folder');
    expect(buildOpenFolderUri('Z:\\Audiobooks\\Author\\Book', 'folder')).toBe(
      'library-folder://open?path=Z%3A%5CAudiobooks%5CAuthor%5CBook'
    );
    expect(
      buildOpenFolderUri(
        '\\\\NAS\\Audiobooks\\Sanderson, Brandon\\[2020] Book & More + #1 (100%).m4b',
        'file'
      )
    ).toBe(
      'library-folder://open?path=%5C%5CNAS%5CAudiobooks%5CSanderson%2C%20Brandon%5C%5B2020%5D%20Book%20%26%20More%20%2B%20%231%20(100%25).m4b&select=1'
    );
  });

  it('normalizes Windows drives, UNC/WSL paths, and POSIX paths safely', () => {
    expect(normalizeClientRoot('z:')).toBe('Z:\\');
    expect(normalizeClientRoot('z:/')).toBe('Z:\\');
    expect(normalizeClientRoot('z:\\Audiobooks\\')).toBe('Z:\\Audiobooks');
    expect(normalizeClientRoot('  //NAS/Audiobooks///  ')).toBe('\\\\NAS\\Audiobooks');
    expect(normalizeClientRoot('\\\\wsl.localhost\\Ubuntu\\home\\user\\books\\')).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\user\\books'
    );
    expect(normalizeClientRoot('/Volumes/Audiobooks/')).toBe('/Volumes/Audiobooks');
    expect(normalizeClientRoot('/')).toBe('/');
    expect(normalizeClientRoot('\\\\NAS')).toBeNull();
    expect(normalizeClientRoot('Z:\\Bad"Quote')).toBeNull();
    expect(normalizeClientRoot('Z:\\Bad\nLine')).toBeNull();
    expect(normalizeClientRoot('   ')).toBeNull();
  });

  it('joins POSIX relative paths onto Windows and POSIX roots while rejecting traversal', () => {
    expect(joinClientPath('Z:\\', 'Author/Series/Book')).toBe('Z:\\Author\\Series\\Book');
    expect(joinClientPath('Z:\\Audiobooks', 'Author/Series/Book')).toBe(
      'Z:\\Audiobooks\\Author\\Series\\Book'
    );
    expect(joinClientPath('\\\\NAS\\Media', 'Author/Book 1.m4b')).toBe(
      '\\\\NAS\\Media\\Author\\Book 1.m4b'
    );
    expect(joinClientPath('/Volumes/Audiobooks', 'Author/Book')).toBe(
      '/Volumes/Audiobooks/Author/Book'
    );
    expect(joinClientPath('Z:\\Audiobooks', '')).toBe('Z:\\Audiobooks');
    expect(joinClientPath('Z:\\Audiobooks', '../Windows/System32')).toBeNull();
    expect(joinClientPath('Z:\\Audiobooks', 'Author/./Book')).toBeNull();
    expect(joinClientPath('Z:\\Audiobooks', 'Author/Bad"Name')).toBeNull();
  });

  it('resolves configured client path and parent prefix inheritance directly from server libraries', () => {
    const libs = makeLibraries();

    // 1. Direct configured clientPath
    const configuredTarget = resolveClientTarget(
      {
        folderId: 'folder-main',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/01 Final Empire',
        pathKind: 'folder',
      },
      libs
    );
    expect(configuredTarget).toEqual({
      clientPath: 'Z:\\Audiobooks\\Brandon Sanderson\\Mistborn\\01 Final Empire',
      serverPath: '/audiobooks/Brandon Sanderson/Mistborn/01 Final Empire',
      pathKind: 'folder',
      protocolUri:
        'library-folder://open?path=Z%3A%5CAudiobooks%5CBrandon%20Sanderson%5CMistborn%5C01%20Final%20Empire',
      source: 'configured',
      matchedFolderId: 'folder-main',
    });

    // 2. Parent prefix inheritance (/audiobooks/scifi inherits from /audiobooks -> Z:\Audiobooks)
    const inheritedTarget = resolveClientTarget(
      {
        folderId: 'folder-scifi',
        folderFullPath: '/audiobooks/scifi',
        relativePath: 'Frank Herbert/Dune.m4b',
        pathKind: 'file',
      },
      libs
    );
    expect(inheritedTarget).toEqual({
      clientPath: 'Z:\\Audiobooks\\scifi\\Frank Herbert\\Dune.m4b',
      serverPath: '/audiobooks/scifi/Frank Herbert/Dune.m4b',
      pathKind: 'file',
      protocolUri:
        'library-folder://open?path=Z%3A%5CAudiobooks%5Cscifi%5CFrank%20Herbert%5CDune.m4b&select=1',
      source: 'inherited_prefix',
      matchedFolderId: 'folder-main',
    });

    // 3. Unconfigured folder without matching parent returns null
    const unmappedTarget = resolveClientTarget(
      {
        folderId: 'folder-other',
        folderFullPath: '/other-mount',
        relativePath: 'Author/Book',
      },
      libs
    );
    expect(unmappedTarget).toBeNull();

    // 4. Effective mappings and deduplicated active client roots
    const effective = getEffectiveFolderMappings(libs);
    expect(effective.find((m) => m.folderId === 'folder-main')).toMatchObject({
      effectiveClientPath: 'Z:\\Audiobooks',
      source: 'configured',
    });
    expect(effective.find((m) => m.folderId === 'folder-scifi')).toMatchObject({
      effectiveClientPath: null,
      source: 'unconfigured',
    });
    expect(effective.find((m) => m.folderId === 'folder-unc')).toMatchObject({
      effectiveClientPath: '\\\\NAS\\Media\\Podcasts',
      source: 'configured',
    });
    expect(getActiveClientRoots(libs)).toEqual(['Z:\\Audiobooks', '\\\\NAS\\Media\\Podcasts']);
  });

  it('computes order- and case-insensitive Windows root allowlist hashes for drift detection', () => {
    const h1 = computeRootsAllowlistHash(['Z:\\Audiobooks', '\\\\NAS\\Media']);
    const h2 = computeRootsAllowlistHash(['\\\\nas\\media\\', 'z:/Audiobooks/']);
    const h3 = computeRootsAllowlistHash(['Z:\\Audiobooks', 'Y:\\Other']);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(isWindowsClientPath('Z:\\Audiobooks')).toBe(true);
    expect(isWindowsClientPath('/Volumes/Audiobooks')).toBe(false);
  });

  it('defaults protocolHandlerEnabled to false on mobile UAs and true on desktop UAs', () => {
    expect(
      defaultClientFolderPreferences('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
        .protocolHandlerEnabled
    ).toBe(false);
    expect(
      defaultClientFolderPreferences('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
        .protocolHandlerEnabled
    ).toBe(true);
  });
});

describe('windows-helper generators', () => {
  it('generates a safe, PowerShell 5.1-compatible open-folder.ps1 handler', () => {
    const ps1 = generateOpenFolderPs1();
    expect(ps1).toContain(`$env:${WINDOWS_HELPER_ENV_VAR}`);
    expect(ps1).toContain("Equals('library-folder'");
    expect(ps1).toContain('[System.IO.Path]::GetFullPath');
    expect(ps1).toContain('[System.IO.Directory]::Exists');
    expect(ps1).toContain('[System.IO.File]::Exists');
    expect(ps1).toContain('/select,"');
    // Must never use Test-Path -Path which breaks on [brackets] in filenames
    expect(ps1).not.toContain('Test-Path');
  });

  it('generates a silent launch.js wrapper that passes URI via env var without CLI interpolation', () => {
    const js = generateSilentLauncherJs();
    expect(js).toContain(`procEnv("${WINDOWS_HELPER_ENV_VAR}") = args(0);`);
    expect(js).toContain('0,');
    expect(js).not.toContain('-Uri');
  });

  it('generates a pure-ASCII CRLF .cmd installer embedding UTF-8 Unicode allowed roots via Base64', () => {
    const roots = ['Z:\\Hörbücher & Audio', '\\\\NAS\\Audiobooks\\', '/Volumes/IgnoredPosix'];
    expect(sanitizeWindowsAllowedRoots(roots)).toEqual([
      'Z:\\Hörbücher & Audio',
      '\\\\NAS\\Audiobooks',
    ]);

    const cmd = generateWindowsInstallerCmd(roots);
    // Pure ASCII so cmd.exe codepages never mangle bytes
    expect(/^[\x09\x0a\x0d\x20-\x7e]+$/.test(cmd)).toBe(true);
    // Uses CRLF line endings
    expect(cmd).toContain('\r\n');
    expect(cmd.replace(/\r\n/g, '')).not.toContain('\n');

    // Marker split works cleanly without matching the inline PowerShell command
    const marker = '#__PS1_START__';
    const markerIndex = cmd.indexOf(marker);
    expect(markerIndex).toBeGreaterThan(0);
    expect(cmd.indexOf(marker, markerIndex + 1)).toBe(-1);

    // Extract and decode the embedded allowed-roots.json Base64 payload
    const payload = cmd.slice(markerIndex + marker.length);
    const rootsMatch = payload.match(
      /allowed-roots\.json'.*?FromBase64String\('([A-Za-z0-9+/=]+)'\)/
    );
    expect(rootsMatch?.[1]).toBeTruthy();
    const decodedJson = JSON.parse(decodeBase64Utf8(rootsMatch![1]!)) as {
      version: number;
      roots: string[];
    };
    expect(decodedJson).toEqual({
      version: 1,
      roots: ['Z:\\Hörbücher & Audio', '\\\\NAS\\Audiobooks'],
    });

    expect(payload).toContain(`HKCU:\\Software\\Classes\\${PROTOCOL_SCHEME}`);
    expect(payload).toContain(`URL:${WINDOWS_HELPER_DISPLAY_NAME}`);
    expect(payload).toContain(WINDOWS_HELPER_DIR_NAME);
  });

  it('generates PowerShell pasteable install script and clean uninstaller .cmd', () => {
    const psInstall = generatePowerShellInstallScript(['Z:\\Audiobooks']);
    expect(psInstall.startsWith('& {\r\n')).toBe(true);
    expect(psInstall.trimEnd().endsWith('}')).toBe(true);

    const uninstall = generateWindowsUninstallerCmd();
    expect(uninstall).toContain(`HKCU\\Software\\Classes\\${PROTOCOL_SCHEME}`);
    expect(uninstall).toContain(`%LOCALAPPDATA%\\${WINDOWS_HELPER_DIR_NAME}`);
    expect(uninstall).toContain('\r\n');
  });

  it('matches client path compatibility against client OS and mobile user agents', () => {
    const winDesktop =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
    const macDesktop =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
    const linuxDesktop =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
    const androidMobile =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36';
    const iosMobile =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

    // Windows paths: only compatible with Windows desktop
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', winDesktop)).toBe(true);
    expect(isCompatibleClientForPath('\\\\NAS\\Media\\Book', winDesktop)).toBe(true);
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', macDesktop)).toBe(false);
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', linuxDesktop)).toBe(false);
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', androidMobile)).toBe(false);
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', iosMobile)).toBe(false);

    // POSIX paths: compatible with macOS / Linux desktop, not Windows or mobile
    expect(isCompatibleClientForPath('/Volumes/Audiobooks/Book', macDesktop)).toBe(true);
    expect(isCompatibleClientForPath('/mnt/audiobooks/Book', linuxDesktop)).toBe(true);
    expect(isCompatibleClientForPath('/Volumes/Audiobooks/Book', winDesktop)).toBe(false);
    expect(isCompatibleClientForPath('/Volumes/Audiobooks/Book', androidMobile)).toBe(false);

    // Empty path or empty UA: never compatible
    expect(isCompatibleClientForPath('', winDesktop)).toBe(false);
    expect(isCompatibleClientForPath('U:\\books\\audiobooks\\Book', '')).toBe(false);
  });
});
