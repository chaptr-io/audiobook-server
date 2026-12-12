import type {
  LibraryDirectoryEntry,
  LibraryFile,
  LibraryParentDirectory,
  Track,
} from '../types/api';

export type LibraryFilesTreeRowKind =
  | 'ancestor-dir'
  | 'book-dir'
  | 'sibling-dir'
  | 'empty-dir'
  | 'parent-file'
  | 'book-file';

export interface LibraryFilesTreeRow {
  kind: LibraryFilesTreeRowKind;
  key: string;
  depth: number;
  name: string;
  relativePath: string;
  fullPath: string;
  sizeBytes: number | null;
  fileType: string;
  isCollapsed?: boolean;
  isLoading?: boolean;
  bookFile?: LibraryFile;
}

export interface BuildLibraryFilesTreeParams {
  libraryParentDirectories: LibraryParentDirectory[];
  libraryFiles: LibraryFile[];
  bookRelativePath: string;
  bookFullPath: string;
  pathKind: 'folder' | 'file';
  collapsedDirs: ReadonlySet<string>;
  expandedSiblingDirs?: ReadonlySet<string>;
  loadedDirs?: Readonly<Record<string, LibraryDirectoryEntry[]>>;
  loadingDirs?: ReadonlySet<string>;
}

/**
 * Builds an ordered flat list of tree rows from the first folder under the
 * library root down to the current book and its files, including any expanded
 * sibling folders.
 */
