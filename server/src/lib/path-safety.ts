import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

export function normalizeRelPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function hasNullByte(value: string): boolean {
  return value.includes('\0');
}

function rootPrefix(root: string): string {
  return root.endsWith(sep) ? root : root + sep;
}

export function isInsideRoot(rootDir: string, targetPath: string): boolean {
  if (hasNullByte(rootDir) || hasNullByte(targetPath)) return false;
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full === root || full.startsWith(rootPrefix(root));
}

export function isStrictlyInsideRoot(rootDir: string, targetPath: string): boolean {
  if (hasNullByte(rootDir) || hasNullByte(targetPath)) return false;
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full !== root && full.startsWith(rootPrefix(root));
}

export function resolvePathInsideRoot(
  rootDir: string,
  relativePath: string,
  options?: { strict?: boolean }
): string | null {
  if (hasNullByte(rootDir) || hasNullByte(relativePath)) return null;
  const root = resolve(rootDir);
  const full = resolve(root, relativePath);
  const allowed = options?.strict ? isStrictlyInsideRoot(root, full) : isInsideRoot(root, full);
  return allowed ? full : null;
}

export function resolveCoverPath(
  coversDir: string,
  coverPath: string | null | undefined
): string | null {
  if (!coverPath) return null;
  return resolvePathInsideRoot(coversDir, coverPath, { strict: true });
}

export function isInsideAnyRoot(roots: Iterable<string>, targetPath: string): boolean {
  if (hasNullByte(targetPath)) return false;
  for (const root of roots) {
    if (isInsideRoot(root, targetPath)) {
      return true;
    }
  }
  return false;
}

/**
 * Verify that `targetPath` is lexically inside one of `roots` AND that its symlink-resolved
 * realpath (or nearest existing ancestor's realpath for non-existent targets) stays inside
 * the realpath of one of `roots`. Fails closed on non-ENOENT filesystem errors.
 */
export function isRealPathInsideAnyRoot(roots: Iterable<string>, targetPath: string): boolean {
  const rootList = Array.from(roots);
  if (hasNullByte(targetPath) || rootList.some(hasNullByte)) {
    return false;
  }
  if (!isInsideAnyRoot(rootList, targetPath)) {
    return false;
  }
  const realRoots = rootList.map((r) => {
    try {
      return realpathSync(r);
    } catch {
      return resolve(r);
    }
  });

  let probe = resolve(targetPath);
  while (true) {
    try {
      const realProbe = realpathSync(probe);
      return isInsideAnyRoot(realRoots, realProbe);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        return false;
      }
      // Reject dangling symlinks inside the root that point to a non-existent path outside the root
      try {
        if (lstatSync(probe).isSymbolicLink()) {
          return false;
        }
      } catch {
        // Path truly does not exist yet; continue checking nearest existing ancestor
      }
      const parent = dirname(probe);
      if (parent === probe) {
        return false;
      }
      probe = parent;
    }
  }
}

export function isEmptyDir(absPath: string): boolean {
  try {
    const st = statSync(absPath);
    if (!st.isDirectory()) return false;
    return readdirSync(absPath).length === 0;
  } catch {
    return false;
  }
}

export function pathsOverlapCaseInsensitive(relA: string, relB: string): boolean {
  const a = normalizeRelPosix(relA).toLowerCase();
  const b = normalizeRelPosix(relB).toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function isStrictlyDescendantCaseInsensitive(childRel: string, parentRel: string): boolean {
  const child = normalizeRelPosix(childRel).toLowerCase();
  const parent = normalizeRelPosix(parentRel).toLowerCase();
  if (!child || !parent) return false;
  return child.startsWith(`${parent}/`);
}
