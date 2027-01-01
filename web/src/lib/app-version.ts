export const WEB_APP_VERSION = '1.103.17';

function parseVersionParts(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  if (!cleaned) return null;
  const segments = cleaned.split('.');
  if (segments.length === 0) return null;
  const numbers: number[] = [];
  for (const segment of segments) {
    if (!/^\d+$/.test(segment)) return null;
    numbers.push(Number(segment));
  }
  return numbers;
}

/**
 * Compares two dot-separated app version strings numerically (e.g. "1.2.3" vs "1.2.2").
 * Returns -1 if a < b, 0 if equal, and 1 if a > b.
 */
export function compareAppVersions(a: string, b: string): number {
  const partsA = parseVersionParts(a);
  const partsB = parseVersionParts(b);
  if (!partsA && !partsB) return 0;
  if (!partsA) return -1;
  if (!partsB) return 1;

  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i++) {
    const segA = partsA[i] ?? 0;
    const segB = partsB[i] ?? 0;
    if (segA < segB) return -1;
    if (segA > segB) return 1;
  }
  return 0;
}