export function buildLibraryFilesTreeRows(
  params: BuildLibraryFilesTreeParams
): LibraryFilesTreeRow[] {
  const {
    libraryParentDirectories,
    libraryFiles,
    bookRelativePath,
    bookFullPath,
    pathKind,
    collapsedDirs,
    expandedSiblingDirs,
    loadedDirs,
    loadingDirs,
  } = params;

  if (libraryParentDirectories.length === 0) {
    return libraryFiles.map((file) => ({
      kind: 'book-file',
      key: `book-file:${file.relativePath}`,
      depth: 0,
      name: file.filename,
      relativePath: file.relativePath,
      fullPath: file.fullPath ?? '',
      sizeBytes: file.sizeBytes,
      fileType: file.fileType,
      bookFile: file,
    }));
  }

  const normalizedBookRel = bookRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const bookFolderName = normalizedBookRel.split('/').filter(Boolean).pop() ?? normalizedBookRel;
  const rows: LibraryFilesTreeRow[] = [];

  const emitBookFiles = (depth: number) => {
    for (const file of libraryFiles) {
      rows.push({
        kind: 'book-file',
        key: `book-file:${file.relativePath}`,
        depth,
        name: file.filename,
        relativePath: file.relativePath,
        fullPath: file.fullPath ?? '',
        sizeBytes: file.sizeBytes,
        fileType: file.fileType,
        bookFile: file,
      });
    }
  };

  const emitBookFolder = (depth: number, relPath: string, fullPath: string, name: string) => {
    const isCollapsed = collapsedDirs.has(relPath);
    rows.push({
      kind: 'book-dir',
      key: `book-dir:${relPath}`,
      depth,
      name,
      relativePath: relPath,
      fullPath,
      sizeBytes: null,
      fileType: 'folder',
      isCollapsed,
    });
    if (!isCollapsed) {
      emitBookFiles(depth + 1);
    }
  };

  const emitSiblingDir = (entry: LibraryDirectoryEntry, depth: number) => {
    const isExpanded = expandedSiblingDirs?.has(entry.relativePath) ?? false;
    const isLoading = loadingDirs?.has(entry.relativePath) ?? false;
    rows.push({
      kind: 'sibling-dir',
      key: `sibling-dir:${entry.relativePath}`,
      depth,
      name: entry.name,
      relativePath: entry.relativePath,
      fullPath: entry.fullPath,
      sizeBytes: null,
      fileType: 'folder',
      isCollapsed: !isExpanded,
      isLoading,
    });

    if (!isExpanded) {
      return;
    }

    const children = loadedDirs?.[entry.relativePath];
    if (children === undefined) {
      return;
    }

    if (children.length === 0) {
      rows.push({
        kind: 'empty-dir',
        key: `empty-dir:${entry.relativePath}`,
        depth: depth + 1,
        name: '(empty folder)',
        relativePath: entry.relativePath,
        fullPath: entry.fullPath,
        sizeBytes: null,
        fileType: '',
      });
      return;
    }

    for (const child of children) {
      if (child.kind === 'directory') {
        emitSiblingDir(child, depth + 1);
      } else {
        rows.push({
          kind: 'parent-file',
          key: `parent-file:${child.relativePath}`,
          depth: depth + 1,
          name: child.name,
          relativePath: child.relativePath,
          fullPath: child.fullPath,
          sizeBytes: child.sizeBytes,
          fileType: child.fileType ?? 'unknown',
        });
      }
    }
  };

  const visitAncestor = (index: number, depth: number) => {
    const dir = libraryParentDirectories[index];
    if (!dir) return;

    const isCollapsed = collapsedDirs.has(dir.relativePath);
    rows.push({
      kind: 'ancestor-dir',
      key: `ancestor-dir:${dir.relativePath}`,
      depth,
      name: dir.name,
      relativePath: dir.relativePath,
      fullPath: dir.fullPath,
      sizeBytes: null,
      fileType: 'folder',
      isCollapsed,
    });

    if (isCollapsed) {
      return;
    }

    const isImmediateParent = index === libraryParentDirectories.length - 1;
    if (!isImmediateParent) {
      const nextAncestor = libraryParentDirectories[index + 1]!;
      let emittedNext = false;

      for (const entry of dir.entries) {
        if (entry.kind === 'directory' && entry.relativePath === nextAncestor.relativePath) {
          visitAncestor(index + 1, depth + 1);
          emittedNext = true;
        } else if (entry.kind === 'directory') {
          emitSiblingDir(entry, depth + 1);
        } else {
          rows.push({
            kind: 'parent-file',
            key: `parent-file:${entry.relativePath}`,
            depth: depth + 1,
            name: entry.name,
            relativePath: entry.relativePath,
            fullPath: entry.fullPath,
            sizeBytes: entry.sizeBytes,
            fileType: entry.fileType ?? 'unknown',
          });
        }
      }

      if (!emittedNext) {
        visitAncestor(index + 1, depth + 1);
      }
      return;
    }

    // Immediate parent directory of the book
    if (pathKind === 'folder') {
      let emittedBookFolder = false;
      for (const entry of dir.entries) {
        if (entry.kind === 'directory' && entry.relativePath === normalizedBookRel) {
          emitBookFolder(depth + 1, entry.relativePath, entry.fullPath, entry.name);
          emittedBookFolder = true;
        } else if (entry.kind === 'directory') {
          emitSiblingDir(entry, depth + 1);
        } else {
          rows.push({
            kind: 'parent-file',
            key: `parent-file:${entry.relativePath}`,
            depth: depth + 1,
            name: entry.name,
            relativePath: entry.relativePath,
            fullPath: entry.fullPath,
            sizeBytes: entry.sizeBytes,
            fileType: entry.fileType ?? 'unknown',
          });
        }
      }

      if (!emittedBookFolder && libraryFiles.length > 0) {
        emitBookFolder(depth + 1, normalizedBookRel, bookFullPath, bookFolderName);
      }
      return;
    }

    // Standalone file book inside a nested parent directory:
    // merge book-owned files/sidecars inline without duplicating them as read-only parent-file rows.
    const ownedMap = new Map<string, LibraryFile>();
    for (const file of libraryFiles) {
      ownedMap.set(file.relativePath, file);
    }
    const emittedOwned = new Set<string>();

    for (const entry of dir.entries) {
      if (entry.kind === 'directory') {
        emitSiblingDir(entry, depth + 1);
      } else {
        const owned = ownedMap.get(entry.relativePath);
        if (owned) {
          emittedOwned.add(owned.relativePath);
          rows.push({
            kind: 'book-file',
            key: `book-file:${owned.relativePath}`,
            depth: depth + 1,
            name: owned.filename,
            relativePath: owned.relativePath,
            fullPath: owned.fullPath ?? '',
            sizeBytes: owned.sizeBytes,
            fileType: owned.fileType,
            bookFile: owned,
          });
        } else {
          rows.push({
            kind: 'parent-file',
            key: `parent-file:${entry.relativePath}`,
            depth: depth + 1,
            name: entry.name,
            relativePath: entry.relativePath,
            fullPath: entry.fullPath,
            sizeBytes: entry.sizeBytes,
            fileType: entry.fileType ?? 'unknown',
          });
        }
      }
    }

    for (const file of libraryFiles) {
      if (!emittedOwned.has(file.relativePath)) {
        rows.push({
          kind: 'book-file',
          key: `book-file:${file.relativePath}`,
          depth: depth + 1,
          name: file.filename,
          relativePath: file.relativePath,
          fullPath: file.fullPath ?? '',
          sizeBytes: file.sizeBytes,
          fileType: file.fileType,
          bookFile: file,
        });
      }
    }
  };

  visitAncestor(0, 0);
  return rows;
}

