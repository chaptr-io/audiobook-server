import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { AdminStatusTerm } from '../src/components/shared/AdminStatusTerm';
import { InfoPopover } from '../src/components/ui/InfoPopover';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, fireEvent, render } = await import('@testing-library/react');
initialDom.cleanup();

describe('InfoPopover', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('opens on click, exposes accessible dialog semantics, and closes via close button or Escape', () => {
    const { getByRole, queryByRole, getByText } = render(
      <InfoPopover label="About Loudness status" title="Loudness">
        <p>Explains EBU R128 loudness measurements.</p>
      </InfoPopover>
    );

    const trigger = getByRole('button', { name: 'About Loudness status' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);

    const dialog = getByRole('dialog', { name: 'Loudness' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    expect(getByText('Explains EBU R128 loudness measurements.')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(trigger);
    expect(getByRole('dialog', { name: 'Loudness' })).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Close Loudness info' }));
    expect(queryByRole('dialog')).toBeNull();
  });

  it('renders tailored book and series explanations in AdminStatusTerm', () => {
    const { getByRole, getByText } = render(
      <dl>
        <AdminStatusTerm scope="book" status="matched" />
        <AdminStatusTerm scope="book" status="organized" />
        <AdminStatusTerm scope="book" status="loudness" />
        <AdminStatusTerm scope="book" status="fileMetadata" />
        <AdminStatusTerm scope="series" status="fileMetadata" />
        <AdminStatusTerm scope="series" status="audibleCheck" />
      </dl>
    );

    fireEvent.click(getByRole('button', { name: 'About Matched status' }));
    expect(getByText(/external catalog provider/i)).toBeTruthy();
    expect(getByText(/Shown to admins/i)).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Close Matched info' }));

    fireEvent.click(getByRole('button', { name: 'About series File Metadata status' }));
    expect(getByText(/every book in this series/i)).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Close File Metadata info' }));

    fireEvent.click(getByRole('button', { name: 'About series Audible Check status' }));
    expect(getByText(/Audible's catalog/i)).toBeTruthy();
  });
});
