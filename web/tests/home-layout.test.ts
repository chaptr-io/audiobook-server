import { describe, expect, it } from 'bun:test';
import {
  getDefaultHomeLayout,
  HOME_BUILTIN_SECTIONS,
  isCollectionPinned,
  makeCollectionSectionId,
  moveHomeSection,
  parseCollectionSectionId,
  resolveHomeLayout,
  toggleCollectionPin,
} from '../src/lib/home-layout';

describe('home-layout helpers', () => {
  it('returns all built-in sections visible by default', () => {
    const layout = resolveHomeLayout(null);
    expect(layout).toHaveLength(HOME_BUILTIN_SECTIONS.length);
    expect(layout.every((item) => item.visible)).toBe(true);
    expect(layout[0]?.id).toBe('hero');
    expect(layout[1]?.id).toBe('listening_pulse');
    const ids = layout.map((item) => item.id);
    expect(ids.indexOf('recently_released')).toBe(ids.indexOf('recently_added') + 1);
    expect(ids.indexOf('recently_released')).toBe(ids.indexOf('upcoming_releases') - 1);
  });

  it('preserves custom order, visibility, and valid pinned collections', () => {
    const colId = makeCollectionSectionId('col-1');
    const saved = [
      { id: colId, visible: true },
      { id: 'recently_added', visible: false },
      { id: 'hero', visible: true },
    ];
    const resolved = resolveHomeLayout(saved, [{ id: 'col-1' }]);
    expect(resolved[0]).toEqual({ id: colId, visible: true });
    expect(resolved[1]).toEqual({ id: 'recently_added', visible: false });
    expect(resolved[2]).toEqual({ id: 'hero', visible: true });
    // Missing built-in sections are appended as visible
    expect(resolved.some((i) => i.id === 'listening_pulse' && i.visible)).toBe(true);
    expect(resolved).toHaveLength(HOME_BUILTIN_SECTIONS.length + 1);
  });

  it('prunes deleted or inaccessible pinned collections when availableCollections is given', () => {
    const saved = [
      ...getDefaultHomeLayout(),
      { id: makeCollectionSectionId('deleted-col'), visible: true },
      { id: makeCollectionSectionId('valid-col'), visible: true },
    ];
    const resolved = resolveHomeLayout(saved, [{ id: 'valid-col' }]);
    expect(resolved.map((i) => i.id)).toContain(makeCollectionSectionId('valid-col'));
    expect(resolved.map((i) => i.id)).not.toContain(makeCollectionSectionId('deleted-col'));
  });

  it('appends newly pinned collections to the bottom and unpins cleanly', () => {
    const pinned = toggleCollectionPin(null, 'col-abc', [{ id: 'col-abc' }]);
    expect(isCollectionPinned(pinned, 'col-abc')).toBe(true);
    expect(pinned[pinned.length - 1]).toEqual({
      id: makeCollectionSectionId('col-abc'),
      visible: true,
    });

    const unpinned = toggleCollectionPin(pinned, 'col-abc', [{ id: 'col-abc' }]);
    expect(isCollectionPinned(unpinned, 'col-abc')).toBe(false);
    expect(unpinned).toHaveLength(HOME_BUILTIN_SECTIONS.length);
  });

  it('moves sections cleanly and ignores out-of-bounds indices', () => {
    const base = getDefaultHomeLayout();
    const moved = moveHomeSection(base, 0, 2);
    expect(moved[0]?.id).toBe('listening_pulse');
    expect(moved[1]?.id).toBe('more_in_progress');
    expect(moved[2]?.id).toBe('hero');

    expect(moveHomeSection(base, -1, 2)).toEqual(base);
    expect(moveHomeSection(base, 0, 999)).toEqual(base);
  });

  it('parses collection section IDs', () => {
    expect(parseCollectionSectionId('collection:abc-123')).toBe('abc-123');
    expect(parseCollectionSectionId('hero')).toBeNull();
    expect(parseCollectionSectionId('collection:')).toBeNull();
  });

  it('preserves allLibraries only on supported sections', () => {
    const resolved = resolveHomeLayout([
      { id: 'more_in_progress', visible: true, allLibraries: true },
      { id: 'up_next_series', visible: true, allLibraries: true },
      { id: 'recently_added', visible: true, allLibraries: true },
      { id: 'recently_released', visible: true, allLibraries: true },
      { id: 'upcoming_releases', visible: true, allLibraries: true },
      { id: 'series', visible: true, allLibraries: true },
    ]);

    const byId = new Map(resolved.map((item) => [item.id, item]));
    expect(byId.get('more_in_progress')?.allLibraries).toBe(true);
    expect(byId.get('up_next_series')?.allLibraries).toBe(true);
    expect(byId.get('recently_added')?.allLibraries).toBe(true);
    expect(byId.get('recently_released')?.allLibraries).toBe(true);
    expect(byId.get('upcoming_releases')?.allLibraries).toBe(true);
    expect(byId.get('series')?.allLibraries).toBeUndefined();
  });
});
