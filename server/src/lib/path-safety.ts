import { readdirSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function normalizeRelPosix(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full === root || full.startsWith(root + sep);
}

export function isStrictlyInsideRoot(rootDir: string, targetPath: string): boolean {
  const root = resolve(rootDir);
  const full = resolve(targetPath);
  return full.startsWith(root + sep);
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

export function isStrictlyDescendantCaseInsensitive(
  childRel: string,
  parentRel: string
): boolean {
  const child = normalizeRelPosix(childRel).toLowerCase();
  const parent = normalizeRelPosix(parentRel).toLowerCase();
  if (!child || !parent) return false;
  return child.startsWith(`${parent}/`);
}
