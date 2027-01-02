import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { RecycleBinConfirmModal } from '../src/components/admin/recycle-bin/RecycleBinConfirmModal';
import type { RecycledBookItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeItem(overrides: Partial<RecycledBookItem> = {}): RecycledBookItem {
  return {
    id: overrides.id ?? 'item-1',
    title: overrides.title ?? 'Dune',
    author: overrides.author ?? 'Frank Herbert',
    series: overrides.series ?? null,
    seriesIndex: overrides.seriesIndex ?? null,
    durationSec: overrides.durationSec ?? 3600,
    libraryId: overrides.libraryId ?? 'lib-1',
    libraryName: overrides.libraryName ?? 'Sci-Fi',
    source: overrides.source ?? 'library',
    sourceKind: overrides.sourceKind ?? 'file',
    mediaKind: overrides.mediaKind ?? 'audiobook',
    originalRelativePath: overrides.originalRelativePath ?? 'Frank Herbert/Dune',
    trashedAt: overrides.trashedAt ?? '2026-01-01T00:00:00.000Z',
    expiresAt: overrides.expiresAt ?? null,
    trashedByUserId: overrides.trashedByUserId ?? 'user-1',
    trashedByUsername: overrides.trashedByUsername ?? 'admin',
    trashedBatchId: overrides.trashedBatchId ?? null,
    trashedBatchLabel: overrides.trashedBatchLabel ?? null,
    sizeBytes: overrides.sizeBytes ?? 2048,
    filesMoved: overrides.filesMoved ?? true,
    hasCover: overrides.hasCover ?? false,
    coverHash: overrides.coverHash ?? null,
    hasEbook: overrides.hasEbook ?? false,
    bookId: overrides.bookId ?? null,
    bookTrashed: overrides.bookTrashed ?? false,
    versionLabel: overrides.versionLabel ?? null,
    versionFormat: overrides.versionFormat ?? null,
    versionTrackCount: overrides.versionTrackCount ?? null,
  };
}

describe('RecycleBinConfirmModal', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('requires step 1 -> step 2 before invoking onConfirm for permanent deletion', () => {
    const onConfirm = mock(() => {});
    const onClose = mock(() => {});
    const view = render(
      <RecycleBinConfirmModal
        confirmState={{ kind: 'delete_books', items: [makeItem()] }}
        busy={false}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(view.getByText('Permanently Delete Audiobook?')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Delete Permanently' }));

    expect(onConfirm).toHaveBeenCalledTimes(0);
    expect(view.getByText('Final Confirmation')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Go Back' }));
    expect(view.getByText('Permanently Delete Audiobook?')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Delete Permanently' }));
    fireEvent.click(view.getByRole('button', { name: 'Yes, Delete Permanently' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(0);
  });

  it('disables close, cancel, and confirm buttons while busy', () => {
    const onConfirm = mock(() => {});
    const onClose = mock(() => {});
    const view = render(
      <RecycleBinConfirmModal
        confirmState={{
          kind: 'empty_bin',
          items: [makeItem(), makeItem({ id: 'item-2', title: 'Dune Messiah' })],
          libraryName: 'Sci-Fi',
        }}
        busy={true}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );

    expect(
      (view.getByRole('button', { name: 'Close confirmation dialog' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect((view.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    expect(
      (view.getByRole('button', { name: 'Empty Recycle Bin' }) as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(0);
    expect(onConfirm).toHaveBeenCalledTimes(0);
  });
});
