import { readdirSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function normalizeRelPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function rootPrefix(root: string): string {
  return root.endsWith(sep) ? root : root + sep;
}

export function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full === root || full.startsWith(rootPrefix(root));
}

export function isStrictlyInsideRoot(rootDir: string, targetPath: string): boolean {
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full !== root && full.startsWith(rootPrefix(root));
}

export function resolvePathInsideRoot(
  rootDir: string,
  relativePath: string,
  options?: { strict?: boolean }
): string | null {
  const root = resolve(rootDir);
  const full = resolve(root, relativePath);
  const allowed = options?.strict ? isStrictlyInsideRoot(root, full) : isInsideRoot(root, full);
  return allowed ? full : null;
}

export function isInsideAnyRoot(roots: Iterable<string>, targetPath: string): boolean {
  for (const root of roots) {
    if (isInsideRoot(root, targetPath)) {
      return true;
    }
  }
  return false;
}

/**
 * Verify that `targetPath` is lexically inside one of `roots` AND, if it exists on disk,
 * that its symlink-resolved realpath is also inside the realpath of one of `roots`.
 */
export function isRealPathInsideAnyRoot(roots: Iterable<string>, targetPath: string): boolean {
  const rootList = Array.from(roots);
  if (!isInsideAnyRoot(rootList, targetPath)) {
    return false;
  }
  let realTarget: string;
  try {
    realTarget = realpathSync(targetPath);
  } catch {
    // Non-existent path: lexical check already passed.
    return true;
  }
  const realRoots = rootList.map((r) => {
    try {
      return realpathSync(r);
    } catch {
      return resolve(r);
    }
  });
  return isInsideAnyRoot(realRoots, realTarget);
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
