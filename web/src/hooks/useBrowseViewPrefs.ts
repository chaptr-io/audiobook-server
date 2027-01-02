import { useCallback, useEffect, useState } from 'react';
import {
  CARD_SIZE_STEPS,
  type CardSizeStep,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import type { SortDirection } from '../lib/sort';
import { useStoredState } from './useStoredState';

export type BrowseViewMode = 'grid' | 'list';

function isSortDirection(raw: string): raw is SortDirection {
  return raw === 'asc' || raw === 'desc';
}

function isBrowseViewMode(raw: string): raw is BrowseViewMode {
  return raw === 'grid' || raw === 'list';
}

export interface UseBrowseViewPrefsOptions<TSortField extends string> {
  sortFieldKey: string;
  sortDirKey: string;
  viewModeKey: string;
  cardSizeKey: string;
  defaultSortField: TSortField;
  defaultSortDir?: SortDirection;
  defaultViewMode?: BrowseViewMode;
  isValidSortField: (raw: string | null) => raw is TSortField;
}

export function useBrowseViewPrefs<TSortField extends string>({
  sortFieldKey,
  sortDirKey,
  viewModeKey,
  cardSizeKey,
  defaultSortField,
  defaultSortDir = 'asc',
  defaultViewMode = 'grid',
  isValidSortField,
}: UseBrowseViewPrefsOptions<TSortField>) {
  const [sortField, setSortField] = useStoredState<TSortField>(sortFieldKey, defaultSortField, {
    validate: isValidSortField,
  });
  const [sortDir, setSortDir] = useStoredState<SortDirection>(sortDirKey, defaultSortDir, {
    validate: isSortDirection,
  });
  const [viewMode, setViewMode] = useStoredState<BrowseViewMode>(viewModeKey, defaultViewMode, {
    validate: isBrowseViewMode,
  });
  const [cardSizePx, setCardSizePx] = useState<CardSizeStep>(() => readStoredCardSize(cardSizeKey));

  useEffect(() => {
    writeStoredCardSize(cardSizeKey, cardSizePx);
  }, [cardSizeKey, cardSizePx]);

  const sizeStepIdx = CARD_SIZE_STEPS.indexOf(cardSizePx);
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx >= 0 && sizeStepIdx < CARD_SIZE_STEPS.length - 1;
  const shrinkCardSize = useCallback(() => setCardSizePx((prev) => stepCardSize(prev, -1)), []);
  const growCardSize = useCallback(() => setCardSizePx((prev) => stepCardSize(prev, 1)), []);

  return {
    sortField,
    setSortField,
    sortDir,
    setSortDir,
    viewMode,
    setViewMode,
    cardSizePx,
    setCardSizePx,
    canShrink,
    canGrow,
    shrinkCardSize,
    growCardSize,
  };
}
