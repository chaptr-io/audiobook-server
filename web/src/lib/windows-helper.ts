import { isWindowsClientPath, normalizeClientRoot, PROTOCOL_SCHEME } from './client-paths';

export const WINDOWS_HELPER_DIR_NAME = 'LibraryFolderHelper';
export const WINDOWS_HELPER_DISPLAY_NAME = 'Library Folder Helper';
export const WINDOWS_HELPER_ENV_VAR = 'LIBRARY_FOLDER_OPEN_URI';
export const WINDOWS_INSTALLER_FILENAME = 'install-library-folder-helper.cmd';
export const WINDOWS_UNINSTALLER_FILENAME = 'uninstall-library-folder-helper.cmd';

function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

export function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Filters and deduplicates Windows-compatible root paths for `allowed-roots.json`.
 */
export function sanitizeWindowsAllowedRoots(roots: string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of roots) {
    const norm = normalizeClientRoot(raw);
    if (!norm) continue;
    // Allow Windows drive letters, UNC/WSL shares, or backslash paths
    if (!isWindowsClientPath(norm)) continue;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(norm);
  }
  return clean;
}

/**
 * Generates the Windows PowerShell 5.1-compatible handler script (`open-folder.ps1`).
 * Validates the `library-folder://open` URI, canonicalizes the target path, enforces
 * strict directory-boundary prefix matching against `allowed-roots.json`, and opens
 * Explorer safely without ever executing files.
 */
export function generateOpenFolderPs1(): string {
  const lines = [
    'param(',
    "  [string]$Uri = ''",
    ')',
    "$ErrorActionPreference = 'Stop'",
    '',
    'function Show-HelperError([string]$Message) {',
    '  try {',
    '    $ws = New-Object -ComObject WScript.Shell',
    `    [void]$ws.Popup($Message, 0, '${WINDOWS_HELPER_DISPLAY_NAME}', 48)`,
    '  } catch {',
    '    try {',
    '      Add-Type -AssemblyName System.Windows.Forms',
    `      [void][System.Windows.Forms.MessageBox]::Show($Message, '${WINDOWS_HELPER_DISPLAY_NAME}', 'OK', 'Warning')`,
    '    } catch {',
    '      # ignore popup error',
    '    }',
    '  }',
    '}',
    '',
    `$rawUri = $env:${WINDOWS_HELPER_ENV_VAR}`,
    'if ([string]::IsNullOrWhiteSpace($rawUri)) {',
    '  $rawUri = $Uri',
    '}',
    'if ([string]::IsNullOrWhiteSpace($rawUri)) {',
    '  exit 0',
    '}',
    '',
    'try {',
    '  $parsed = [System.Uri]$rawUri',
    '} catch {',
    `  Show-HelperError 'Invalid ${PROTOCOL_SCHEME}:// URI.'`,
    '  exit 1',
    '}',
    '',
    `if (-not $parsed.Scheme.Equals('${PROTOCOL_SCHEME}', [System.StringComparison]::OrdinalIgnoreCase)) {`,
    '  exit 1',
    '}',
    '',
    '$query = $parsed.Query',
    "if ($query.StartsWith('?')) { $query = $query.Substring(1) }",
    '$targetRaw = $null',
    '',
    "foreach ($pair in ($query -split '&')) {",
    '  if ([string]::IsNullOrEmpty($pair)) { continue }',
    "  $kv = $pair -split '=', 2",
    '  $k = [System.Uri]::UnescapeDataString($kv[0])',
    "  $v = ''",
    '  if ($kv.Length -gt 1) {',
    '    $v = [System.Uri]::UnescapeDataString($kv[1])',
    '  }',
    "  if ($k -eq 'path') { $targetRaw = $v }",
    '}',
    '',
    'if ([string]::IsNullOrWhiteSpace($targetRaw)) {',
    "  Show-HelperError 'No folder path was provided.'",
    '  exit 1',
    '}',
    '',
    'if ($targetRaw.IndexOf(\'"\') -ge 0 -or $targetRaw -match \'[\\x00-\\x1f\\x7f]\') {',
    "  Show-HelperError 'Blocked path containing invalid characters.'",
    '  exit 1',
    '}',
    '',
    'try {',
    '  $fullTarget = [System.IO.Path]::GetFullPath($targetRaw)',
    '} catch {',
    '  Show-HelperError ("Invalid folder path:`n`n" + $targetRaw)',
    '  exit 1',
    '}',
    '',
    "$configPath = Join-Path $PSScriptRoot 'allowed-roots.json'",
    'if (-not [System.IO.File]::Exists($configPath)) {',
    `  Show-HelperError '${WINDOWS_HELPER_DISPLAY_NAME} allowlist (allowed-roots.json) is missing. Please re-run the installer.'`,
    '  exit 1',
    '}',
    '',
    '$configJson = [System.IO.File]::ReadAllText($configPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json',
    '$allowedRoots = @($configJson.roots)',
    '$isAllowed = $false',
    "$normalizedTarget = $fullTarget.TrimEnd('\\')",
    '',
    'foreach ($rootRaw in $allowedRoots) {',
    '  if ([string]::IsNullOrWhiteSpace([string]$rootRaw)) { continue }',
    '  try {',
    '    $rootFull = [System.IO.Path]::GetFullPath([string]$rootRaw)',
    '  } catch {',
    '    continue',
    '  }',
    "  $rootNoTrail = $rootFull.TrimEnd('\\')",
    "  $rootPrefix = $rootNoTrail + '\\'",
    '  if (',
    '    $normalizedTarget.Equals($rootNoTrail, [System.StringComparison]::OrdinalIgnoreCase) -or',
    '    $fullTarget.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)',
    '  ) {',
    '    $isAllowed = $true',
    '    break',
    '  }',
    '}',
    '',
    'if (-not $isAllowed) {',
    `  Show-HelperError ("Blocked path outside your allowed library roots:\`n\`n" + $fullTarget + "\`n\`nUpdate your client folder mapping and re-run the ${WINDOWS_HELPER_DISPLAY_NAME} installer if you added a new root.")`,
    '  exit 1',
    '}',
    '',
    'if ([System.IO.Directory]::Exists($fullTarget)) {',
    '  [void][System.Diagnostics.Process]::Start(\'explorer.exe\', (\'"\' + $fullTarget + \'"\'))',
    '  exit 0',
    '}',
    '',
    'if ([System.IO.File]::Exists($fullTarget)) {',
    '  [void][System.Diagnostics.Process]::Start(\'explorer.exe\', (\'/select,"\' + $fullTarget + \'"\'))',
    '  exit 0',
    '}',
    '',
    'Show-HelperError ("Folder or file not found on this PC:`n`n" + $fullTarget + "`n`nMake sure the drive or network share is connected, or update your client folder mapping.")',
    'exit 1',
  ];
  return toCrlf(lines.join('\n') + '\n');
}

