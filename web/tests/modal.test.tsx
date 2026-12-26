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
  it('portals a Base UI dialog into document.body with safe viewport classes and max-h-full panel', () => {
    const { container } = render(
      <Modal onClose={mock(() => {})} ariaLabel="Test dialog" panelClassName="max-w-lg">
        <div>Dialog body</div>
      </Modal>
    );

    expect(container.innerHTML).toBe('');
    const dialog = within(document.body).getByRole('dialog', { name: 'Test dialog' });
    const viewport = dialog.parentElement;
    expect(viewport).not.toBeNull();
    expect(viewport?.className).toContain('ui-modal-dialog');
    expect(viewport?.className).toContain('modal-backdrop-safe');
    expect(dialog.className).toContain('ui-modal-panel');
    expect(dialog.className).toContain('max-h-full');
    expect(dialog.className).toContain('max-w-lg');
  });

  it('uses sheet backdrop classes when configured', () => {
    render(
      <Modal onClose={mock(() => {})} variant="sheet" ariaLabel="Sheet dialog">
        <div>Sheet body</div>
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Sheet dialog' });
    expect(dialog.parentElement?.className).toContain('modal-sheet-backdrop-safe');
  });

  it('closes on Escape key and drag-safe backdrop pointer press unless disableClose is true', () => {
    const onClose = mock(() => {});
    const { rerender } = render(
      <Modal onClose={onClose} ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Closable dialog' });
    const viewport = dialog.parentElement!;
    const content = within(dialog).getByText('Content');

    // Escape key
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Dragging from inside panel out to backdrop should NOT close
    fireEvent.pointerDown(content);
    fireEvent.pointerUp(viewport);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Pressing and releasing on backdrop should close
    fireEvent.pointerDown(viewport);
    fireEvent.pointerUp(viewport);
    expect(onClose).toHaveBeenCalledTimes(2);

    // Respects disableClose
    rerender(
      <Modal onClose={onClose} disableClose ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.pointerDown(viewport);
    fireEvent.pointerUp(viewport);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
