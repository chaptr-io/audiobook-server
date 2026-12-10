import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { useFormAriaInvalid } from '../src/lib/form-validation';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function TestForm() {
  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaInvalid(formRef);

  return (
    <form ref={formRef}>
      <input aria-label="Username" required />
      <input aria-label="Email" type="email" />
      <button type="submit">Submit</button>
    </form>
  );
}

describe('useFormAriaInvalid', () => {
  it('sets aria-invalid only after blur or invalid event and clears once corrected', () => {
    const { getByLabelText } = render(<TestForm />);
    const username = getByLabelText('Username') as HTMLInputElement;

    // Not set before interaction
    expect(username.hasAttribute('aria-invalid')).toBe(false);

    // Blurring while empty (required) sets aria-invalid="true"
    fireEvent.blur(username);
    expect(username.getAttribute('aria-invalid')).toBe('true');

    // Typing a valid value clears aria-invalid
    fireEvent.input(username, { target: { value: 'alice' } });
    expect(username.hasAttribute('aria-invalid')).toBe(false);

    // Clearing again after being touched re-sets aria-invalid
    fireEvent.input(username, { target: { value: '' } });
    expect(username.getAttribute('aria-invalid')).toBe('true');
  });

  it('sets aria-invalid on native invalid event', () => {
    const { getByLabelText } = render(<TestForm />);
    const username = getByLabelText('Username') as HTMLInputElement;

    expect(username.hasAttribute('aria-invalid')).toBe(false);
    username.dispatchEvent(new window.Event('invalid', { cancelable: true }));
    expect(username.getAttribute('aria-invalid')).toBe('true');
  });
});
