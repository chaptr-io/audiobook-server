import type { CollectionSummary, HomeSectionItem } from '../types/api';

export type HomeBuiltinSectionId =
  | 'hero'
  | 'listening_pulse'
  | 'more_in_progress'
  | 'up_next_series'
  | 'recently_added'
  | 'recently_released'
  | 'upcoming_releases'
  | 'series'
  | 'short_listens'
  | 'recently_finished';

export interface HomeBuiltinSectionMeta {
  id: HomeBuiltinSectionId;
  label: string;
  description: string;
}

export const HOME_BUILTIN_SECTIONS: readonly HomeBuiltinSectionMeta[] = [
  {
    id: 'hero',
    label: 'Hero Spotlight',
    description: 'Continue listening or jump into a featured audiobook',
  },
  {
    id: 'listening_pulse',
    label: 'Listening Pulse',
    description: 'Weekly listening streak, stats, and 7-day sparkline',
  },
  {
    id: 'more_in_progress',
    label: 'In Progress',
    description: 'Audiobooks you have started listening to',
  },
  {
    id: 'up_next_series',
    label: 'Up Next in Your Series',
    description: 'Next unread books in series you are reading',
  },
  {
    id: 'recently_added',
    label: 'Recently Added',
    description: 'Newest audiobooks added to the library',
  },
  {
    id: 'recently_released',
    label: 'Recently Released',
    description: 'Books and monitored releases published recently',
  },
  {
    id: 'upcoming_releases',
    label: 'Upcoming Releases',
    description: 'Monitored upcoming books in your series',
  },
  {
    id: 'series',
    label: 'Series',
    description: 'Shuffleable shelf of series in this library',
  },
  {
    id: 'short_listens',
    label: 'Short Listens',
    description: 'Unread audiobooks under 8 hours',
  },
  {
    id: 'recently_finished',
    label: 'Recently Finished',
    description: 'Audiobooks you recently completed',
  },
];

export const HOME_BUILTIN_SECTION_IDS = new Set<string>(HOME_BUILTIN_SECTIONS.map((s) => s.id));

export const HOME_ALL_LIBRARIES_SECTION_IDS = new Set<string>([
  'more_in_progress',
  'up_next_series',
  'recently_added',
  'recently_released',
  'upcoming_releases',
]);

const COLLECTION_PREFIX = 'collection:';

export function makeCollectionSectionId(collectionId: string): string {
  return `${COLLECTION_PREFIX}${collectionId}`;
}

export function parseCollectionSectionId(sectionId: string): string | null {
  if (!sectionId.startsWith(COLLECTION_PREFIX)) return null;
  const id = sectionId.slice(COLLECTION_PREFIX.length);
  return id.length > 0 ? id : null;
}

export function getDefaultHomeLayout(): HomeSectionItem[] {
  return HOME_BUILTIN_SECTIONS.map((section) => ({
    id: section.id,
    visible: true,
  }));
}

/**
 * Merges a user's saved home layout with all known built-in sections and
 * available collections.
 * - Preserves the user's saved order and visibility flags.
 * - Appends any newly introduced built-in sections that are missing from saved layout.
 * - Prunes pinned collections that no longer exist (when `availableCollections` is provided).
 */
export function resolveHomeLayout(
  savedLayout: HomeSectionItem[] | null | undefined,
  availableCollections?: readonly Pick<CollectionSummary, 'id'>[] | null
): HomeSectionItem[] {
  const availableCollectionIds = availableCollections
    ? new Set(availableCollections.map((c) => c.id))
    : null;

  if (!savedLayout || savedLayout.length === 0) {
    return getDefaultHomeLayout();
  }

  const seen = new Set<string>();
  const resolved: HomeSectionItem[] = [];

  for (const item of savedLayout) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    const colId = parseCollectionSectionId(item.id);
    if (colId) {
      if (availableCollectionIds && !availableCollectionIds.has(colId)) continue;
      seen.add(item.id);
      resolved.push({ id: item.id, visible: Boolean(item.visible) });
    } else if (HOME_BUILTIN_SECTION_IDS.has(item.id)) {
      seen.add(item.id);
      const entry: HomeSectionItem = { id: item.id, visible: Boolean(item.visible) };
      if (HOME_ALL_LIBRARIES_SECTION_IDS.has(item.id) && item.allLibraries === true) {
        entry.allLibraries = true;
      }
      resolved.push(entry);
    }
  }

  // Ensure every built-in section is present (in case new built-in sections are added later)
  for (const builtin of HOME_BUILTIN_SECTIONS) {
    if (!seen.has(builtin.id)) {
      resolved.push({ id: builtin.id, visible: true });
    }
  }

  return resolved;
}

export function isCollectionPinned(
  savedLayout: HomeSectionItem[] | null | undefined,
  collectionId: string
): boolean {
  if (!savedLayout || savedLayout.length === 0) return false;
  const targetId = makeCollectionSectionId(collectionId);
  return savedLayout.some((item) => item.id === targetId);
}

/**
 * Toggles a collection's pinned state on the home page.
 * - If unpinned, appends it to the bottom of the resolved layout with `visible: true`.
 * - If pinned, removes it from the layout.
 */
export function toggleCollectionPin(
  savedLayout: HomeSectionItem[] | null | undefined,
  collectionId: string,
  availableCollections?: readonly Pick<CollectionSummary, 'id'>[] | null
): HomeSectionItem[] {
  const current = resolveHomeLayout(savedLayout, availableCollections);
  const targetId = makeCollectionSectionId(collectionId);
  if (current.some((item) => item.id === targetId)) {
    return current.filter((item) => item.id !== targetId);
  }
  return [...current, { id: targetId, visible: true }];
}

export function moveHomeSection(
  items: readonly HomeSectionItem[],
  fromIndex: number,
  toIndex: number
): HomeSectionItem[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}
