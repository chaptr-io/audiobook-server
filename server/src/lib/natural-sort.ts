const collator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export interface SortableTrack {
  discNumber: number | null;
  trackNumber: number | null;
  relativePath: string;
}

/**
 * Sort tracks by disc_number, then track_number, falling back to natural path sort
 * (e.g. "2.mp3" before "10.mp3").
 */
export function compareTracks(a: SortableTrack, b: SortableTrack): number {
  const discA = a.discNumber ?? Number.MAX_SAFE_INTEGER;
  const discB = b.discNumber ?? Number.MAX_SAFE_INTEGER;
  if (discA !== discB) return discA - discB;

  const trackA = a.trackNumber ?? Number.MAX_SAFE_INTEGER;
  const trackB = b.trackNumber ?? Number.MAX_SAFE_INTEGER;
  if (trackA !== trackB) return trackA - trackB;

  return naturalCompare(a.relativePath, b.relativePath);
}
