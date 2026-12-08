import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isInsideRoot,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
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
  });
});
