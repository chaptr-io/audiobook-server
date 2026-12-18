import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hasAnyPathInsideRoot,
  isEmptyDir,
  isInsideRoot,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
  sortResolvedPaths,
} from './path-safety';

describe('path-safety', () => {
  test('normalizeRelPosix normalizes backslashes and trims outer slashes', () => {
    expect(normalizeRelPosix('/Author\\Book/')).toBe('Author/Book');
    expect(normalizeRelPosix('///a\\b\\c///')).toBe('a/b/c');
    expect(normalizeRelPosix('')).toBe('');
  });

  test('isInsideRoot and isStrictlyInsideRoot enforce directory boundaries', () => {
    const root = '/tmp/audiobooks';
    expect(isInsideRoot(root, '/tmp/audiobooks')).toBe(true);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks')).toBe(false);
    expect(isInsideRoot(root, '/tmp/audiobooks/Author/Book')).toBe(true);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks/Author/Book')).toBe(true);
    expect(isInsideRoot(root, '/tmp/audiobooks-other/Book')).toBe(false);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks/../etc/passwd')).toBe(false);
  });

  test('pathsOverlapCaseInsensitive detects identical and ancestor/descendant paths', () => {
    expect(pathsOverlapCaseInsensitive('Author/Book', 'author/book')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book', 'author/book/Disc 1')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book/Disc 1', 'author/book')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book', 'Author/Book 2')).toBe(false);
    expect(pathsOverlapCaseInsensitive('', 'Author/Book')).toBe(false);
  });

  test('isStrictlyDescendantCaseInsensitive checks strict containment', () => {
    expect(isStrictlyDescendantCaseInsensitive('Author/Book/Part 1', 'author/book')).toBe(true);
    expect(isStrictlyDescendantCaseInsensitive('Author/Book', 'author/book')).toBe(false);
    expect(isStrictlyDescendantCaseInsensitive('Author/Book2', 'author/book')).toBe(false);
    expect(isStrictlyDescendantCaseInsensitive('', 'author')).toBe(false);
  });

  test('isEmptyDir distinguishes empty, non-empty, file, and missing paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'path-safety-test-'));
    try {
      const emptySub = join(dir, 'empty');
      const fullSub = join(dir, 'full');
      const filePath = join(dir, 'file.txt');
      mkdirSync(emptySub);
      mkdirSync(fullSub);
      writeFileSync(join(fullSub, 'a.txt'), 'hi');
      writeFileSync(filePath, 'hi');

      expect(isEmptyDir(emptySub)).toBe(true);
      expect(isEmptyDir(fullSub)).toBe(false);
      expect(isEmptyDir(filePath)).toBe(false);
      expect(isEmptyDir(join(dir, 'does-not-exist'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('sortResolvedPaths and hasAnyPathInsideRoot detect exact and nested matches without sibling false positives', () => {
    const sorted = sortResolvedPaths([
      '/lib/Author/Book 2/part.m4b',
      '/lib/Author/Book/Sub/Nested',
      '/lib/Other/Title',
    ]);

    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Other/Title')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book 2')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Boo')).toBe(false);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book 3')).toBe(false);
    expect(hasAnyPathInsideRoot([], '/lib/Author/Book')).toBe(false);
  });
});
