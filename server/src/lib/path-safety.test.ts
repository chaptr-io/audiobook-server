import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getPathOverlapRelation,
  hasAnyPathInsideRoot,
  isEmptyDir,
  isInsideAnyRoot,
  isInsideRoot,
  isRealPathInsideAnyRoot,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathIsSameOrInsideCaseInsensitive,
  pathsOverlapCaseInsensitive,
  resolveCanonicalPath,
  resolveCoverPath,
  resolvePathInsideRoot,
  sortResolvedPaths,
  toPosix,
  toPosixRelative,
} from './path-safety';

describe('path-safety', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('normalizeRelPosix normalizes backslashes and trims outer slashes', () => {
    expect(normalizeRelPosix('/Author\\Book/')).toBe('Author/Book');
    expect(normalizeRelPosix('///a\\b\\c///')).toBe('a/b/c');
    expect(normalizeRelPosix('')).toBe('');
  });

  test('isInsideRoot and isStrictlyInsideRoot enforce directory boundaries including root / edge case', () => {
    const root = '/tmp/audiobooks';
    expect(isInsideRoot(root, '/tmp/audiobooks')).toBe(true);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks')).toBe(false);
    expect(isInsideRoot(root, '/tmp/audiobooks/Author/Book')).toBe(true);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks/Author/Book')).toBe(true);
    expect(isInsideRoot(root, '/tmp/audiobooks-other/Book')).toBe(false);
    expect(isStrictlyInsideRoot(root, '/tmp/audiobooks/../etc/passwd')).toBe(false);
    expect(isInsideRoot('/', '/etc')).toBe(true);
    expect(isStrictlyInsideRoot('/', '/etc')).toBe(true);
    expect(isStrictlyInsideRoot('/', '/')).toBe(false);
  });

  test('resolvePathInsideRoot rejects traversal outside root', () => {
    expect(resolvePathInsideRoot('/media/books', 'author/book.m4b')).toBe(
      '/media/books/author/book.m4b'
    );
    expect(resolvePathInsideRoot('/media/books', '../secret.txt')).toBeNull();
    expect(resolvePathInsideRoot('/media/books', '.', { strict: true })).toBeNull();
    expect(resolvePathInsideRoot('/media/books', '.')).toBe('/media/books');
  });

  test('isRealPathInsideAnyRoot blocks symlinks pointing outside allowed roots', () => {
    const allowedRoot = makeTempDir('abs-allowed-');
    const outsideDir = makeTempDir('abs-outside-');
    const insideSubdir = join(allowedRoot, 'sub');
    mkdirSync(insideSubdir);
    writeFileSync(join(outsideDir, 'secret.txt'), 'secret');

    const safeSymlink = join(allowedRoot, 'link-inside');
    symlinkSync(insideSubdir, safeSymlink);

    const escapeSymlink = join(allowedRoot, 'link-outside');
    symlinkSync(outsideDir, escapeSymlink);

    expect(isRealPathInsideAnyRoot([allowedRoot], insideSubdir)).toBe(true);
    expect(isRealPathInsideAnyRoot([allowedRoot], safeSymlink)).toBe(true);
    expect(isRealPathInsideAnyRoot([allowedRoot], escapeSymlink)).toBe(false);
    expect(isRealPathInsideAnyRoot([allowedRoot], join(escapeSymlink, 'secret.txt'))).toBe(false);
    expect(isRealPathInsideAnyRoot([allowedRoot], outsideDir)).toBe(false);

    // Non-existent descendant under an escaping symlink must still be rejected
    expect(
      isRealPathInsideAnyRoot([allowedRoot], join(escapeSymlink, 'missing', 'new-file.m4b'))
    ).toBe(false);
    // Non-existent descendant under an inside symlink is allowed
    expect(
      isRealPathInsideAnyRoot([allowedRoot], join(safeSymlink, 'missing', 'new-file.m4b'))
    ).toBe(true);
  });

  test('isRealPathInsideAnyRoot rejects dangling symlinks pointing outside root', () => {
    const dir = makeTempDir('ab-dangling-symlink-');
    const root = join(dir, 'root');
    const outside = join(dir, 'outside-nonexistent');
    const linkPath = join(root, 'escape-link');
    mkdirSync(root, { recursive: true });
    symlinkSync(outside, linkPath);

    expect(isRealPathInsideAnyRoot([root], linkPath)).toBe(false);
    expect(isRealPathInsideAnyRoot([root], join(linkPath, 'child.txt'))).toBe(false);
    expect(isRealPathInsideAnyRoot([root], join(root, 'safe-new-file.txt'))).toBe(true);
  });

  test('fails closed on symlink loops (ELOOP) and rejects NUL bytes', () => {
    const allowedRoot = makeTempDir('abs-loop-');
    const loopA = join(allowedRoot, 'loop-a');
    const loopB = join(allowedRoot, 'loop-b');
    symlinkSync(loopB, loopA);
    symlinkSync(loopA, loopB);

    expect(isRealPathInsideAnyRoot([allowedRoot], loopA)).toBe(false);
    expect(isInsideRoot('/media/books', '/media/books/a\0b.m4b')).toBe(false);
    expect(isInsideRoot('/media/books\0', '/media/books/a.m4b')).toBe(false);
    expect(isStrictlyInsideRoot('/media/books', '/media/books/a\0b.m4b')).toBe(false);
    expect(isStrictlyInsideRoot('/media/books\0', '/media/books/a.m4b')).toBe(false);
    expect(resolvePathInsideRoot('/media/books', 'a\0b.m4b')).toBeNull();
    expect(resolvePathInsideRoot('/media/books\0', 'a.m4b')).toBeNull();
    expect(isInsideAnyRoot(['/media/books'], '/media/books/a\0b.m4b')).toBe(false);
    expect(isInsideAnyRoot(['/media/books'], '/media/books/a.m4b')).toBe(true);
    expect(isRealPathInsideAnyRoot([allowedRoot], `${allowedRoot}/a\0b`)).toBe(false);
    expect(isRealPathInsideAnyRoot([`${allowedRoot}\0`], allowedRoot)).toBe(false);
  });

  test('resolveCoverPath confines covers to coversDir and rejects traversal or NUL bytes', () => {
    const coversDir = '/data/covers';
    expect(resolveCoverPath(coversDir, 'abc123.jpg')).toBe('/data/covers/abc123.jpg');
    expect(resolveCoverPath(coversDir, null)).toBeNull();
    expect(resolveCoverPath(coversDir, '')).toBeNull();
    expect(resolveCoverPath(coversDir, '.')).toBeNull();
    expect(resolveCoverPath(coversDir, '../secrets.db')).toBeNull();
    expect(resolveCoverPath(coversDir, '/etc/passwd')).toBeNull();
    expect(resolveCoverPath(coversDir, 'nested/cover.jpg')).toBe('/data/covers/nested/cover.jpg');
    expect(resolveCoverPath(coversDir, 'bad\0.jpg')).toBeNull();
  });

  test('pathsOverlapCaseInsensitive detects identical and ancestor/descendant paths', () => {
    expect(pathsOverlapCaseInsensitive('Author/Book', 'author/book')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book', 'author/book/Disc 1')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book/Disc 1', 'author/book')).toBe(true);
    expect(pathsOverlapCaseInsensitive('Author/Book', 'Author/Book 2')).toBe(false);
    expect(pathsOverlapCaseInsensitive('', 'Author/Book')).toBe(false);
    expect(pathsOverlapCaseInsensitive('Author/Book', '')).toBe(false);
  });

  test('isStrictlyDescendantCaseInsensitive checks strict containment', () => {
    expect(isStrictlyDescendantCaseInsensitive('Author/Book/Part 1', 'author/book')).toBe(true);
    expect(isStrictlyDescendantCaseInsensitive('Author/Book', 'author/book')).toBe(false);
    expect(isStrictlyDescendantCaseInsensitive('Author/Book2', 'author/book')).toBe(false);
    expect(isStrictlyDescendantCaseInsensitive('', 'author')).toBe(false);
    expect(isStrictlyDescendantCaseInsensitive('author/book', '')).toBe(false);
  });

  test('getPathOverlapRelation classifies same, ancestor, and descendant including root empty path', () => {
    expect(getPathOverlapRelation('Author/Book', 'author/book')).toBe('same');
    expect(getPathOverlapRelation('', '')).toBe('same');
    expect(getPathOverlapRelation('Author/Book', '')).toBe('ancestor');
    expect(getPathOverlapRelation('', 'Author/Book')).toBe('descendant');
    expect(getPathOverlapRelation('Author/Book/Part 1', 'author/book')).toBe('ancestor');
    expect(getPathOverlapRelation('Author/Book', 'author/book/Part 1')).toBe('descendant');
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
      '/lib/Other/Title',
      '/lib/Author/Book 2/part.m4b',
      '/lib/Author/Book/Sub/Nested',
      '/lib/Author/Book/Sub/Nested',
      '/lib/bad\0/ignored',
    ]);
    expect(sorted).toEqual([
      '/lib/Author/Book 2/part.m4b',
      '/lib/Author/Book/Sub/Nested',
      '/lib/Author/Book/Sub/Nested',
      '/lib/Other/Title',
    ]);

    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Other/Title')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book 2')).toBe(true);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Boo')).toBe(false);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book 3')).toBe(false);
    expect(hasAnyPathInsideRoot(sorted, '/zzz/after-all')).toBe(false);
    expect(hasAnyPathInsideRoot(sorted, '/lib/Author/Book\0')).toBe(false);
    expect(hasAnyPathInsideRoot(['/lib/Only/One'], '/lib/Only')).toBe(true);
    expect(hasAnyPathInsideRoot([], '/lib/Author/Book')).toBe(false);
  });

  test('toPosix and toPosixRelative produce POSIX-formatted paths', () => {
    expect(toPosix('a/b/c')).toBe('a/b/c');
    expect(toPosixRelative('/media/books', '/media/books/Author/Book.m4b')).toBe('Author/Book.m4b');
  });

  test('resolveCanonicalPath resolves symlinks and falls back to resolve for missing paths', () => {
    const dir = makeTempDir('abs-canon-');
    const target = join(dir, 'real');
    const link = join(dir, 'link');
    mkdirSync(target);
    symlinkSync(target, link);

    expect(resolveCanonicalPath(link)).toBe(resolveCanonicalPath(target));
    expect(resolveCanonicalPath(join(dir, 'missing', '..', 'other'))).toBe(join(dir, 'other'));
  });

  test('pathIsSameOrInsideCaseInsensitive guards trailing separators and sibling prefixes', () => {
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/Lib/Book', '/tmp/lib')).toBe(true);
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/Lib/Book', '/tmp/lib/')).toBe(true);
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/lib', '/tmp/lib')).toBe(true);
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/lib/', '/tmp/lib')).toBe(true);
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/lib-other/Book', '/tmp/lib')).toBe(false);
    expect(pathIsSameOrInsideCaseInsensitive('/tmp/lib-other/Book', '/tmp/lib/')).toBe(false);
    expect(pathIsSameOrInsideCaseInsensitive('/etc/passwd', '/')).toBe(true);
    expect(pathIsSameOrInsideCaseInsensitive('/', '/')).toBe(true);
  });
});
