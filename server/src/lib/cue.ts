import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { ProbedChapter } from './ffprobe';
import { CUE_TMP_PREFIX } from './temp-names';

function decodeCueFileBytes(bytes: Uint8Array): { text: string; hasUtf8Bom: boolean } {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), hasUtf8Bom: false };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), hasUtf8Bom: false };
  }
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(payload), hasUtf8Bom };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(payload), hasUtf8Bom: false };
  }
}

function toDirKey(absPath: string): string {
  const dir = dirname(resolve(absPath));
  return process.platform === 'win32' || process.platform === 'darwin' ? dir.toLowerCase() : dir;
}

function escapeCueRefPreservingPathSlashes(value: string): string {
  // Standard CUE players treat backslashes in FILE paths as Windows separators, not escapes.
  return value.replace(/"/g, '\\"');
}

export interface ParsedCueTrack {
  trackNumber: number;
  title: string;
  startSec: number;
}

export interface ParsedCueFile {
  filename: string;
  tracks: ParsedCueTrack[];
}

export interface CueTrackTarget {
  id: string;
  absPath: string;
  filename: string;
  durationSec: number;
}

const FILE_QUOTED_RE = /^(\s*FILE\s+)"((?:\\.|[^"\\])*)"(.*)$/i;
const FILE_UNQUOTED_RE = /^(\s*FILE\s+)(\S+)(.*)$/i;
const TRACK_RE = /^\s*TRACK\s+(\d+)\s+(\S+)\s*$/i;
const TITLE_QUOTED_RE = /^\s*TITLE\s+"((?:\\.|[^"\\])*)"\s*$/i;
const TITLE_UNQUOTED_RE = /^\s*TITLE\s+(.+?)\s*$/i;
const INDEX_RE = /^\s*INDEX\s+(\d+)\s+(\d+):(\d{1,2}):(\d{1,2})\s*$/i;

