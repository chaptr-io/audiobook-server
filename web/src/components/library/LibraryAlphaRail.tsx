import { useMemo } from 'react';
import { ALPHABET_KEYS, type LibraryDisplayEntry } from '../../lib/library-display';
import type { SortDirection } from '../../lib/sort';
import type { LibraryListRow } from './LibraryListTable';

export function buildFirstListRowIndexByLetter(params: {
  viewMode: 'grid' | 'list';
  isAlphabeticalSort: boolean;
  displayEntries: LibraryDisplayEntry[];
  firstEntryIndexByLetter: Map<string, number>;
  listRows: LibraryListRow[];
}): Map<string, number> {
  const { viewMode, isAlphabeticalSort, displayEntries, firstEntryIndexByLetter, listRows } =
    params;
  const indexMap = new Map<string, number>();
  if (viewMode !== 'list' || !isAlphabeticalSort || displayEntries.length < 8) {
    return indexMap;
  }
  const entryKeyToLetter = new Map<string, string>();
  for (const [letter, entryIdx] of firstEntryIndexByLetter.entries()) {
    const entry = displayEntries[entryIdx];
    if (entry) entryKeyToLetter.set(entry.key, letter);
  }
  for (let i = 0; i < listRows.length; i++) {
    const row = listRows[i]!;
    if ((row.kind === 'book' || row.kind === 'missing') && row.indented) continue;
    const letter = entryKeyToLetter.get(row.key);
    if (letter && !indexMap.has(letter)) {
      indexMap.set(letter, i);
    }
  }
  return indexMap;
}

interface LibraryAlphaRailProps {
  sortDir: SortDirection;
  availableAlphaLetters: Set<string>;
  activeAlphaJump: string | null;
  onJumpToLetter: (letter: string) => void;
}

export function LibraryAlphaRail({
  sortDir,
  availableAlphaLetters,
  activeAlphaJump,
  onJumpToLetter,
}: LibraryAlphaRailProps) {
  const orderedAlphaKeys = useMemo(
    () => (sortDir === 'desc' ? [...ALPHABET_KEYS].reverse() : [...ALPHABET_KEYS]),
    [sortDir]
  );

  return (
    <nav
      aria-label="Jump to letter"
      className="sticky top-[calc(var(--app-sticky-top,65px)+4rem)] hidden max-h-[calc(100dvh-var(--app-sticky-top,65px)-4rem-max(var(--app-player-height,0px)+var(--app-bottom-nav-height,0px),var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px))-1rem)] shrink-0 flex-col items-center overflow-y-auto rounded-xl border border-stone-800/70 bg-stone-900/60 px-1 py-1.5 backdrop-blur md:flex"
    >
      {orderedAlphaKeys.map((letter) => {
        const hasItems = availableAlphaLetters.has(letter);
        const isActive = activeAlphaJump === letter;
        return (
          <button
            key={letter}
            type="button"
            disabled={!hasItems}
            onClick={() => onJumpToLetter(letter)}
            title={hasItems ? `Jump to ${letter}` : undefined}
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-[11px] font-semibold transition ${
              isActive
                ? 'bg-amber-500 text-stone-950'
                : hasItems
                  ? 'text-stone-300 hover:bg-stone-800 hover:text-amber-300'
                  : 'cursor-default text-stone-600'
            }`}
          >
            {letter}
          </button>
        );
      })}
    </nav>
  );
}