/**
 * Generates the tiny WSH JScript silent launcher (`launch.js`) invoked via `wscript.exe //B //NoLogo`.
 * Passes the URI strictly through a process environment variable so no untrusted input is ever
 * interpolated into a shell or command line, and runs PowerShell with window style 0 (no console flash).
 */
export function generateSilentLauncherJs(): string {
  const lines = [
    'var args = WScript.Arguments;',
    'if (args.length < 1) {',
    '  WScript.Quit(0);',
    '}',
    'var shell = new ActiveXObject("WScript.Shell");',
    'var fso = new ActiveXObject("Scripting.FileSystemObject");',
    'var scriptDir = fso.GetParentFolderName(WScript.ScriptFullName);',
    'var ps1Path = fso.BuildPath(scriptDir, "open-folder.ps1");',
    'var procEnv = shell.Environment("Process");',
    `procEnv("${WINDOWS_HELPER_ENV_VAR}") = args(0);`,
    'shell.Run(',
    '  \'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "\' + ps1Path + \'"\',',
    '  0,',
    '  false',
    ');',
  ];
  return toCrlf(lines.join('\n') + '\n');
}

/**
 * Generates a pure-ASCII Windows `.cmd` uninstaller that removes the HKCU protocol key
 * and `%LOCALAPPDATA%\LibraryFolderHelper\`.
 */
export function generateWindowsUninstallerCmd(): string {
  const lines = [
    '@echo off',
    'setlocal',
    `echo Removing ${WINDOWS_HELPER_DISPLAY_NAME}...`,
    `reg delete "HKCU\\Software\\Classes\\${PROTOCOL_SCHEME}" /f >nul 2>&1`,
    `if exist "%LOCALAPPDATA%\\${WINDOWS_HELPER_DIR_NAME}" (`,
    `  rmdir /s /q "%LOCALAPPDATA%\\${WINDOWS_HELPER_DIR_NAME}"`,
    ')',
    `echo ${WINDOWS_HELPER_DISPLAY_NAME} has been uninstalled.`,
    'echo.',
    'pause',
  ];
  return toCrlf(lines.join('\n') + '\n');
}

