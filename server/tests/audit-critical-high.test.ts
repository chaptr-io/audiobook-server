import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptAccountJar, encryptAccountJar } from '../src/lib/account-jar';
import { isRealPathInsideAnyRoot } from '../src/lib/path-safety';
import { validateBackupArchiveEntries } from '../src/services/backup/archive-inspect';

describe('Audit Critical & High regression tests (server)', () => {
  it('H3: isRealPathInsideAnyRoot rejects dangling symlinks pointing outside root', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-dangling-symlink-'));
    try {
      const root = join(dir, 'root');
      const outside = join(dir, 'outside-nonexistent');
      const linkPath = join(root, 'escape-link');
      mkdirSync(root, { recursive: true });
      symlinkSync(outside, linkPath);

      expect(isRealPathInsideAnyRoot([root], linkPath)).toBe(false);
      expect(isRealPathInsideAnyRoot([root], join(linkPath, 'child.txt'))).toBe(false);
      expect(isRealPathInsideAnyRoot([root], join(root, 'safe-new-file.txt'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('H5/H23: validateBackupArchiveEntries allows covers/authors/* and blocks symlinks & deep nesting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-backup-inspect-'));
    try {
      // Valid archive with covers/authors/*
      const validSrc = join(dir, 'valid');
      mkdirSync(join(validSrc, 'covers', 'authors'), { recursive: true });
      writeFileSync(join(validSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      writeFileSync(join(validSrc, 'covers', 'book-1.jpg'), 'jpg-stub');
      writeFileSync(join(validSrc, 'covers', 'authors', 'author-1.jpg'), 'author-stub');
      const validTar = join(dir, 'valid.tar.gz');
      const p1 = Bun.spawnSync(['tar', '-czf', validTar, '-C', validSrc, '.']);
      expect(p1.exitCode).toBe(0);
      await expect(validateBackupArchiveEntries(validTar)).resolves.toBeUndefined();

      // Nested covers/authors/sub/evil.jpg must be rejected
      const nestedSrc = join(dir, 'nested');
      mkdirSync(join(nestedSrc, 'covers', 'authors', 'sub'), { recursive: true });
      writeFileSync(join(nestedSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      writeFileSync(join(nestedSrc, 'covers', 'authors', 'sub', 'evil.jpg'), 'evil');
      const nestedTar = join(dir, 'nested.tar.gz');
      Bun.spawnSync(['tar', '-czf', nestedTar, '-C', nestedSrc, '.']);
      await expect(validateBackupArchiveEntries(nestedTar)).rejects.toThrow(/nested/i);

      // Symlink inside archive must be rejected
      const symlinkSrc = join(dir, 'symlink');
      mkdirSync(join(symlinkSrc, 'covers'), { recursive: true });
      writeFileSync(join(symlinkSrc, 'audiobooks.sqlite'), 'sqlite-stub');
      symlinkSync('/etc/passwd', join(symlinkSrc, 'covers', 'evil-link.jpg'));
      const symlinkTar = join(dir, 'symlink.tar.gz');
      Bun.spawnSync(['tar', '-czf', symlinkTar, '-C', symlinkSrc, '.']);
      await expect(validateBackupArchiveEntries(symlinkTar)).rejects.toThrow(/unsupported/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('H23: account-jar encrypts/decrypts round-trip and rejects tampered ciphertext or wrong secret', () => {
    const secret = 'test-secret-0123456789abcdef0123456789abcdef';
    const jar = {
      'user-1': { sessionId: 'sess-1', refreshToken: 'tok-1' },
      'user-2': { sessionId: 'sess-2', refreshToken: 'tok-2' },
    };
    const encoded = encryptAccountJar(jar, secret);
    expect(decryptAccountJar(encoded, secret)).toEqual(jar);
    expect(decryptAccountJar(encoded, 'wrong-secret')).toEqual({});
    const tampered = `${encoded.slice(0, -4)}AAAA`;
    expect(decryptAccountJar(tampered, secret)).toEqual({});
  });
});
