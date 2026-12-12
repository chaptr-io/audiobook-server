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
  it('portals a native <dialog> into document.body with safe backdrop classes and max-h-full panel', () => {
    const { container } = render(
      <Modal onClose={mock(() => {})} ariaLabel="Test dialog" panelClassName="max-w-lg">
        <div>Dialog body</div>
      </Modal>
    );

    expect(container.innerHTML).toBe('');
    const dialog = within(document.body).getByRole('dialog', { name: 'Test dialog' });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.hasAttribute('role')).toBe(false);
    expect(dialog.hasAttribute('aria-modal')).toBe(false);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain('ui-modal-dialog');
    expect(dialog.className).toContain('modal-backdrop-safe');
    expect(dialog.firstElementChild?.className).toContain('ui-modal-panel');
    expect(dialog.firstElementChild?.className).toContain('max-h-full');
    expect(dialog.firstElementChild?.className).toContain('max-w-lg');
  });

  it('uses sheet backdrop classes when configured', () => {
    render(
      <Modal onClose={mock(() => {})} elevated variant="sheet" ariaLabel="Sheet dialog">
        <div>Sheet body</div>
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Sheet dialog' });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.className).toContain('modal-sheet-backdrop-safe');
  });

  it('closes on native cancel event and drag-safe backdrop pointer press unless disableClose is true', () => {
    const onClose = mock(() => {});
    const { rerender } = render(
      <Modal onClose={onClose} ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Closable dialog' });
    const content = within(dialog).getByText('Content');

    // Native Escape / cancel event
    const cancelEvent = new window.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Dragging from inside panel out to backdrop should NOT close
    fireEvent.pointerDown(content);
    fireEvent.pointerUp(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Pressing and releasing on backdrop should close
    fireEvent.pointerDown(dialog);
    fireEvent.pointerUp(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);

    // Respects disableClose
    rerender(
      <Modal onClose={onClose} disableClose ariaLabel="Closable dialog">
        <div>Content</div>
      </Modal>
    );

    const blockedCancel = new window.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(blockedCancel);
    expect(blockedCancel.defaultPrevented).toBe(true);
    fireEvent.pointerDown(dialog);
    fireEvent.pointerUp(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