export type AudioTracksTreeRowKind = 'dir' | 'book-dir' | 'track';

export interface AudioTracksTreeRow {
  kind: AudioTracksTreeRowKind;
  key: string;
  depth: number;
  name: string;
  relativePath: string;
  isCollapsed?: boolean;
  track?: Track;
  trackIndex?: number;
}

export interface BuildAudioTracksTreeParams {
  tracks: Track[];
  bookRelativePath: string;
  collapsedDirs: ReadonlySet<string>;
}

interface TrackDirNode {
  name: string;
  relativePath: string;
  childDirs: Map<string, TrackDirNode>;
  tracks: Array<{ track: Track; trackIndex: number }>;
}

/**
 * Builds an ordered flat list of tree rows for a book's audio tracks,
 * grouping tracks under their folder hierarchy from the first folder under
 * the library root down to any nested disc/subfolders.
 */
export function buildAudioTracksTreeRows(params: BuildAudioTracksTreeParams): AudioTracksTreeRow[] {
  const { tracks, bookRelativePath, collapsedDirs } = params;
  if (tracks.length === 0) return [];

  const normalizedBookRel = bookRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const root: TrackDirNode = {
    name: '',
    relativePath: '',
    childDirs: new Map(),
    tracks: [],
  };

  for (let idx = 0; idx < tracks.length; idx++) {
    const track = tracks[idx]!;
    const segments = track.relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    const dirSegments = segments.slice(0, -1);

    let cursor = root;
    for (let i = 0; i < dirSegments.length; i++) {
      const seg = dirSegments[i]!;
      const relPath = dirSegments.slice(0, i + 1).join('/');
      let child = cursor.childDirs.get(seg);
      if (!child) {
        child = {
          name: seg,
          relativePath: relPath,
          childDirs: new Map(),
          tracks: [],
        };
        cursor.childDirs.set(seg, child);
      }
      cursor = child;
    }

    cursor.tracks.push({ track, trackIndex: idx });
  }

  const rows: AudioTracksTreeRow[] = [];

  const emitDir = (node: TrackDirNode, depth: number) => {
    const isCollapsed = collapsedDirs.has(node.relativePath);
    const isBookDir = node.relativePath === normalizedBookRel;
    rows.push({
      kind: isBookDir ? 'book-dir' : 'dir',
      key: `track-dir:${node.relativePath}`,
      depth,
      name: node.name,
      relativePath: node.relativePath,
      isCollapsed,
    });

    if (isCollapsed) return;

    for (const childDir of node.childDirs.values()) {
      emitDir(childDir, depth + 1);
    }

    for (const item of node.tracks) {
      rows.push({
        kind: 'track',
        key: `track:${item.track.id}`,
        depth: depth + 1,
        name: item.track.filename,
        relativePath: item.track.relativePath,
        track: item.track,
        trackIndex: item.trackIndex,
      });
    }
  };

  for (const childDir of root.childDirs.values()) {
    emitDir(childDir, 0);
  }

  for (const item of root.tracks) {
    rows.push({
      kind: 'track',
      key: `track:${item.track.id}`,
      depth: 0,
      name: item.track.filename,
      relativePath: item.track.relativePath,
      track: item.track,
      trackIndex: item.trackIndex,
    });
  }

  return rows;
}
