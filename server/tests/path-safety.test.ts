import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isInsideRoot,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolveCoverPath,
  resolvePathInsideRoot,
} from '../src/lib/path-safety';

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

  it('checks lexical root containment including root / edge case', () => {
    expect(isInsideRoot('/media/books', '/media/books')).toBe(true);
    expect(isInsideRoot('/media/books', '/media/books/author/book.m4b')).toBe(true);
    expect(isInsideRoot('/media/books', '/media/books-other/book.m4b')).toBe(false);
    expect(isStrictlyInsideRoot('/media/books', '/media/books')).toBe(false);
    expect(isStrictlyInsideRoot('/media/books', '/media/books/book.m4b')).toBe(true);
    expect(isInsideRoot('/', '/etc')).toBe(true);
    expect(isStrictlyInsideRoot('/', '/etc')).toBe(true);
    expect(isStrictlyInsideRoot('/', '/')).toBe(false);
  });

  it('resolvePathInsideRoot rejects traversal outside root', () => {
    expect(resolvePathInsideRoot('/media/books', 'author/book.m4b')).toBe(
      '/media/books/author/book.m4b'
    );
    expect(resolvePathInsideRoot('/media/books', '../secret.txt')).toBeNull();
    expect(resolvePathInsideRoot('/media/books', '.', { strict: true })).toBeNull();
    expect(resolvePathInsideRoot('/media/books', '.')).toBe('/media/books');
  });

  it('isRealPathInsideAnyRoot blocks symlinks pointing outside allowed roots', () => {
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

  it('fails closed on symlink loops (ELOOP) and rejects NUL bytes', () => {
    const allowedRoot = makeTempDir('abs-loop-');
    const loopA = join(allowedRoot, 'loop-a');
    const loopB = join(allowedRoot, 'loop-b');
    symlinkSync(loopB, loopA);
    symlinkSync(loopA, loopB);

    expect(isRealPathInsideAnyRoot([allowedRoot], loopA)).toBe(false);
    expect(isInsideRoot('/media/books', '/media/books/a\0b.m4b')).toBe(false);
    expect(isStrictlyInsideRoot('/media/books', '/media/books/a\0b.m4b')).toBe(false);
    expect(resolvePathInsideRoot('/media/books', 'a\0b.m4b')).toBeNull();
    expect(isRealPathInsideAnyRoot([allowedRoot], `${allowedRoot}/a\0b`)).toBe(false);
  });

  it('resolveCoverPath confines covers to coversDir and rejects traversal or NUL bytes', () => {
    const coversDir = '/data/covers';
    expect(resolveCoverPath(coversDir, 'abc123.jpg')).toBe('/data/covers/abc123.jpg');
    expect(resolveCoverPath(coversDir, null)).toBeNull();
    expect(resolveCoverPath(coversDir, '')).toBeNull();
    expect(resolveCoverPath(coversDir, '../secrets.db')).toBeNull();
    expect(resolveCoverPath(coversDir, '/etc/passwd')).toBeNull();
    expect(resolveCoverPath(coversDir, 'nested/cover.jpg')).toBe('/data/covers/nested/cover.jpg');
    expect(resolveCoverPath(coversDir, 'bad\0.jpg')).toBeNull();
  });
});
