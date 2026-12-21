import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ExpandableTaskItemRow } from '../src/components/batch/toasts/ExpandableTaskItemRow';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

describe('ExpandableTaskItemRow', () => {
  it('renders a direct link and calls onNavigate when directNavigate and href are set', () => {
    const onToggle = mock(() => {});
    const onNavigate = mock(() => {});

    const { container, queryByRole } = render(
      <MemoryRouter>
        <ul>
          <ExpandableTaskItemRow
            icon={<span>icon</span>}
            iconClassName="bg-stone-800"
            title="Dune"
            entityLabel="Book"
            previewText="Updated metadata"
            details={[{ label: 'Author', value: 'Frank Herbert' }]}
            href="/books/book-1"
            linkLabel="View Book"
            onNavigate={onNavigate}
            directNavigate
            isExpanded
            onToggle={onToggle}
          />
        </ul>
      </MemoryRouter>
    );

    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/books/book-1');
    expect(queryByRole('button')).toBeNull();
    expect(container.textContent).not.toContain('Frank Herbert');

    fireEvent.click(link!);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledTimes(0);
  });

  it('falls back to expandable button when directNavigate is set but href is null', () => {
    const onToggle = mock(() => {});

    const { container, getByRole } = render(
      <MemoryRouter>
        <ul>
          <ExpandableTaskItemRow
            icon={<span>icon</span>}
            iconClassName="bg-stone-800"
            title="Removed Book"
            previewText="File deleted"
            details={[{ label: 'Reason', value: 'Missing file' }]}
            href={null}
            directNavigate
            isExpanded={false}
            onToggle={onToggle}
          />
        </ul>
      </MemoryRouter>
    );

    expect(container.querySelector('a')).toBeNull();
    const button = getByRole('button');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('keeps expandable dropdown behavior when directNavigate is not set', () => {
    const onToggle = mock(() => {});

    const { container, getByRole } = render(
      <MemoryRouter>
        <ul>
          <ExpandableTaskItemRow
            icon={<span>icon</span>}
            iconClassName="bg-stone-800"
            title="Foundation"
            previewText="Matched"
            details={[{ label: 'Author', value: 'Isaac Asimov' }]}
            href="/books/book-2"
            linkLabel="View Book"
            isExpanded
            onToggle={onToggle}
          />
        </ul>
      </MemoryRouter>
    );

    const button = getByRole('button');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Isaac Asimov');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/books/book-2');
  });
});
