import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { InboxImportConfirmModal } from '../src/components/inbox/InboxImportConfirmModal';
import type { InboxStagedItem, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const LIBRARY_BY_ID = new Map<string, LibrarySummary>([
  [
    'lib-1',
    {
      id: 'lib-1',
      name: 'litrpg',
    } as LibrarySummary,
  ],
]);

function makeItem(overrides: Partial<InboxStagedItem>): InboxStagedItem {
  return {
    id: 'item-1',
    title: 'Accidental Champion 5',
    authors: ['Todd Herzman'],
    targetLibraryId: 'lib-1',
    duplicate: null,
    ...overrides,
  } as InboxStagedItem;
}

describe('InboxImportConfirmModal', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('hides loudness analysis badge and uses ebook copy for ebook-only imports', () => {
    const view = render(
      <InboxImportConfirmModal
        items={[makeItem({ mediaKind: 'ebook', importAction: 'create' })]}
        skippedSelectedCount={0}
        libraryById={LIBRARY_BY_ID}
        analyzeLoudness={true}
        importing={false}
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );

    expect(view.queryByText(/Loudness analysis/i)).toBeNull();
    expect(
      view.getByText('Selected ebooks will be moved and organized into their target libraries.')
    ).toBeTruthy();
  });

  it('hides loudness analysis badge and uses attach copy for attach_ebook imports', () => {
    const view = render(
      <InboxImportConfirmModal
        items={[makeItem({ mediaKind: 'ebook', importAction: 'attach_ebook' })]}
        skippedSelectedCount={0}
        libraryById={LIBRARY_BY_ID}
        analyzeLoudness={true}
        importing={false}
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );

    expect(view.queryByText(/Loudness analysis/i)).toBeNull();
    expect(view.getByText('Selected ebooks will be attached to their target books.')).toBeTruthy();
  });

  it('shows loudness analysis badge and audiobook copy for audiobook imports', () => {
    const view = render(
      <InboxImportConfirmModal
        items={[makeItem({ mediaKind: 'audiobook', importAction: 'create' })]}
        skippedSelectedCount={0}
        libraryById={LIBRARY_BY_ID}
        analyzeLoudness={true}
        importing={false}
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );

    expect(view.getByText('Loudness analysis: On')).toBeTruthy();
    expect(
      view.getByText('Selected audiobooks will be moved and organized into their target libraries.')
    ).toBeTruthy();
  });

  it('shows loudness analysis badge and neutral books copy for mixed audiobook and ebook imports', () => {
    const view = render(
      <InboxImportConfirmModal
        items={[
          makeItem({ id: 'a1', mediaKind: 'audiobook', importAction: 'create' }),
          makeItem({ id: 'e1', mediaKind: 'ebook', importAction: 'create' }),
        ]}
        skippedSelectedCount={0}
        libraryById={LIBRARY_BY_ID}
        analyzeLoudness={false}
        importing={false}
        onConfirm={() => {}}
        onClose={() => {}}
      />
    );

    expect(view.getByText('Loudness analysis: Off')).toBeTruthy();
    expect(
      view.getByText('Selected books will be moved and organized into their target libraries.')
    ).toBeTruthy();
  });
});
