import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { CoverLightbox } from '../src/components/ui/CoverLightbox';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

describe('CoverLightbox', () => {
  it('renders a Base UI modal dialog in document.body with accessible cover label', () => {
    const onClose = mock(() => {});
    render(
      <CoverLightbox
        src="/api/books/1/cover"
        title="Dune"
        subtitle="Frank Herbert"
        onClose={onClose}
      />
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Dune cover' });
    expect(dialog.parentElement?.className).toContain('ui-modal-dialog');
    expect(within(dialog).getByText('Frank Herbert')).toBeTruthy();
  });

  it('closes on Escape key and backdrop click, but not when clicking the image', () => {
    const onClose = mock(() => {});
    render(<CoverLightbox src="/api/books/1/cover" title="Dune" onClose={onClose} />);

    const dialog = within(document.body).getByRole('dialog', { name: 'Dune cover' });
    const img = within(dialog).getByAltText('Dune');

    fireEvent.click(img);
    expect(onClose).toHaveBeenCalledTimes(0);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
