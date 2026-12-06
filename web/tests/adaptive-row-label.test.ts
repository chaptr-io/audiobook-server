import { describe, expect, test } from 'bun:test';
import { shouldCollapseRowLabel } from '../src/lib/useAdaptiveRowLabel';

describe('shouldCollapseRowLabel', () => {
  test('keeps Manage label expanded when short title and controls fit on the row', () => {
    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 358,
        leftNaturalWidth: 150, // Back (30) + gap (10) + "A Thousand Li" (~110)
        otherControlsWidth: 36, // gap (6) + Links (30)
        expandedButtonWidth: 108, // Manage button expanded
        rowGap: 8,
      })
    ).toBe(false);
  });

  test('collapses to icon-only when a long title leaves insufficient room', () => {
    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 358,
        leftNaturalWidth: 260, // Back + long title
        otherControlsWidth: 36,
        expandedButtonWidth: 108,
        rowGap: 8,
      })
    ).toBe(true);
  });

  test('collapses when busy status label or extra sibling controls exceed available width', () => {
    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 358,
        leftNaturalWidth: 150,
        otherControlsWidth: 160, // Cancel Quick Match + Links
        expandedButtonWidth: 112,
        rowGap: 8,
      })
    ).toBe(true);
  });

  test('collapses safely when row width is zero or unmeasured', () => {
    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 0,
        leftNaturalWidth: 100,
        otherControlsWidth: 36,
        expandedButtonWidth: 108,
        rowGap: 8,
      })
    ).toBe(true);
  });

  test('respects exact boundary with safety margin', () => {
    // 150 + 8 + 36 + 108 + 8 = 310
    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 310,
        leftNaturalWidth: 150,
        otherControlsWidth: 36,
        expandedButtonWidth: 108,
        rowGap: 8,
        safetyMargin: 8,
      })
    ).toBe(false);

    expect(
      shouldCollapseRowLabel({
        availableRowWidth: 309,
        leftNaturalWidth: 150,
        otherControlsWidth: 36,
        expandedButtonWidth: 108,
        rowGap: 8,
        safetyMargin: 8,
      })
    ).toBe(true);
  });
});