function unescapeCueString(value: string): string {
  return value.replace(/\\(["\\])/g, '$1').trim();
}

function roundTimestamp(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

function parseCueTimestamp(minRaw: string, secRaw: string, frameRaw: string): number | null {
  const minutes = Number.parseInt(minRaw, 10);
  const seconds = Number.parseInt(secRaw, 10);
  const frames = Number.parseInt(frameRaw, 10);
  if (
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    !Number.isFinite(frames) ||
    minutes < 0 ||
    seconds < 0 ||
    seconds >= 60 ||
    frames < 0 ||
    frames >= 75
  ) {
    return null;
  }
  return roundTimestamp(minutes * 60 + seconds + frames / 75);
}

interface PendingCueTrack {
  trackNumber: number;
  isAudio: boolean;
  title: string | null;
  index01Sec: number | null;
  index00Sec: number | null;
}

/**
 * Parses a `.cue` sheet into `FILE` blocks containing `AUDIO` tracks and timestamps.
 * Book-level metadata (TITLE, PERFORMER, REM, etc.) is ignored.
 */
export function parseCueSheet(rawText: string): ParsedCueFile[] {
  const cleaned = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const lines = cleaned.split(/\r?\n/);

  const files: ParsedCueFile[] = [];
  let currentFile: { filename: string; tracks: ParsedCueTrack[] } | null = null;
  let currentTrack: PendingCueTrack | null = null;

  const finalizeTrack = () => {
    if (!currentFile || !currentTrack) {
      currentTrack = null;
      return;
    }
    if (currentTrack.isAudio) {
      const startSec = currentTrack.index01Sec ?? currentTrack.index00Sec;
      if (startSec !== null) {
        const idx = currentFile.tracks.length;
        const title = currentTrack.title || `Chapter ${idx + 1}`;
        currentFile.tracks.push({
          trackNumber: currentTrack.trackNumber,
          title,
          startSec,
        });
      }
    }
    currentTrack = null;
  };

  const finalizeFile = () => {
    finalizeTrack();
    if (currentFile && currentFile.tracks.length > 0) {
      files.push(currentFile);
    }
    currentFile = null;
  };

  for (const line of lines) {
    const quotedFile = line.match(FILE_QUOTED_RE);
    if (quotedFile) {
      finalizeFile();
      const filename = unescapeCueString(quotedFile[2] ?? '');
      if (filename) {
        currentFile = { filename, tracks: [] };
      }
      continue;
    }

    const unquotedFile = line.match(FILE_UNQUOTED_RE);
    if (unquotedFile) {
      finalizeFile();
      const filename = (unquotedFile[2] ?? '').trim();
      if (filename) {
        currentFile = { filename, tracks: [] };
      }
      continue;
    }

    if (!currentFile) {
      continue;
    }

    const trackMatch = line.match(TRACK_RE);
    if (trackMatch) {
      finalizeTrack();
      const trackNumber = Number.parseInt(trackMatch[1] ?? '0', 10);
      const mode = (trackMatch[2] ?? '').toUpperCase();
      currentTrack = {
        trackNumber: Number.isFinite(trackNumber) ? trackNumber : 0,
        isAudio: mode === 'AUDIO',
        title: null,
        index01Sec: null,
        index00Sec: null,
      };
      continue;
    }

    if (!currentTrack?.isAudio) {
      continue;
    }

    const titleQuoted = line.match(TITLE_QUOTED_RE);
    if (titleQuoted) {
      const parsed = unescapeCueString(titleQuoted[1] ?? '');
      if (parsed) {
        currentTrack.title = parsed;
      }
      continue;
    }

    const titleUnquoted = line.match(TITLE_UNQUOTED_RE);
    if (titleUnquoted) {
      const parsed = (titleUnquoted[1] ?? '').trim();
      if (parsed) {
        currentTrack.title = parsed;
      }
      continue;
    }

    const indexMatch = line.match(INDEX_RE);
    if (indexMatch) {
      const indexNum = Number.parseInt(indexMatch[1] ?? '', 10);
      const ts = parseCueTimestamp(indexMatch[2] ?? '', indexMatch[3] ?? '', indexMatch[4] ?? '');
      if (ts !== null) {
        if (indexNum === 1 && currentTrack.index01Sec === null) {
          currentTrack.index01Sec = ts;
        } else if (indexNum === 0 && currentTrack.index00Sec === null) {
          currentTrack.index00Sec = ts;
        }
      }
    }
  }

  finalizeFile();
  return files;
}

/**
 * Converts parsed CUE track timestamps into 0-based `ProbedChapter` entries
 * bounded by `trackDurationSec`.
 */
export function buildCueChaptersForTrack(
  cueTracks: ParsedCueTrack[],
  trackDurationSec: number
): ProbedChapter[] {
  if (cueTracks.length === 0) return [];

  const sorted = cueTracks
    .map((t, idx) => ({ ...t, originalOrder: idx }))
    .sort((a, b) => {
      if (a.startSec !== b.startSec) return a.startSec - b.startSec;
      return a.originalOrder - b.originalOrder;
    });

  const hasDuration = Number.isFinite(trackDurationSec) && trackDurationSec > 0;
  const filtered = hasDuration
    ? sorted.filter((t, idx) => t.startSec < trackDurationSec || (idx === 0 && t.startSec === 0))
    : sorted;

  if (filtered.length === 0) return [];

  return filtered.map((ct, idx) => {
    const startSec = roundTimestamp(Math.max(0, ct.startSec));
    const next = filtered[idx + 1];
    let endSec: number;
    if (next) {
      const rawEnd = Math.max(startSec, next.startSec);
      endSec = hasDuration ? Math.min(rawEnd, trackDurationSec) : rawEnd;
    } else {
      endSec = hasDuration ? Math.max(startSec, trackDurationSec) : startSec;
    }
    endSec = roundTimestamp(Math.max(startSec, endSec));

    return {
      index: idx,
      title: ct.title || `Chapter ${idx + 1}`,
      startSec,
      endSec,
    };
  });
}

function normalizeCueRefBasename(rawFilename: string): string {
  return basename(rawFilename.replace(/\\/g, '/'));
}

function findMatchingTrackForCueFile(
  pf: ParsedCueFile,
  parsedFileCount: number,
  cuePath: string,
  dirTracks: CueTrackTarget[]
): CueTrackTarget | undefined {
  const refBase = normalizeCueRefBasename(pf.filename);
  const refBaseLower = refBase.toLowerCase();

  const exact = dirTracks.find((t) => t.filename.toLowerCase() === refBaseLower);
  if (exact) return exact;

  if (parsedFileCount === 1) {
    const refStemLower = basename(refBase, extname(refBase)).toLowerCase();
    const byRefStem = dirTracks.find(
      (t) => basename(t.filename, extname(t.filename)).toLowerCase() === refStemLower
    );
    if (byRefStem) return byRefStem;

    const cueStemLower = basename(cuePath, extname(cuePath)).toLowerCase();
    const byCueStem = dirTracks.find(
      (t) => basename(t.filename, extname(t.filename)).toLowerCase() === cueStemLower
    );
    if (byCueStem) return byCueStem;

    if (dirTracks.length === 1) {
      return dirTracks[0];
    }
  }

  return undefined;
}

/**
 * Reads candidate `.cue` files and resolves chapter lists for matching tracks
 * in the same directory.
 */
export async function resolveCueChaptersForTracks(
  cuePaths: string[],
  trackTargets: CueTrackTarget[]
): Promise<Map<string, ProbedChapter[]>> {
  const result = new Map<string, ProbedChapter[]>();
  if (cuePaths.length === 0 || trackTargets.length === 0) {
    return result;
  }

  const tracksByDir = new Map<string, CueTrackTarget[]>();
  for (const target of trackTargets) {
    const dirKey = toDirKey(target.absPath);
    const list = tracksByDir.get(dirKey) ?? [];
    list.push(target);
    tracksByDir.set(dirKey, list);
  }

  for (const cuePath of cuePaths) {
    const dirKey = toDirKey(cuePath);
    const dirTracks = tracksByDir.get(dirKey);
    if (!dirTracks || dirTracks.length === 0) continue;

    let rawText: string;
    try {
      const bytes = await readFile(cuePath);
      rawText = decodeCueFileBytes(bytes).text;
    } catch {
      continue;
    }

    const parsedFiles = parseCueSheet(rawText);
    if (parsedFiles.length === 0) continue;

    for (const pf of parsedFiles) {
      const matchedTrack = findMatchingTrackForCueFile(pf, parsedFiles.length, cuePath, dirTracks);
      if (!matchedTrack || result.has(matchedTrack.id)) continue;

      const built = buildCueChaptersForTrack(pf.tracks, matchedTrack.durationSec);
      if (built.length > 0) {
        result.set(matchedTrack.id, built);
      }
    }
  }

  return result;
}

/**
 * Checks whether a `.cue` file references any of the provided lowercase filenames
 * (or stems for single-FILE `.cue` sheets).
 */
export function cueReferencesAnyFilename(
  cueAbsPath: string,
  filenamesLower: ReadonlySet<string>
): boolean {
  if (filenamesLower.size === 0) return false;
  let rawText: string;
  try {
    rawText = decodeCueFileBytes(readFileSync(cueAbsPath)).text;
  } catch {
    return false;
  }

  const parsedFiles = parseCueSheet(rawText);
  if (parsedFiles.length === 0) return false;

  const stemsLower = new Set<string>();
  for (const name of filenamesLower) {
    stemsLower.add(basename(name, extname(name)));
  }

  for (const pf of parsedFiles) {
    const refBase = normalizeCueRefBasename(pf.filename).toLowerCase();
    if (filenamesLower.has(refBase)) {
      return true;
    }
    if (parsedFiles.length === 1) {
      const refStem = basename(refBase, extname(refBase));
      if (stemsLower.has(refStem)) {
        return true;
      }
    }
  }

  return false;
}

function splitPreservingDirPrefix(rawPath: string): { prefix: string; base: string } {
  const lastForward = rawPath.lastIndexOf('/');
  const lastBack = rawPath.lastIndexOf('\\');
  const idx = Math.max(lastForward, lastBack);
  if (idx < 0) {
    return { prefix: '', base: rawPath };
  }
  return {
    prefix: rawPath.slice(0, idx + 1),
    base: rawPath.slice(idx + 1),
  };
}

/**
 * Rewrites `FILE` entries in a `.cue` file when audio files are renamed,
 * preserving quotes, directory prefixes, format tokens, BOM, and line endings.
 */
export function rewriteCueFileReferences(
  cueAbsPath: string,
  filenameRenames: ReadonlyMap<string, string>
): boolean {
  if (filenameRenames.size === 0) return false;

  let rawText: string;
  let hasBom = false;
  try {
    const decoded = decodeCueFileBytes(readFileSync(cueAbsPath));
    rawText = decoded.text;
    hasBom = decoded.hasUtf8Bom;
  } catch {
    return false;
  }

  const body = rawText;
  const lineEnding = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(/\r?\n/);

  let changed = false;
  const nextLines = lines.map((line) => {
    const quotedMatch = line.match(FILE_QUOTED_RE);
    if (quotedMatch) {
      const lead = quotedMatch[1] ?? 'FILE ';
      const rawRef = (quotedMatch[2] ?? '').replace(/\\"/g, '"').trim();
      const tail = quotedMatch[3] ?? '';
      const { prefix, base } = splitPreservingDirPrefix(rawRef);
      const nextBase = filenameRenames.get(base.toLowerCase());
      if (nextBase && nextBase !== base) {
        changed = true;
        const nextRef = escapeCueRefPreservingPathSlashes(`${prefix}${nextBase}`);
        return `${lead}"${nextRef}"${tail}`;
      }
      return line;
    }

    const unquotedMatch = line.match(FILE_UNQUOTED_RE);
    if (unquotedMatch) {
      const lead = unquotedMatch[1] ?? 'FILE ';
      const rawRef = unquotedMatch[2] ?? '';
      const tail = unquotedMatch[3] ?? '';
      const { prefix, base } = splitPreservingDirPrefix(rawRef);
      const nextBase = filenameRenames.get(base.toLowerCase());
      if (nextBase && nextBase !== base) {
        changed = true;
        const nextRef = `${prefix}${nextBase}`;
        const formattedRef = /\s/.test(nextRef)
          ? `"${escapeCueRefPreservingPathSlashes(nextRef)}"`
          : nextRef;
        return `${lead}${formattedRef}${tail}`;
      }
      return line;
    }

    return line;
  });

  if (!changed) return false;

  const output = (hasBom ? '\uFEFF' : '') + nextLines.join(lineEnding);
  const tmpPath = join(
    dirname(cueAbsPath),
    `${CUE_TMP_PREFIX}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${basename(cueAbsPath)}`
  );
  try {
    const fd = openSync(tmpPath, 'w');
    try {
      writeFileSync(fd, output, 'utf8');
      try {
        fsyncSync(fd);
      } catch {
        // ignore fsync unsupported on virtual mounts
      }
    } finally {
      closeSync(fd);
    }
    renameSync(tmpPath, cueAbsPath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  return true;
}
