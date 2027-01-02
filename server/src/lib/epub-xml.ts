import { posix } from 'node:path';
import { decodeHtmlEntities } from './html-entities';

/**
 * Parses HTML/XML tag attributes into a lowercase-keyed map with decoded entity values.
 */
export function parseXmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tag)) !== null) {
    attrs[m[1]!.toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Resolves an OPF-relative href (stripping `#fragment` and `?query`) into a normalized
 * archive-relative POSIX path with leading slashes removed.
 */
export function resolveOpfRelativePath(opfDir: string, href: string): string {
  const cleanHref = href.split('#')[0]!.split('?')[0]!;
  const joined = opfDir ? posix.join(opfDir, cleanHref) : cleanHref;
  return posix.normalize(joined).replace(/^\/+/, '');
}

/**
 * Looks up a ZIP entry by archive path, handling leading slashes, percent-encoded paths,
 * and case-insensitive fallbacks.
 */
export function resolveZipEntry(
  files: Record<string, Uint8Array>,
  targetPath: string
): Uint8Array | null {
  const normalized = targetPath.replace(/^\/+/, '');
  if (files[normalized]) return files[normalized]!;
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // Keep raw path when percent-encoding is malformed
  }
  if (files[decoded]) return files[decoded]!;
  const lower = decoded.toLowerCase();
  for (const key of Object.keys(files)) {
    if (key.toLowerCase() === lower) {
      return files[key]!;
    }
  }
  return null;
}
