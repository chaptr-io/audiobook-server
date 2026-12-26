import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import {
  clearHardcoverEnabledCache,
  shouldShowHardcoverBookRow,
} from '../src/components/books/hardcover-row-utils';
import { HardcoverBookRow } from '../src/components/books/HardcoverBookRow';
import type { HardcoverBookMapping } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const SAMPLE_MAPPING: HardcoverBookMapping = {
  bookId: 'book-1',
  hardcoverBookId: 42,
  hardcoverEditionId: null,
  hardcoverSlug: 'sample-book',
  hardcoverTitle: 'Sample Book',
  hardcoverUrl: 'https://hardcover.app/books/sample-book',
  matchMethod: 'auto',
  editionAudioSeconds: null,
  editionPages: null,
  lastSyncedPositionSec: null,
  lastSyncedFinished: false,
  lastSyncedAt: null,
  lastError: null,
};

describe('shouldShowHardcoverBookRow', () => {
  it('hides unlinked unstarted books even when minProgressPercent is 0', () => {
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 0,
        durationSec: 3600,
        minProgressPercent: 5,
      })
    ).toBe(false);

    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 0,
        durationSec: 3600,
        minProgressPercent: 0,
      })
    ).toBe(false);
  });

  it('hides unlinked books below the listening threshold and shows them at or above it', () => {
    // 4.9% < 5%
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 49,
        durationSec: 1000,
        minProgressPercent: 5,
      })
    ).toBe(false);

    // 5.0% >= 5%
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 50,
        durationSec: 1000,
        minProgressPercent: 5,
      })
    ).toBe(true);

    // Custom threshold: 10%
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 99,
        durationSec: 1000,
        minProgressPercent: 10,
      })
    ).toBe(false);

    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 100,
        durationSec: 1000,
        minProgressPercent: 10,
      })
    ).toBe(true);
  });

  it('shows started books when minProgressPercent is 0', () => {
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 1,
        durationSec: 1000,
        minProgressPercent: 0,
      })
    ).toBe(true);
  });

  it('falls back to 60s threshold when durationSec is unknown', () => {
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 59,
        durationSec: 0,
        minProgressPercent: 5,
      })
    ).toBe(false);

    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: false,
        overallPositionSec: 60,
        durationSec: 0,
        minProgressPercent: 5,
      })
    ).toBe(true);
  });

  it('always shows already-linked or finished books regardless of position', () => {
    expect(
      shouldShowHardcoverBookRow({
        hasMapping: true,
        isFinished: false,
        overallPositionSec: 0,
        durationSec: 3600,
        minProgressPercent: 25,
      })
    ).toBe(true);

    expect(
      shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished: true,
        overallPositionSec: 0,
        durationSec: 3600,
        minProgressPercent: 25,
      })
    ).toBe(true);
  });
});

describe('HardcoverBookRow visibility', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    clearHardcoverEnabledCache();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('hides when enabled but unlinked and below threshold', () => {
    const { queryByText } = render(
      <dl>
        <HardcoverBookRow
          bookId="book-1"
          bookTitle="Sample Book"
          bookAuthor="Author Name"
          userId="user-1"
          isFinished={false}
          overallPositionSec={120}
          durationSec={3600}
          initialStatus={{ enabled: true, minProgressPercent: 5, mapping: null }}
          loadingDetail={false}
        />
      </dl>
    );
    expect(queryByText('Hardcover')).toBeNull();
  });

  it('renders Match action once progress meets minProgressPercent', () => {
    const { getByText } = render(
      <dl>
        <HardcoverBookRow
          bookId="book-1"
          bookTitle="Sample Book"
          bookAuthor="Author Name"
          userId="user-1"
          isFinished={false}
          overallPositionSec={180}
          durationSec={3600}
          initialStatus={{ enabled: true, minProgressPercent: 5, mapping: null }}
          loadingDetail={false}
        />
      </dl>
    );
    expect(getByText('Hardcover')).toBeTruthy();
    expect(getByText('Match')).toBeTruthy();
  });

  it('renders linked book even when progress is 0', () => {
    const { getByText } = render(
      <dl>
        <HardcoverBookRow
          bookId="book-1"
          bookTitle="Sample Book"
          bookAuthor="Author Name"
          userId="user-1"
          isFinished={false}
          overallPositionSec={0}
          durationSec={3600}
          initialStatus={{ enabled: true, minProgressPercent: 10, mapping: SAMPLE_MAPPING }}
          loadingDetail={false}
        />
      </dl>
    );
    expect(getByText('Hardcover')).toBeTruthy();
    expect(getByText('Sample Book')).toBeTruthy();
  });
});
