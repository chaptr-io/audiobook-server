import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import {
  type BookEbookAlignEstimates,
  BookEbookModals,
  formatAlignEstimate,
} from '../src/components/book-detail/BookEbookModals';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('formatAlignEstimate', () => {
  it('formats short, minute-scale, and hour-scale durations cleanly', () => {
    expect(formatAlignEstimate(12)).toBe('< 1 min');
    expect(formatAlignEstimate(44)).toBe('< 1 min');
    expect(formatAlignEstimate(45)).toBe('~1 min');
    expect(formatAlignEstimate(300)).toBe('~5 min');
    expect(formatAlignEstimate(494)).toBe('~8 min');
    expect(formatAlignEstimate(3600)).toBe('~1h');
    expect(formatAlignEstimate(4500)).toBe('~1h 15m');
  });
});

describe('BookEbookModals alignment estimates', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    dom.cleanup();
  });

  function renderModal(
    alignModel: 'tiny' | 'base',
    alignEstimates: BookEbookAlignEstimates | null
  ) {
    return render(
      <BookEbookModals
        bookId="book-1"
        epubInputRef={createRef<HTMLInputElement>()}
        alignTargetEbook={{
          id: 'ebk-1',
          bookId: 'book-1',
          label: null,
          isPrimary: true,
          format: 'epub',
          filename: 'book.epub',
          mimeType: 'application/epub+zip',
          sizeBytes: 1024,
          sha256: 'abc123',
          storageKind: 'library',
          source: 'scan',
          createdAt: '2026-12-30T00:00:00Z',
          updatedAt: '2026-12-30T00:00:00Z',
          downloadUrl: '/api/books/book-1/ebooks/ebk-1/file',
          alignment: null,
          readingProgress: null,
        }}
        removeTargetEbook={null}
        ebookBusy={false}
        onCloseAlignModal={mock(() => {})}
        alignModel={alignModel}
        onChangeAlignModel={mock(() => {})}
        alignEstimates={alignEstimates}
        onAlign={mock(async () => {})}
        onCloseConfirmRemove={mock(() => {})}
        onConfirmRemove={mock(async () => {})}
        onUploadFile={mock(async () => {})}
      />
    );
  }

  it('hides time estimates on cold start when buckets are null', () => {
    const view = renderModal('tiny', {
      fast: { tiny: null, base: null },
      full: { tiny: null, base: null },
    });

    expect(view.getByText('Fast Anchor Mode')).toBeTruthy();
    expect(view.getByText('Full Book Mode')).toBeTruthy();
    expect(view.getByText('Exact')).toBeTruthy();
    expect(view.queryByText(/^(~\d|< 1 min|Exact ·)/)).toBeNull();
  });

  it('shows learned per-(mode, model) estimates and updates by selected model', () => {
    const estimates: BookEbookAlignEstimates = {
      fast: { tiny: { estimatedSec: 38, speedX: 1180, sampleCount: 2 }, base: null },
      full: {
        tiny: { estimatedSec: 300, speedX: 150.4, sampleCount: 1 },
        base: { estimatedSec: 494, speedX: 91.3, sampleCount: 1 },
      },
    };

    const tinyView = renderModal('tiny', estimates);
    expect(tinyView.getByText('< 1 min')).toBeTruthy();
    expect(tinyView.getByText('Exact · ~5 min')).toBeTruthy();
    tinyView.unmount();

    const baseView = renderModal('base', estimates);
    expect(baseView.queryByText('< 1 min')).toBeNull();
    expect(baseView.getByText('Exact · ~8 min')).toBeTruthy();
  });
});
