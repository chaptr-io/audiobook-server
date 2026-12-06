export function computeWeakEtag(
  parts: ReadonlyArray<string | number | boolean | null | undefined>
): string {
  const hasher = new Bun.CryptoHasher('sha256');
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) hasher.update('\x1f');
    const part = parts[i];
    hasher.update(part === undefined || part === null ? '' : String(part));
  }
  return `W/"${hasher.digest('hex').slice(0, 24)}"`;
}

export function isNotModified(ifNoneMatchHeader: string | undefined, etag: string): boolean {
  if (!ifNoneMatchHeader) return false;
  const normalizedTarget = etag.replace(/^W\//i, '').trim();
  const candidates = ifNoneMatchHeader.split(',');
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed === '*') return true;
    if (trimmed.replace(/^W\//i, '').trim() === normalizedTarget) {
      return true;
    }
  }
  return false;
}
