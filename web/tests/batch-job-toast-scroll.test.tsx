import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { readCssBundle } from './helpers/read-css-bundle';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BatchJobToast } from '../src/components/batch/BatchJobToast';
import type { BatchJob } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeJobs(count: number): BatchJob[] {
  return Array.from({ length: count }, (_, idx) => ({
    jobId: `job-${idx + 1}`,
    kind: 'rescan',
    status: idx === 0 ? 'running' : 'completed',
    totalBooks: 10,
    completedBooks: idx === 0 ? 5 : 10,
    succeededCount: idx === 0 ? 5 : 10,
    skippedCount: 0,
    failedCount: 0,
    percent: idx === 0 ? 50 : 100,
    currentBookId: null,
    currentBookTitle: null,
    error: null,
    startedAt: `2026-12-19T10:${String(idx).padStart(2, '0')}:00.000Z`,
    finishedAt: idx === 0 ? null : `2026-12-19T10:${String(idx).padStart(2, '0')}:30.000Z`,
    results: [],
  }));
}

describe('BatchJobToast scroll layout', () => {
  let dom: DomTestEnvironment;

  beforeAll(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(() => {
    dom.cleanup();
  });

  it('pins the Tasks header outside a block-flow thin-scrollbar container and prevents card shrinking', () => {
    const { container, getByRole } = render(
      <MemoryRouter>
        <BatchJobToast jobs={makeJobs(12)} onDismiss={() => {}} onCloseTray={() => {}} />
      </MemoryRouter>
    );

    const heading = getByRole('heading', { name: 'Tasks' });
    const header = heading.closest('div.shrink-0');
    expect(header).not.toBeNull();

    const scrollContainer = container.querySelector('.overflow-y-auto');
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.contains(heading)).toBe(false);

    const scrollClasses = scrollContainer?.className.split(/\s+/) ?? [];
    expect(scrollClasses).toContain('min-h-0');
    expect(scrollClasses).toContain('flex-1');
    expect(scrollClasses).toContain('overflow-y-auto');
    expect(scrollClasses).toContain('no-scrollbar');
    expect(scrollClasses).not.toContain('flex-col');

    expect(container.querySelector('[data-scroll-hint="top"]')).not.toBeNull();
    expect(container.querySelector('[data-scroll-hint="bottom"]')).not.toBeNull();

    const contentWrapper = scrollContainer?.firstElementChild;
    expect(contentWrapper?.className.split(/\s+/) ?? []).toContain('space-y-1.5');

    const cards = Array.from(contentWrapper?.children ?? []);
    expect(cards).toHaveLength(12);
    for (const card of cards) {
      const cardClasses = card.className.split(/\s+/);
      expect(cardClasses).toContain('shrink-0');
      expect(cardClasses).toContain('overflow-hidden');
    }
  });

  it('defines themed .thin-scrollbar and .scroll-fade-y utilities with proper fallbacks in index.css', () => {
    const css = readCssBundle();

    expect(css).toContain('.thin-scrollbar');
    expect(css).toContain('scrollbar-width: thin;');
    expect(css).toContain('scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);');
    expect(css).toContain('@supports not (scrollbar-color: auto)');
    expect(css).toMatch(
      /@supports not \(scrollbar-color: auto\)[\s\S]*?\.thin-scrollbar\s*\{[\s\S]*?scrollbar-width:\s*auto;/
    );

    expect(css).toContain('@property --scroll-fade-top');
    expect(css).toContain('@property --scroll-fade-bottom');
    expect(css).toContain('.scroll-fade-y');
    expect(css).toContain('animation-name: reveal-scroll-fade-top, hide-scroll-fade-bottom;');
    expect(css).toContain('animation-duration: auto;');
    expect(css).toContain('animation-timeline: scroll(self block);');
  });
});
