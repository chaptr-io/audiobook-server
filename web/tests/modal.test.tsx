import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { Modal } from '../src/components/ui/Modal';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

describe('Modal', () => {
  it('portals into document.body with safe backdrop classes and max-h-full panel', () => {
    const { container } = render(
      <Modal onClose={mock(() => {})} ariaLabel="Test dialog" panelClassName="max-w-lg">
        <div>Dialog body</div>
      </Modal>
    );

    expect(container.innerHTML).toBe('');
    const dialog = within(document.body).getByRole('dialog', { name: 'Test dialog' });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain('modal-backdrop-safe');
    expect(dialog.className).toContain('z-50');
    expect(dialog.firstElementChild?.className).toContain('max-h-full');
    expect(dialog.firstElementChild?.className).toContain('max-w-lg');
  });

  it('uses elevated z-index and sheet backdrop classes when configured', () => {
    render(
      <Modal onClose={mock(() => {})} elevated variant="sheet" ariaLabel="Sheet dialog">
        <div>Sheet body</div>
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Sheet dialog' });
    expect(dialog.className).toContain('z-[60]');
    expect(dialog.className).toContain('modal-sheet-backdrop-safe');
  });

  it('closes on Escape and backdrop click unless disableClose is true', () => {
    const onClose = mock(() => {});
    const { rerender } = render(
      <Modal onClose={onClose} ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    const dialog = within(document.body).getByRole('dialog', { name: 'Closable dialog' });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(
      <Modal onClose={onClose} disableClose ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
