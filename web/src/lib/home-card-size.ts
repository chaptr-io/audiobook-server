import {
  CARD_SIZE_STEPS,
  type CardSizeStep,
  COMPACT_CARD_SIZE_THRESHOLD,
  DEFAULT_CARD_SIZE,
  isValidCardSize,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from './card-size';

export const HOME_CARD_SIZE_STORAGE_KEY = 'audiobook_home_card_size';

export const HOME_CARD_SIZE_STEPS = CARD_SIZE_STEPS;
export const DEFAULT_HOME_CARD_SIZE = DEFAULT_CARD_SIZE;
export const HOME_COMPACT_CARD_THRESHOLD = COMPACT_CARD_SIZE_THRESHOLD;

export type HomeCardSizeStep = CardSizeStep;

export function isValidHomeCardSize(value: number): value is HomeCardSizeStep {
  return isValidCardSize(value);
}

/**
 * Reads the persisted Home shelf poster size from storage, falling back to the default step.
 */
export function readStoredHomeCardSize(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): HomeCardSizeStep {
  return readStoredCardSize(HOME_CARD_SIZE_STORAGE_KEY, storage);
}

/**
 * Persists a valid Home shelf poster size to storage, ignoring storage errors.
 */
export function writeStoredHomeCardSize(
  sizePx: number,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  writeStoredCardSize(HOME_CARD_SIZE_STORAGE_KEY, sizePx, storage);
}

/**
 * Steps the Home shelf poster size up (+1) or down (-1) within configured bounds.
 */
export function stepHomeCardSize(currentSizePx: number, direction: -1 | 1): HomeCardSizeStep {
  return stepCardSize(currentSizePx, direction);
}
