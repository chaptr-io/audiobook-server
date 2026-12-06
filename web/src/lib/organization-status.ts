export type LibraryOrganizationFilter = '' | 'organized' | 'unorganized';

export const LIBRARY_ORGANIZATION_LABELS: Record<
  Exclude<LibraryOrganizationFilter, ''>,
  string
> = {
  organized: 'Organized',
  unorganized: 'Needs Organization',
};

export function isValidLibraryOrganizationFilter(
  val: string | null | undefined
): val is Exclude<LibraryOrganizationFilter, ''> {
  return val === 'organized' || val === 'unorganized';
}

export function matchesBookOrganizationFilter(
  book: { isOrganized: boolean | null },
  filter: LibraryOrganizationFilter
): boolean {
  if (filter === 'organized') return book.isOrganized === true;
  if (filter === 'unorganized') return book.isOrganized === false;
  return true;
}
