import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const authScreenSource = readFileSync(
  join(import.meta.dir, '../src/components/auth/AuthScreen.tsx'),
  'utf8'
);

describe('AuthScreen keyboard visibility safeguards', () => {
  it('uses dynamic viewport height and allows vertical scrolling when the keyboard opens', () => {
    expect(authScreenSource).toContain('min-h-dvh');
    expect(authScreenSource).toContain('overflow-x-hidden');
    expect(authScreenSource).not.toContain(
      'min-h-screen items-center justify-center overflow-hidden'
    );
  });

  it('scrolls focused login inputs into view on focus and visualViewport resize', () => {
    expect(authScreenSource).toContain('onFocusCapture={handleFormFocusCapture}');
    expect(authScreenSource).toContain('window.visualViewport');
    expect(authScreenSource).toContain("scrollIntoView({ block: 'center', behavior: 'smooth' })");
  });
});
