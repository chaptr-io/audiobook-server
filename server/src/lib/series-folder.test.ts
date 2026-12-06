import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findExistingSidecarCoverPath } from './image-info';
import { isStandaloneFileBook } from './series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
} from './sidecar';

describe('isStandaloneFileBook', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('returns false for regular folder paths without audio extension', () => {
    expect(isStandaloneFileBook('Author/Series/Book 01')).toBe(false);
  });

  test('returns true for a true standalone single-file book', () => {
    const root = mkdtempSync(join(tmpdir(), 'ab-standalone-'));
    tempDirs.push(root);
    const rel = 'Author/Book 01.m4b';
    const abs = join(root, rel);
    mkdirSync(join(root, 'Author'), { recursive: true });
    writeFileSync(abs, 'audio-bytes');

    expect(
      isStandaloneFileBook(rel, {
        trackRelativePaths: [rel],
        absBookPath: abs,
      })
    ).toBe(true);
  });

  test('returns true for a standalone single-file book via trackRelativePaths without disk statSync', () => {
    const rel = 'Author/Book 01.m4b';
    expect(
      isStandaloneFileBook(rel, {
        trackRelativePaths: [rel],
      })
    ).toBe(true);
  });

  test('returns false for a directory whose name ends in .M4B (via trackRelativePaths)', () => {
    const rel = "Starship Bandits/Jonathan Yanez - Eon's Edge.M4B";
    const trackRel = `${rel}/Eon's Edge.m4b`;

    expect(
      isStandaloneFileBook(rel, {
        trackRelativePaths: [trackRel],
      })
    ).toBe(false);
  });

  test('returns false for a directory whose name ends in .M4B (via disk statSync)', () => {
    const root = mkdtempSync(join(tmpdir(), 'ab-m4b-dir-'));
    tempDirs.push(root);
    const rel = "Starship Bandits/Jonathan Yanez - Eon's Edge.M4B";
    const abs = join(root, rel);
    mkdirSync(abs, { recursive: true });
    writeFileSync(join(abs, "Eon's Edge.m4b"), 'audio-bytes');

    expect(isStandaloneFileBook(rel, { absBookPath: abs })).toBe(false);
  });

  test('sidecar and cover helpers treat .M4B directories as folder books', () => {
    const root = mkdtempSync(join(tmpdir(), 'ab-sidecar-m4b-dir-'));
    tempDirs.push(root);
    const rel = 'Author/Book 07.M4B';
    const absDir = join(root, rel);
    mkdirSync(absDir, { recursive: true });
    writeFileSync(join(absDir, 'cover.jpg'), 'img');

    expect(resolveSidecarMetadataPath(root, rel)).toBe(join(absDir, 'metadata.json'));
    expect(resolveSidecarCoverPath(root, rel, '.jpg')).toBe(join(absDir, 'cover.jpg'));
    expect(resolveSidecarCuePath(root, rel)).toBeNull();
    expect(findExistingSidecarCoverPath(root, rel)).toBe(join(absDir, 'cover.jpg'));
  });
});
