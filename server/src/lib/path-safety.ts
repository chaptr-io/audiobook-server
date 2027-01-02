import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, posix, relative, resolve, sep } from 'node:path';

export function toPosix(p: string): string {
  return sep === '/' ? p : p.split(sep).join(posix.sep);
}

export function toPosixRelative(rootDir: string, absPath: string): string {
  return toPosix(relative(rootDir, absPath));
}

export function resolveCanonicalPath(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function pathIsSameOrInsideCaseInsensitive(child: string, parent: string): boolean {
  const c = child.toLowerCase();
  const p = parent.toLowerCase();
  const prefix = p.endsWith(sep) ? p : p + sep;
  return c === p || c.startsWith(prefix);
}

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

export function resolveRealPathInsideRoot(
  rootDir: string,
  relativePath: string,
  options?: { strict?: boolean }
): string | null {
  const resolved = resolvePathInsideRoot(rootDir, relativePath, options);
  if (!resolved) return null;
  if (!isRealPathInsideAnyRoot([rootDir], resolved)) return null;
  return resolved;
}

export function resolveCoverPath(
  coversDir: string,
  coverPath: string | null | undefined
): string | null {
  if (!coverPath) return null;
  return resolveRealPathInsideRoot(coversDir, coverPath, { strict: true });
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

function lowerBoundStrings(sorted: readonly string[], target: string): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Normalizes and sorts an iterable of absolute paths in standard lexicographical order
 * for O(log N) prefix queries via `hasAnyPathInsideRoot`.
 */
export function sortResolvedPaths(paths: Iterable<string>): string[] {
  const result: string[] = [];
  for (const p of paths) {
    if (!hasNullByte(p)) {
      result.push(resolve(p));
    }
  }
  result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return result;
}

/**
 * Returns true if any path in `sortedResolvedPaths` (produced by `sortResolvedPaths`)
 * equals `rootDir` or is nested inside `rootDir`. Runs in O(log N).
 */
export function hasAnyPathInsideRoot(
  sortedResolvedPaths: readonly string[],
  rootDir: string
): boolean {
  if (sortedResolvedPaths.length === 0 || hasNullByte(rootDir)) return false;
  const root = resolve(rootDir);
  const exactIdx = lowerBoundStrings(sortedResolvedPaths, root);
  if (exactIdx < sortedResolvedPaths.length && sortedResolvedPaths[exactIdx] === root) {
    return true;
  }
  const prefix = rootPrefix(root);
  const childIdx = lowerBoundStrings(sortedResolvedPaths, prefix);
  return childIdx < sortedResolvedPaths.length && sortedResolvedPaths[childIdx]!.startsWith(prefix);
}

function resolveRealPathWithMissingSuffix(rawPath: string): string | null {
  let probe = resolve(rawPath);
  const missingSegments: string[] = [];
  while (true) {
    try {
      let realBase = realpathSync(probe);
      for (let i = missingSegments.length - 1; i >= 0; i--) {
        realBase = resolve(realBase, missingSegments[i]!);
      }
      return realBase;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        return null;
      }
      // Reject dangling symlinks inside the root that point to a non-existent path outside the root
      try {
        if (lstatSync(probe).isSymbolicLink()) {
          return null;
        }
      } catch {
        // Path truly does not exist yet; continue checking nearest existing ancestor
      }
      const parent = dirname(probe);
      if (parent === probe) {
        return null;
      }
      missingSegments.push(basename(probe));
      probe = parent;
    }
  }
}

/**
 * Verify that `targetPath` is lexically inside one of `roots` AND that its symlink-resolved
 * realpath (or nearest existing ancestor's realpath plus missing suffix) stays inside
 * the resolved realpath of one of `roots`. Fails closed on non-ENOENT filesystem errors.
 */
export function isRealPathInsideAnyRoot(roots: Iterable<string>, targetPath: string): boolean {
  const rootList = Array.from(roots);
  if (hasNullByte(targetPath) || rootList.some(hasNullByte)) {
    return false;
  }
  if (!isInsideAnyRoot(rootList, targetPath)) {
    return false;
  }
  const realRoots = rootList.map((r) => resolveRealPathWithMissingSuffix(r) ?? resolve(r));
  const realTarget = resolveRealPathWithMissingSuffix(targetPath);
  if (!realTarget) {
    return false;
  }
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

export type PathOverlapRelation = 'same' | 'ancestor' | 'descendant';

/**
 * Classifies how `targetRel` overlaps with `otherRel`:
 * - `'ancestor'`: `otherRel` is an ancestor folder of `targetRel` (target is nested inside other)
 * - `'descendant'`: `otherRel` is a descendant of `targetRel` (target would contain other)
 * - `'same'`: both paths point to the same folder (case-insensitive)
 */
export function getPathOverlapRelation(targetRel: string, otherRel: string): PathOverlapRelation {
  const target = normalizeRelPosix(targetRel).toLowerCase();
  const other = normalizeRelPosix(otherRel).toLowerCase();
  if (target && other === '') return 'ancestor';
  if (other && target === '') return 'descendant';
  if (isStrictlyDescendantCaseInsensitive(target, other)) return 'ancestor';
  if (isStrictlyDescendantCaseInsensitive(other, target)) return 'descendant';
  return 'same';
}
