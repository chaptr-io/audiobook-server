import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PaginationBar } from '../src/components/ui/PaginationBar';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('PaginationBar', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('returns null when totalItems <= 0 or when totalPages <= 1 without pageSizeControl', () => {
    const empty = render(
      <PaginationBar
        currentPage={1}
        totalPages={1}
        totalItems={0}
        pageSize={20}
        onPageChange={() => {}}
      />
    );
    expect(empty.container.innerHTML).toBe('');
    empty.unmount();

    const single = render(
      <PaginationBar
        currentPage={1}
        totalPages={1}
        totalItems={5}
        pageSize={20}
        onPageChange={() => {}}
      />
    );
    expect(single.container.innerHTML).toBe('');
  });

  it('renders total count and pageSizeControl on a single page when pageSizeControl is provided', () => {
    const { getByText, queryByLabelText } = render(
      <PaginationBar
        currentPage={1}
        totalPages={1}
        totalItems={12}
        pageSize={25}
        itemLabel="books"
        pageSizeControl={<span data-testid="size-ctl">25 / page</span>}
        onPageChange={() => {}}
      />
    );

    expect(getByText('12 books')).toBeTruthy();
    expect(getByText('25 / page')).toBeTruthy();
    expect(queryByLabelText('Next page')).toBeNull();
  });

  it('navigates First, Previous, Next, and Last pages and disables boundary buttons', () => {
    const pages: number[] = [];
    const { getByLabelText, getByText, rerender } = render(
      <PaginationBar
        currentPage={1}
        totalPages={4}
        totalItems={75}
        pageSize={20}
        itemLabel="books"
        onPageChange={(p) => pages.push(p)}
      />
    );

    expect(getByText('Showing 1–20 of 75 books')).toBeTruthy();
    expect((getByLabelText('First page') as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Previous page') as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Next page') as HTMLButtonElement).disabled).toBe(false);
    expect((getByLabelText('Last page') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(getByLabelText('Next page'));
    fireEvent.click(getByLabelText('Last page'));
    expect(pages).toEqual([2, 4]);

    // Middle page with custom range overrides
    rerender(
      <PaginationBar
        currentPage={3}
        totalPages={4}
        totalItems={75}
        pageSize={20}
        rangeStart={42}
        rangeEnd={63}
        itemLabel="books"
        onPageChange={(p) => pages.push(p)}
      />
    );
    expect(getByText('Showing 42–63 of 75 books')).toBeTruthy();
    fireEvent.click(getByLabelText('Previous page'));
    fireEvent.click(getByLabelText('First page'));
    expect(pages).toEqual([2, 4, 2, 1]);

    // Disabled state disables all navigation buttons
    rerender(
      <PaginationBar
        currentPage={2}
        totalPages={4}
        totalItems={75}
        pageSize={20}
        disabled
        onPageChange={(p) => pages.push(p)}
      />
    );
    expect((getByLabelText('First page') as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Previous page') as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Next page') as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Last page') as HTMLButtonElement).disabled).toBe(true);
  });
});
