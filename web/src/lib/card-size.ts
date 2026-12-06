export const CARD_SIZE_STEPS = [144, 168, 192, 220, 256] as const;
export const DEFAULT_CARD_SIZE = 192;
export const COMPACT_CARD_SIZE_THRESHOLD = 156;

export type CardSizeStep = (typeof CARD_SIZE_STEPS)[number];

export function isValidCardSize(value: number): value is CardSizeStep {
  return CARD_SIZE_STEPS.includes(value as CardSizeStep);
}

/**
 * Reads a persisted card size from storage, falling back to the default step.
 */
export function readStoredCardSize(
  storageKey: string,
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): CardSizeStep {
  if (!storage) return DEFAULT_CARD_SIZE;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return DEFAULT_CARD_SIZE;
    const parsed = Number.parseInt(raw, 10);
    return isValidCardSize(parsed) ? parsed : DEFAULT_CARD_SIZE;
  } catch {
    return DEFAULT_CARD_SIZE;
  }
}

/**
 * Persists a valid card size to storage, ignoring storage errors.
 */
export function writeStoredCardSize(
  storageKey: string,
  sizePx: number,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage || !isValidCardSize(sizePx)) return;
  try {
    storage.setItem(storageKey, String(sizePx));
  } catch {
    // ignore storage errors
  }
}

/**
 * Steps a card size up (+1) or down (-1) within configured bounds.
 */
export function stepCardSize(currentSizePx: number, direction: -1 | 1): CardSizeStep {
  const currentIdx = CARD_SIZE_STEPS.indexOf(currentSizePx as CardSizeStep);
  const baseIdx = currentIdx === -1 ? CARD_SIZE_STEPS.indexOf(DEFAULT_CARD_SIZE) : currentIdx;
  const nextIdx = Math.min(CARD_SIZE_STEPS.length - 1, Math.max(0, baseIdx + direction));
  return CARD_SIZE_STEPS[nextIdx]!;
}
