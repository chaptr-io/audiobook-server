import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { BrowseSummaryBar } from '../src/components/ui/BrowseSummaryBar';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('BrowseSummaryBar', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('renders summary text alongside the active sort label and toggles direction on click', () => {
    const onToggleDirection = mock(() => {});
    const options = [
      { value: 'title' as const, label: 'Title', defaultDirection: 'asc' as const },
      { value: 'recent' as const, label: 'Added At', defaultDirection: 'desc' as const },
    ];

    const { getByText, getByRole, rerender } = render(
      <BrowseSummaryBar
        summary="190 Series · 19 Standalone (1054 books) · 16847h 15m"
        sort={{
          options,
          value: 'recent',
          direction: 'desc',
          onToggleDirection,
        }}
      />
    );

    expect(getByText('190 Series · 19 Standalone (1054 books) · 16847h 15m')).toBeTruthy();

    const sortButton = getByRole('button', {
      name: 'Sorted by Added At (descending). Click to reverse sort order.',
    });
    expect(sortButton.textContent).toBe('Added At');
    expect(sortButton.className).toContain('ml-auto');

    fireEvent.click(sortButton);
    expect(onToggleDirection).toHaveBeenCalledTimes(1);

    rerender(
      <BrowseSummaryBar
        summary="190 Series · 19 Standalone (1054 books) · 16847h 15m"
        sort={{
          options,
          value: 'recent',
          direction: 'asc',
          onToggleDirection,
        }}
      />
    );

    expect(
      getByRole('button', {
        name: 'Sorted by Added At (ascending). Click to reverse sort order.',
      })
    ).toBeTruthy();
  });

  it('falls back to the raw sort value when no matching option exists', () => {
    const { getByRole } = render(
      <BrowseSummaryBar
        summary="12 Authors"
        sort={{
          options: [{ value: 'name', label: 'Author (First Last)', defaultDirection: 'asc' }],
          value: 'custom_sort',
          direction: 'asc',
          onToggleDirection: () => {},
        }}
      />
    );

    const sortButton = getByRole('button', {
      name: 'Sorted by custom_sort (ascending). Click to reverse sort order.',
    });
    expect(sortButton.textContent).toBe('custom_sort');
  });

  it('renders only the summary when sort info is omitted', () => {
    const { getByText, queryByRole } = render(<BrowseSummaryBar summary="5 Narrators" />);

    expect(getByText('5 Narrators')).toBeTruthy();
    expect(queryByRole('button')).toBeNull();
  });
});