function buildInstallerPowerShellBody(allowedRoots: string[]): string {
  const cleanRoots = sanitizeWindowsAllowedRoots(allowedRoots);
  const configJson = JSON.stringify({ version: 1, roots: cleanRoots }, null, 2) + '\n';
  const rootsB64 = encodeUtf8ToBase64(configJson);
  const ps1B64 = encodeUtf8ToBase64(generateOpenFolderPs1());
  const jsB64 = encodeUtf8ToBase64(generateSilentLauncherJs());
  const uninstallB64 = encodeUtf8ToBase64(generateWindowsUninstallerCmd());

  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$installDir = Join-Path $env:LOCALAPPDATA '${WINDOWS_HELPER_DIR_NAME}'`,
    '[void][System.IO.Directory]::CreateDirectory($installDir)',
    '$utf8NoBom = New-Object System.Text.UTF8Encoding($false)',
    '',
    `[System.IO.File]::WriteAllText((Join-Path $installDir 'allowed-roots.json'), [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${rootsB64}')), $utf8NoBom)`,
    `[System.IO.File]::WriteAllText((Join-Path $installDir 'open-folder.ps1'), [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${ps1B64}')), $utf8NoBom)`,
    `[System.IO.File]::WriteAllText((Join-Path $installDir 'launch.js'), [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${jsB64}')), $utf8NoBom)`,
    `[System.IO.File]::WriteAllText((Join-Path $installDir 'uninstall.cmd'), [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${uninstallB64}')), $utf8NoBom)`,
    '',
    '# Prefer silent wscript.exe launcher unless Windows Script Host is disabled by policy',
    '$wshDisabled = $false',
    "foreach ($wshKey in @('HKLM:\\Software\\Microsoft\\Windows Script Host\\Settings', 'HKCU:\\Software\\Microsoft\\Windows Script Host\\Settings')) {",
    '  try {',
    "    $val = (Get-ItemProperty -Path $wshKey -Name Enabled -ErrorAction Stop).Enabled",
    '    if ($val -eq 0) { $wshDisabled = $true }',
    '  } catch {}',
    '}',
    '',
    "$launchJs = Join-Path $installDir 'launch.js'",
    "$openPs1 = Join-Path $installDir 'open-folder.ps1'",
    'if (-not $wshDisabled -and (Get-Command wscript.exe -ErrorAction SilentlyContinue)) {',
    '  $commandValue = \'wscript.exe //B //NoLogo "\' + $launchJs + \'" "%1"\'',
    '} else {',
    '  $commandValue = \'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "\' + $openPs1 + \'" -Uri "%1"\'',
    '}',
    '',
    `$regBase = 'HKCU:\\Software\\Classes\\${PROTOCOL_SCHEME}'`,
    '$regIcon = Join-Path $regBase \'DefaultIcon\'',
    '$regCmd = Join-Path $regBase \'shell\\open\\command\'',
    'New-Item -Path $regBase -Force | Out-Null',
    `Set-ItemProperty -Path $regBase -Name '(default)' -Value 'URL:${WINDOWS_HELPER_DISPLAY_NAME}'`,
    "Set-ItemProperty -Path $regBase -Name 'URL Protocol' -Value ''",
    'New-Item -Path $regIcon -Force | Out-Null',
    "Set-ItemProperty -Path $regIcon -Name '(default)' -Value 'explorer.exe,0'",
    'New-Item -Path $regCmd -Force | Out-Null',
    "Set-ItemProperty -Path $regCmd -Name '(default)' -Value $commandValue",
    '',
    `Write-Host '${WINDOWS_HELPER_DISPLAY_NAME} installed successfully.' -ForegroundColor Green`,
    'Write-Host ("  Protocol : ' + PROTOCOL_SCHEME + '://open")',
    'Write-Host ("  Location : " + $installDir)',
    'Write-Host "  Allowed roots:"',
    '$installedCfg = [System.IO.File]::ReadAllText((Join-Path $installDir \'allowed-roots.json\'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json',
    'foreach ($r in @($installedCfg.roots)) { Write-Host ("    - " + $r) }',
  ];

  return lines.join('\n');
}

/**
 * Generates a pure-ASCII, CRLF-terminated Windows `.cmd` installer (`install-library-folder-helper.cmd`)
 * with embedded PowerShell payload (avoiding cmd.exe's 8191-character limit and escaping bugs).
 */
export function generateWindowsInstallerCmd(allowedRoots: string[]): string {
  const psBody = buildInstallerPowerShellBody(allowedRoots);
  const cmdHeader = [
    '@echo off',
    'setlocal',
    'set "INSTALLER_FILE=%~f0"',
    `echo Installing ${WINDOWS_HELPER_DISPLAY_NAME}...`,
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$s = [System.IO.File]::ReadAllText($env:INSTALLER_FILE, [System.Text.Encoding]::UTF8); $m = \'#__PS1_\' + \'START__\'; $i = $s.IndexOf($m); if ($i -lt 0) { throw \'Installer payload missing\' }; & ([ScriptBlock]::Create($s.Substring($i + $m.Length)))"',
    'set "ERR=%ERRORLEVEL%"',
    'echo.',
    'if not "%ERR%"=="0" (',
    '  echo Installation failed with exit code %ERR%.',
    ')',
    'pause',
    'exit /b %ERR%',
    '#__PS1_START__',
  ].join('\n');

  return toCrlf(`${cmdHeader}\n${psBody}\n`);
}

/**
 * Generates a self-contained PowerShell script block ready to paste directly into Windows Terminal / PowerShell.
 */
export function generatePowerShellInstallScript(allowedRoots: string[]): string {
  const psBody = buildInstallerPowerShellBody(allowedRoots);
  return toCrlf(`& {\n${psBody}\n}\n`);
}

/**
 * Triggers a browser download of a text file (e.g. `.cmd` installer or uninstaller).
 */
export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
