import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { BatchQuickMatchModal } from '../src/components/batch/BatchQuickMatchModal';
import { adminApi } from '../src/lib/api/admin';
import { appQueryClient } from '../src/lib/query-client';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const SAMPLE_BOOK = {
  id: 'book-1',
  title: 'Storm Front',
  author: 'Jim Butcher',
  isMatched: false,
} as BookSummary;

describe('BatchQuickMatchModal', () => {
  let dom: DomTestEnvironment;
  const originalGetAutoMatchSettings = adminApi.getAutoMatchSettings;

  beforeEach(() => {
    dom = setupDomEnvironment();
    appQueryClient.clear();
  });

  afterEach(() => {
    adminApi.getAutoMatchSettings = originalGetAutoMatchSettings;
    appQueryClient.clear();
    cleanup();
    dom.cleanup();
  });

  it('displays the Auto provider order from Integration auto-match settings', async () => {
    adminApi.getAutoMatchSettings = async () => ({
      minConfidence: 55,
      confidentMatchThreshold: 75,
      enrichAudibleWithAudnexus: true,
      providers: [
        { id: 'hardcover', enabled: true },
        { id: 'audible', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: true },
      ],
      ebookProviders: [
        { id: 'hardcover', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
      ],
    });

    const { getByText } = render(
      <BatchQuickMatchModal books={[SAMPLE_BOOK]} onClose={() => {}} onStarted={() => {}} />
    );

    await waitFor(() => {
      expect(getByText('Auto (Hardcover → Audible → Open Library)')).toBeTruthy();
    });
  });

  it('falls back to default provider options when loading auto-match settings fails', async () => {
    adminApi.getAutoMatchSettings = async () => {
      throw new Error('Network error');
    };

    const { getByText } = render(
      <BatchQuickMatchModal books={[SAMPLE_BOOK]} onClose={() => {}} onStarted={() => {}} />
    );

    await waitFor(() => {
      expect(
        getByText('Auto (Audible → Apple Books → Google Books → Hardcover → Open Library)')
      ).toBeTruthy();
    });
  });
});
