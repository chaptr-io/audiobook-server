import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Synthetic route crash');
  }
  return <div data-testid="healthy">ok</div>;
}

describe('AppErrorBoundary (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;
  const origConsoleError = console.error;

  beforeEach(() => {
    dom = setupDomEnvironment();
    console.error = () => {};
  });

  afterEach(() => {
    console.error = origConsoleError;
    cleanup();
    dom.cleanup();
  });

  it('catches render errors and resets automatically when resetKey changes', () => {
    const { getByText, getByTestId, rerender } = render(
      <AppErrorBoundary resetKey="/books/1">
        <ThrowingChild shouldThrow={true} />
      </AppErrorBoundary>
    );

    expect(getByText(/something went wrong/i)).toBeTruthy();

    rerender(
      <AppErrorBoundary resetKey="/library">
        <ThrowingChild shouldThrow={false} />
      </AppErrorBoundary>
    );

    expect(getByTestId('healthy').textContent).toBe('ok');
  });
});
