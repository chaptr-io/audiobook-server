import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { SmartCollectionModal } from '../src/components/collections/SmartCollectionModal';
import { api } from '../src/lib/api';
import { appQueryClient } from '../src/lib/query-client';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('SmartCollectionModal', () => {
  let dom: DomTestEnvironment;
  const originalGetOptions = api.getSmartCollectionOptions;
  const originalPreview = api.previewSmartCollection;

  beforeEach(() => {
    dom = setupDomEnvironment();
    appQueryClient.clear();
    api.getSmartCollectionOptions = async () => ({
      libraries: [],
      genres: [],
      tags: [],
      authors: [],
      narrators: [],
      series: [],
      publishers: [],
      languages: [],
    });
    api.previewSmartCollection = async () => ({
      bookCount: 0,
      bookIds: [],
      previewBooks: [],
    });
  });

  afterEach(async () => {
    cleanup();
    await appQueryClient.cancelQueries();
    appQueryClient.clear();
    api.getSmartCollectionOptions = originalGetOptions;
    api.previewSmartCollection = originalPreview;
    await new Promise((resolve) => setTimeout(resolve, 0));
    dom.cleanup();
  });

  it('allows entering rating values from 0 to 5 in 0.1 increments', async () => {
    const { baseElement } = render(
      <SmartCollectionModal
        isAdmin={false}
        initialDraft={{
          name: 'Highly Rated',
          rules: {
            match: 'all',
            conditions: [
              { field: 'rating', operator: 'gte', numberValue: 4.4 },
              { field: 'myRating', operator: 'lte', numberValue: 3.7 },
            ],
            sortBy: 'rating_desc',
            limit: null,
            libraryId: null,
            libraryIds: null,
          },
        }}
        onClose={() => {}}
      />
    );

    await waitFor(() => {
      const inputs = baseElement.querySelectorAll<HTMLInputElement>('input[type="number"]');
      expect(inputs.length).toBeGreaterThanOrEqual(2);
    });

    const ratingInput = baseElement.querySelector<HTMLInputElement>('input[name="num-0"]');
    const myRatingInput = baseElement.querySelector<HTMLInputElement>('input[name="num-1"]');

    expect(ratingInput).not.toBeNull();
    expect(ratingInput!.min).toBe('0');
    expect(ratingInput!.max).toBe('5');
    expect(ratingInput!.step).toBe('0.1');
    expect(ratingInput!.value).toBe('4.4');

    expect(myRatingInput).not.toBeNull();
    expect(myRatingInput!.min).toBe('0');
    expect(myRatingInput!.max).toBe('5');
    expect(myRatingInput!.step).toBe('0.1');
    expect(myRatingInput!.value).toBe('3.7');
  });
});
