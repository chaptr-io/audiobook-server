import type { QuickMatchOverwriteField } from '../types/api';

export const QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY =
  'audiobook_quick_match_overwrite_fields';
export const MATCH_EXCLUDE_TRANSLATORS_STORAGE_KEY =
  'audiobook_match_exclude_translators';

export interface QuickMatchFieldOption {
  key: QuickMatchOverwriteField;
  label: string;
}

export const QUICK_MATCH_FIELD_OPTIONS: readonly QuickMatchFieldOption[] = [
  { key: 'title', label: 'Title' },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'authors', label: 'Authors' },
  { key: 'narrators', label: 'Narrators' },
  { key: 'series', label: 'Series' },
  { key: 'publisher', label: 'Publisher' },
  { key: 'published', label: 'Publish Date' },
  { key: 'genres', label: 'Genres' },
  { key: 'tags', label: 'Tags' },
  { key: 'language', label: 'Language' },
  { key: 'asin', label: 'ASIN' },
  { key: 'isbn', label: 'ISBN' },
  { key: 'explicit', label: 'Explicit' },
  { key: 'abridged', label: 'Abridged' },
  { key: 'description', label: 'Description' },
] as const;

export const ALL_QUICK_MATCH_OVERWRITE_FIELDS: readonly QuickMatchOverwriteField[] =
  QUICK_MATCH_FIELD_OPTIONS.map((option) => option.key);

const VALID_FIELD_SET = new Set<string>(ALL_QUICK_MATCH_OVERWRITE_FIELDS);

export function isValidQuickMatchOverwriteField(
  value: unknown
): value is QuickMatchOverwriteField {
  return typeof value === 'string' && VALID_FIELD_SET.has(value);
}

export function normalizeQuickMatchOverwriteFields(
  fields: readonly unknown[]
): QuickMatchOverwriteField[] {
  const selected = new Set<QuickMatchOverwriteField>();
  for (const item of fields) {
    if (isValidQuickMatchOverwriteField(item)) {
      selected.add(item);
    }
  }
  return ALL_QUICK_MATCH_OVERWRITE_FIELDS.filter((key) => selected.has(key));
}

export function readStoredQuickMatchOverwriteFields(): QuickMatchOverwriteField[] {
  try {
    const raw = localStorage.getItem(QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY);
    if (!raw) return [...ALL_QUICK_MATCH_OVERWRITE_FIELDS];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...ALL_QUICK_MATCH_OVERWRITE_FIELDS];
    if (parsed.length === 0) return [];
    const normalized = normalizeQuickMatchOverwriteFields(parsed);
    if (normalized.length === 0) return [...ALL_QUICK_MATCH_OVERWRITE_FIELDS];
    return normalized;
  } catch {
    return [...ALL_QUICK_MATCH_OVERWRITE_FIELDS];
  }
}

export function writeStoredQuickMatchOverwriteFields(
  fields: readonly QuickMatchOverwriteField[]
): void {
  try {
    const normalized = normalizeQuickMatchOverwriteFields(fields);
    localStorage.setItem(
      QUICK_MATCH_OVERWRITE_FIELDS_STORAGE_KEY,
      JSON.stringify(normalized)
    );
  } catch {
    // ignore storage access errors
  }
}

const TRANSLATOR_AUTHOR_SUFFIX_PATTERN =
  /(?:\s*[-–—,:]\s*|\s*\(\s*)(?:translators?|translated\s+by|trans\.)\s*\)?\s*$/i;
const TRANSLATOR_AUTHOR_PREFIX_PATTERN =
  /^(?:translators?\s*[:\-–—]\s*|translated\s+by(?:\s*[:\-–—]\s*|\s+))/i;

export function isTranslatorAuthor(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return (
    TRANSLATOR_AUTHOR_SUFFIX_PATTERN.test(trimmed) ||
    TRANSLATOR_AUTHOR_PREFIX_PATTERN.test(trimmed)
  );
}

export function filterTranslatorAuthors(authors: readonly string[]): string[] {
  const filtered = authors.filter((author) => !isTranslatorAuthor(author));
  return filtered.length > 0 ? filtered : [...authors];
}

export function readStoredExcludeTranslators(): boolean {
  try {
    const raw = localStorage.getItem(MATCH_EXCLUDE_TRANSLATORS_STORAGE_KEY);
    if (!raw) return true;
    if (raw === 'false') return false;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'boolean' ? parsed : true;
  } catch {
    return true;
  }
}

export function writeStoredExcludeTranslators(value: boolean): void {
  try {
    localStorage.setItem(MATCH_EXCLUDE_TRANSLATORS_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore storage access errors
  }
}
