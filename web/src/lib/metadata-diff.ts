import type { CoverImageInfo, MetadataSnapshot } from '../types/api';

export interface MetadataFieldDef {
  key: keyof MetadataSnapshot;
  label: string;
  mono?: boolean;
  multiline?: boolean;
  unorderedList?: boolean;
}

export const METADATA_FIELDS: MetadataFieldDef[] = [
  { key: 'title', label: 'Title' },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'authors', label: 'Authors' },
  { key: 'narrators', label: 'Narrators' },
  { key: 'series', label: 'Series' },
  { key: 'publisher', label: 'Publisher' },
  { key: 'publishedYear', label: 'Publish Year' },
  { key: 'publishedDate', label: 'Publish Date' },
  { key: 'genres', label: 'Genres', unorderedList: true },
  { key: 'tags', label: 'Tags', unorderedList: true },
  { key: 'language', label: 'Language' },
  { key: 'asin', label: 'ASIN', mono: true },
  { key: 'isbn', label: 'ISBN', mono: true },
  { key: 'explicit', label: 'Explicit' },
  { key: 'abridged', label: 'Abridged' },
  { key: 'dramatized', label: 'Dramatized' },
  { key: 'hasCover', label: 'Cover Art' },
  { key: 'description', label: 'Description', multiline: true },
];

export function formatResolution(cover: CoverImageInfo | null | undefined): string {
  if (!cover || cover.width === null || cover.height === null) return 'Unknown dimensions';
  return `${cover.width} × ${cover.height} px`;
}

function normalizeText(val: string | null | undefined): string {
  return (val ?? '').replace(/\r\n/g, '\n').trim();
}

export function isCoverDifferent(
  dbCover: CoverImageInfo | null,
  otherCover: CoverImageInfo | null
): { different: boolean; reason: string | null } {
  if (!dbCover && !otherCover) return { different: false, reason: null };
  if (!dbCover && otherCover) return { different: true, reason: 'Database has no cover' };
  if (dbCover && !otherCover) return { different: true, reason: 'Missing cover' };

  const a = dbCover!;
  const b = otherCover!;

  if (a.width !== b.width || a.height !== b.height) {
    return {
      different: true,
      reason: `Resolution differs (DB: ${formatResolution(a)})`,
    };
  }
  if (a.sha256 && b.sha256 && a.sha256 !== b.sha256) {
    return {
      different: true,
      reason: 'Same resolution, different image bytes (SHA-256 differs)',
    };
  }
  return { different: false, reason: null };
}

export function isPublishedDateEquivalentForFile(
  dbDateRaw: string | null | undefined,
  dbYear: number | null | undefined,
  fileDateRaw: string | null | undefined
): boolean {
  const dbDate = normalizeText(dbDateRaw);
  const fileDate = normalizeText(fileDateRaw);
  if (dbDate === fileDate) return true;
  if (!dbDate && dbYear !== null && dbYear !== undefined) {
    const paddedYearDate = `${String(dbYear).padStart(4, '0')}-01-01`;
    if (fileDate === paddedYearDate) return true;
  }
  if (/^\d{4}-\d{2}$/.test(dbDate) && fileDate === `${dbDate}-01`) {
    return true;
  }
  return false;
}

export function isFieldDifferent(
  field: MetadataFieldDef,
  db: MetadataSnapshot,
  other: MetadataSnapshot | null,
  dbCover: CoverImageInfo | null,
  otherCover: CoverImageInfo | null,
  isFileSource = false
): boolean {
  if (!other) return false;

  if (field.key === 'hasCover') {
    return isCoverDifferent(dbCover, otherCover).different;
  }

  const dbVal = db[field.key];
  const otherVal = other[field.key];

  if (Array.isArray(dbVal) && Array.isArray(otherVal)) {
    const norm = (arr: string[]) => {
      const cleaned = arr.map((s) => s.trim().toLowerCase()).filter(Boolean);
      return field.unorderedList ? cleaned.sort() : cleaned;
    };
    const a = norm(dbVal);
    const b = norm(otherVal);
    if (a.length !== b.length) return true;
    return a.some((item, idx) => item !== b[idx]);
  }

  if (field.key === 'explicit' || field.key === 'abridged' || field.key === 'dramatized') {
    const dbBool = Boolean(dbVal);
    const otherBool = otherVal === null ? false : Boolean(otherVal);
    return dbBool !== otherBool;
  }

  if (field.key === 'publishedYear') {
    return (dbVal ?? null) !== (otherVal ?? null);
  }

  if (field.key === 'publishedDate' && isFileSource) {
    return !isPublishedDateEquivalentForFile(
      dbVal as string | null,
      db.publishedYear,
      otherVal as string | null
    );
  }

  return normalizeText(dbVal as string | null) !== normalizeText(otherVal as string | null);
}

export function getDiffFields(
  db: MetadataSnapshot,
  other: MetadataSnapshot | null,
  dbCover: CoverImageInfo | null,
  otherCover: CoverImageInfo | null,
  isFileSource = false
): MetadataFieldDef[] {
  if (!other) return [];
  return METADATA_FIELDS.filter((field) =>
    isFieldDifferent(field, db, other, dbCover, otherCover, isFileSource)
  );
}

export function countDiffs(
  db: MetadataSnapshot,
  other: MetadataSnapshot | null,
  dbCover: CoverImageInfo | null,
  otherCover: CoverImageInfo | null,
  isFileSource = false
): number {
  return getDiffFields(db, other, dbCover, otherCover, isFileSource).length;
}
