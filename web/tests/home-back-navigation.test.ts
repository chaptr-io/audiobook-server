import { describe, expect, it } from 'bun:test';
import { shouldShowDeferredHomeSections } from '../src/pages/HomePage';

describe('HomePage deferred section rendering', () => {
  it('defers below-the-fold sections only on initial non-POP render', () => {
    expect(shouldShowDeferredHomeSections(false, 'PUSH')).toBe(false);
    expect(shouldShowDeferredHomeSections(false, 'REPLACE')).toBe(false);
  });

  it('renders all sections immediately on browser back (POP) navigation', () => {
    expect(shouldShowDeferredHomeSections(false, 'POP')).toBe(true);
    expect(shouldShowDeferredHomeSections(true, 'POP')).toBe(true);
  });

  it('renders all sections immediately on subsequent Home mounts in the same session', () => {
    expect(shouldShowDeferredHomeSections(true, 'PUSH')).toBe(true);
    expect(shouldShowDeferredHomeSections(true, 'REPLACE')).toBe(true);
  });
});
