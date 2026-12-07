import { describe, expect, it } from 'bun:test';
import {
  computeMobilePlayerLayout,
  MOBILE_COMPACT_VIEWPORT_HEIGHT,
} from '../src/components/player/player-bar-utils';

describe('computeMobilePlayerLayout', () => {
  it('uses standard spacing and generous cover size on tall viewports', () => {
    const layout = computeMobilePlayerLayout(844);
    expect(layout.isCompact).toBe(false);
    expect(layout.coverMaxWidthPx).toBe(340);

    const veryTall = computeMobilePlayerLayout(960);
    expect(veryTall.isCompact).toBe(false);
    expect(veryTall.coverMaxWidthPx).toBe(340);
  });

  it('switches to compact layout and shrinks cover on address-bar-constrained viewports', () => {
    const withAddressBar = computeMobilePlayerLayout(740);
    expect(withAddressBar.isCompact).toBe(true);
    expect(withAddressBar.coverMaxWidthPx).toBe(311);
    expect(withAddressBar.coverMaxWidthPx + 420).toBeLessThanOrEqual(740);

    const compactPhone = computeMobilePlayerLayout(667);
    expect(compactPhone.isCompact).toBe(true);
    expect(compactPhone.coverMaxWidthPx).toBe(247);
    expect(compactPhone.coverMaxWidthPx + 420).toBeLessThanOrEqual(667);
  });

  it('clamps cover size to minimum on very short viewports', () => {
    const landscape = computeMobilePlayerLayout(540);
    expect(landscape.isCompact).toBe(true);
    expect(landscape.coverMaxWidthPx).toBe(136);
  });

  it('handles invalid or non-positive viewport heights safely', () => {
    const fallback = computeMobilePlayerLayout(0);
    expect(fallback.isCompact).toBe(false);
    expect(fallback.coverMaxWidthPx).toBe(336);
    expect(MOBILE_COMPACT_VIEWPORT_HEIGHT).toBe(780);
  });
});
