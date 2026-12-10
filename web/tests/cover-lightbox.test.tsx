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
  it('renders a native <dialog> in document.body without mutating body overflow', () => {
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
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.hasAttribute('role')).toBe(false);
    expect(dialog.hasAttribute('aria-modal')).toBe(false);
    expect(document.body.style.overflow).toBe('');
  });

  it('closes on native cancel event and backdrop click, but not when clicking the image', () => {
    const onClose = mock(() => {});
    render(<CoverLightbox src="/api/books/1/cover" title="Dune" onClose={onClose} />);

    const dialog = within(document.body).getByRole('dialog', { name: 'Dune cover' });
    const img = within(dialog).getByAltText('Dune');

    fireEvent.click(img);
    expect(onClose).toHaveBeenCalledTimes(0);

    const cancelEvent = new window.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
