const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'phd', 'md']);

/**
 * Normalizes an author or narrator name into a canonical comparison key so near-duplicates
 * like "J.K. Rowling" / "J. K. Rowling" / "Rowling, J.K." group together.
 */
export function normalizeEntityDuplicateKey(rawName: string): string {
  let cleaned = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th');

  const commaParts = cleaned.split(',');
  if (commaParts.length === 2) {
    const left = commaParts[0]!.trim();
    const right = commaParts[1]!.trim();
    const rightClean = right.replace(/\./g, '');
    if (left && right && !NAME_SUFFIXES.has(rightClean)) {
      cleaned = `${right} ${left}`;
    }
  }

  return cleaned.replace(/[^\p{L}\p{N}]/gu, '');
}

export interface DuplicateEntityGroup<T extends { id: string; name: string; bookCount: number }> {
  key: string;
  items: T[];
  defaultTargetId: string;
}

export function findDuplicateEntityGroups<
  T extends { id: string; name: string; bookCount: number },
>(items: T[], compareDefaultTarget: (a: T, b: T) => number): DuplicateEntityGroup<T>[] {
  const byKey = new Map<string, T[]>();
  for (const item of items) {
    const key = normalizeEntityDuplicateKey(item.name);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(item);
    byKey.set(key, list);
  }

  const groups: DuplicateEntityGroup<T>[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(
      (a, b) => b.bookCount - a.bookCount || a.name.localeCompare(b.name)
    );
    const defaultTarget = [...sorted].sort(compareDefaultTarget)[0]!;
    groups.push({
      key,
      items: sorted,
      defaultTargetId: defaultTarget.id,
    });
  }

  groups.sort((a, b) => {
    const aBooks = a.items.reduce((sum, x) => sum + x.bookCount, 0);
    const bBooks = b.items.reduce((sum, x) => sum + x.bookCount, 0);
    return bBooks - aBooks || a.key.localeCompare(b.key);
  });

  return groups;
}
