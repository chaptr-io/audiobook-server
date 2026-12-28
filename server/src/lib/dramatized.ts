export const DRAMATIZED_TEXT_RE =
  /\b(?:dramatized(?:\s+adaptation)?|graphic\s*audio|full[\s-]*cast(?:\s+(?:audio|edition|production|recording))?|audio\s+drama|radio\s+drama)\b/i;

export const DRAMATIZED_SERIES_SUFFIX_RE = /\s*[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]\s*$/i;

const DRAMATIZED_TITLE_BRACKET_RE = /\s*[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]/gi;
const DRAMATIZED_TITLE_SEPARATOR_RE = /\s*[:\-–—]\s*dramatized(?:\s+adaptation)?\s*$/i;

export function isDramatizedText(text: string | null | undefined): boolean {
  if (!text) return false;
  return DRAMATIZED_TEXT_RE.test(text);
}

export function stripDramatizedSeriesSuffix(seriesName: string): string {
  return seriesName.replace(DRAMATIZED_SERIES_SUFFIX_RE, '').trim();
}

export function hasDramatizedSeriesSuffix(seriesName: string | null | undefined): boolean {
  if (!seriesName) return false;
  return DRAMATIZED_SERIES_SUFFIX_RE.test(seriesName);
}

export function stripDramatizedFromTitle(title: string): string {
  const cleaned = title
    .replace(DRAMATIZED_TITLE_BRACKET_RE, '')
    .replace(DRAMATIZED_TITLE_SEPARATOR_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s:–—-]+$/, '')
    .trim();
  return cleaned || title.trim();
}

export function detectDramatizedMetadata(input: {
  dramatized?: boolean | null;
  title?: string | null;
  subtitle?: string | null;
  publisher?: string | null;
  narrator?: string | null;
  narrators?: ReadonlyArray<string | null | undefined>;
  series?: string | null;
  seriesNames?: ReadonlyArray<string | null | undefined>;
  relativePath?: string | null;
}): boolean {
  if (input.dramatized === true) return true;
  if (isDramatizedText(input.title)) return true;
  if (isDramatizedText(input.subtitle)) return true;
  if (isDramatizedText(input.publisher)) return true;
  if (isDramatizedText(input.narrator)) return true;
  if (isDramatizedText(input.series)) return true;
  if (isDramatizedText(input.relativePath)) return true;
  if (input.narrators?.some((n) => isDramatizedText(n))) return true;
  if (input.seriesNames?.some((s) => isDramatizedText(s))) return true;
  return false;
}
